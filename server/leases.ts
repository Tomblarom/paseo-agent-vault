import { createHash, randomUUID } from "node:crypto";
import type { PluginHandlerContext, PluginServerContext, PluginSettingsState } from "@getpaseo/plugin/server";
import type { ProxyAgent } from "undici";
import { minute, settings, type LeaseView, type LeaseResult } from "../shared/contracts";
import { Journal, type JournalState, type Lease, type Notice } from "./journal";
import {
  logUnexpected,
  bindEndpoints, discover, parsePaste, publicOrigin, redact, selfRevoke,
  transport, verifyProxy, VaultError, type Endpoints,
} from "./network";
import { formatDuration } from "../shared/duration";

type Runtime = {
  dispatcher: ProxyAgent;
  stop: AbortController;
  inFlight: number;
  dispatches: number;
  lastChecked: number;
};
type Config = PluginSettingsState<typeof settings.schema>;
type PaseoApi = PluginHandlerContext["paseo"];

export class Leases {
  private state: JournalState = { version: 1, active: [], pending: [], notices: [] };
  private runtime = new Map<string, Runtime>();
  private delivery = new Map<string, { workspace: string; delivers: boolean }>();
  private retry = new Map<string, { due: number; delay: number }>();
  private config?: Config;
  private paseo?: PaseoApi;
  private journal?: Journal;
  private releaseJournal?: () => Promise<void>;
  private tail: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private updating = false;
  private sending = false;
  private cutoff = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  private recoveryFailed = false;
  private approvals = new Map<string, symbol>();
  private overLimit = new Map<string, { until: number; message: string }>();
  private validating = new Set<string>();
  private revoking = new Map<string, symbol>();
  private activityRevision = 0;
  private requestedAt = new Map<string, number>();

  constructor(
    private readonly notifications: PluginServerContext["notifications"],
    private readonly isolation: () => LeaseView["isolation"],
    private readonly network = { bindEndpoints, discover, verifyProxy, selfRevoke, transport },
    private readonly durable?: PaseoApi,
  ) { this.paseo = durable; }

  start(home: string) {
    const ready = this.serial(async () => {
      const journal = await Journal.open(home);
      this.releaseJournal = await journal.claim();
      this.state = await journal.recover();
      this.journal = journal;
      this.scheduleCutoffs();
    }).catch(async () => {
      this.recoveryFailed = true;
      await this.releaseJournal?.();
      this.releaseJournal = undefined;
    });
    this.timer = setInterval(() => { void this.refresh(); }, 1000);
    return ready;
  }

  setConfig(config: Config) { this.config = config; }
  approvalInProgress(workspaceId: string) { return this.approvals.has(workspaceId); }
  approvalPins() {
    if (!this.journal || this.recoveryFailed || this.closed) throw new VaultError("Approval storage is unavailable.");
    return this.journal.loadApprovalPins();
  }
  createApprovalPins(pins: unknown, current: () => boolean) {
    if (!this.journal || this.recoveryFailed || this.closed) throw new VaultError("Approval storage is unavailable.");
    return this.journal.createApprovalPins(pins, current);
  }
  /** Paseo 0.22.4 offers no durable client, so there the latest handler's client is kept. */
  setPaseo(paseo: PaseoApi) { if (!this.durable) this.paseo = paseo; }
  noteDelivery(agentId: string, workspace: string, delivers: boolean) {
    this.delivery.set(agentId, { workspace, delivers });
  }
  removeDelivery(agentId: string) { this.delivery.delete(agentId); }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private active(workspaceId: string) {
    return this.state.active.find(lease => lease.workspaceId === workspaceId);
  }

  private async commit(next: JournalState) {
    if (!this.journal || this.recoveryFailed || this.closed) throw new VaultError("Vault storage is unavailable.");
    try {
      await this.journal.save(next);
    } catch {
      this.recoveryFailed = true;
      for (const id of this.runtime.keys()) this.closeRuntime(id);
      throw new VaultError("Vault storage failed. Local access has been stopped.");
    }
    this.state = next;
    this.scheduleCutoffs();
  }

  private scheduleCutoffs() {
    if (this.closed) return;
    for (const [id, timer] of this.cutoff) {
      if (!this.state.active.some(lease => lease.id === id && lease.hardAt === timer.at)) {
        clearTimeout(timer.timer);
        this.cutoff.delete(id);
      }
    }
    for (const lease of this.state.active) {
      if (this.cutoff.has(lease.id)) continue;
      const timer = setTimeout(() => {
        this.cutoff.delete(lease.id);
        if (lease.hardAt > Date.now()) {
          this.scheduleCutoffs();
          return;
        }
        this.closeRuntime(lease.id);
        void this.serial(async () => {
          const active = this.active(lease.workspaceId);
          if (active?.id === lease.id && active.hardAt <= Date.now()) await this.withdraw(active);
        }).catch(() => undefined);
      }, Math.min(2_147_483_647, Math.max(0, lease.hardAt - Date.now())));
      this.cutoff.set(lease.id, { at: lease.hardAt, timer });
    }
  }

  private notify(workspaceId: string, title: string, body: string, key?: string, requestId?: string) {
    return this.notifications.send({
      title, body, open: { type: "workspace", workspaceId },
      data: { workspaceId, ...(requestId ? { requestId } : {}) },
      ...(key ? { key } : {}),
    });
  }

  noteActivity() { this.activityRevision++; }

  private allowRequestNotice(workspaceId: string) {
    const now = Date.now();
    for (const [id, at] of this.requestedAt) if (now - at >= minute) this.requestedAt.delete(id);
    if (this.requestedAt.has(workspaceId) || this.requestedAt.size >= 20) return false;
    this.requestedAt.set(workspaceId, now);
    return true;
  }

  request(workspaceId: string) {
    if (!this.allowRequestNotice(workspaceId)) return;
    void this.notify(workspaceId, "Agent Vault approval requested",
      "Open Agent Vault in this workspace to review access.", "vault-request-" + workspaceId).catch(() => undefined);
  }

  async requestDevice(workspaceId: string, bundle: string, approvalMinutes: number, id: string) {
    if (!this.allowRequestNotice(workspaceId)) return;
    return this.notify(workspaceId, "Agent Vault approval requested",
      `${bundle} · ${formatDuration(approvalMinutes)}`, "vault-device-" + id, id);
  }

  view(workspaceId: string): LeaseView {
    const now = Date.now();
    const lease = this.active(workspaceId);
    const config = this.config?.status === "ready" ? this.config.values : undefined;
    const delivery = [...this.delivery.values()].filter(item => item.workspace === workspaceId);
    const pending = this.state.pending.filter(item =>
      item.workspaceId === workspaceId && !this.validating.has(item.id)).length;
    const phase = this.closed || this.recoveryFailed || !this.journal ? "unavailable"
      : lease && now < lease.hardAt
        ? !this.runtime.has(lease.id) ? (this.retry.has(lease.id) ? "paused" : "checking")
          : now >= lease.softAt ? "draining" : "active"
        : pending || lease ? "revoking" : this.approvals.has(workspaceId) ? "checking" : "unapproved";
    return {
      phase, pending, isolation: this.isolation(),
      revision: this.config?.status === "ready" ? this.config.revision : null,
      vaultOrigin: config ? publicOrigin(config.vaultUrl) : null,
      proxyOrigin: config ? publicOrigin(config.proxyAddress, true) : null,
      leaseOrigin: lease ? publicOrigin(lease.site.vault) : null,
      leaseProxy: lease ? publicOrigin(lease.site.proxy) : null,
      approvalMinutes: config?.approvalMinutes ?? 300,
      graceMinutes: config?.graceMinutes ?? 120,
      softAt: lease?.softAt ?? null, hardAt: lease?.hardAt ?? null, expiresAt: lease?.expiresAt ?? null,
      services: lease?.services.map(service => redact(service.name, lease.token)) ?? [],
      bundle: lease?.bundle ?? null,
      toolDelivery: !delivery.length ? "unknown" : delivery.every(item => item.delivers) ? "available"
        : delivery.every(item => !item.delivers) ? "unavailable" : "mixed",
    };
  }

  private action(workspaceId: string, work: () => Promise<void>): Promise<LeaseResult> {
    return work().then(() => ({ ok: true as const, view: this.view(workspaceId) })).catch(error => {
      logUnexpected("Vault action", error);
      return {
        ok: false as const,
        message: error instanceof VaultError ? error.message : "The Vault action could not be completed. Check the connection and try again.",
      };
    });
  }

  approve(workspaceId: string, revision: string, paste: string, trusted?: {
    site: Endpoints | (() => Promise<Endpoints | undefined>);
    bundle?: string;
    signal?: AbortSignal;
    deadline?: number;
    issuedExpiry?: number;
  }): Promise<LeaseResult> {
    return this.action(workspaceId, async () => {
      if (this.closed || this.recoveryFailed || !this.journal) throw new VaultError("Vault storage is unavailable.");
      if (this.approvals.has(workspaceId)) throw new VaultError("An approval is already being checked.");
      const config = this.config;
      if (config?.status !== "ready" || config.revision !== revision) {
        throw new VaultError("Settings changed. Review the Vault and proxy addresses and try again.");
      }
      if (config.values.graceMinutes > 120) throw new VaultError("Set the grace period to at most 120 minutes.");
      const ticket = Symbol();
      this.approvals.set(workspaceId, ticket);
      const current = () => !this.closed && this.approvals.get(workspaceId) === ticket &&
        this.config?.status === "ready" && this.config.revision === revision && !trusted?.signal?.aborted &&
        Date.now() < (trusted?.deadline ?? Infinity);
      let candidate: Lease | undefined;
      try {
        const token = parsePaste(paste);
        const workspace = await this.paseo?.workspaces.ref(workspaceId).refresh();
        if (!workspace || workspace.archivingAt) throw new VaultError("This workspace is unavailable.");
        if (!current()) throw new VaultError("Approval was canceled or settings changed.");
        const pinned = typeof trusted?.site === "function" ? await trusted.site() : trusted?.site;
        const site = pinned ?? await this.network.bindEndpoints(config.values);
        if (!current()) throw new VaultError("Approval was canceled or settings changed.");
        const rejectionKey = createHash("sha256").update(workspaceId).update("\0")
          .update(site.vault).update("\0").update(token).digest("hex");
        const previous = this.overLimit.get(rejectionKey);
        if (previous && previous.until > Date.now()) throw new VaultError(previous.message);
        const discovery = await this.network.discover(site, token);
        if (!discovery || discovery.expiresAt <= Date.now()) {
          throw new VaultError("This Vault session is expired, revoked or invalid.");
        }
        const now = Date.now();
        const maximumMinutes = config.values.approvalMinutes + config.values.graceMinutes;
        const overLimit = discovery.expiresAt - now > maximumMinutes * minute;
        const softAt = Math.min(now + config.values.approvalMinutes * minute, discovery.expiresAt);
        const hardAt = Math.min(softAt + config.values.graceMinutes * minute, discovery.expiresAt);
        const lease: Lease = {
          id: randomUUID(), workspaceId, token, site, ...discovery,
          expiresAt: Number.isFinite(discovery.expiresAt) ? discovery.expiresAt : Number.MAX_SAFE_INTEGER,
          softAt, hardAt, reminded: false,
          reminderAt: config.values.reminderMinutes === 0 ? null
            : Math.max(now, softAt - config.values.reminderMinutes * minute),
        };
        candidate = lease;
        this.validating.add(lease.id);
        await this.serial(async () => {
          if ([...this.state.active, ...this.state.pending].some(item => item.token === token)) {
            throw new VaultError("This session is already recorded. Create a fresh session in Vault.");
          }
          // Until approved, a validated session survives a crash only as a pending revoke.
          try {
            await this.commit({ ...this.state, pending: [...this.state.pending, lease] });
          } catch (error) {
            if (overLimit && !trusted?.bundle) await this.network.selfRevoke(site, token).catch(() => undefined);
            throw error;
          }
        });
        if (overLimit) {
          await this.endPending(lease, true);
          const maximum = formatDuration(maximumMinutes);
          const revoked = !this.state.pending.some(item => item.id === lease.id);
          const message = `The session exceeds the ${maximum} maximum. ${revoked
            ? "Vault revoked it. Create a shorter session."
            : "Revocation is pending. Revoke the session in Vault if it remains active."}`;
          this.overLimit.set(rejectionKey, { until: Date.now() + 5 * minute, message });
          if (this.overLimit.size > 200) this.overLimit.delete(this.overLimit.keys().next().value!);
          throw new VaultError(message);
        }
        if (trusted?.bundle) {
          // Infisical v0.167.31 discovery floors the response to whole seconds.
          const expiry = trusted.issuedExpiry ?? NaN;
          if (discovery.bundle !== trusted.bundle ||
            (discovery.expiresAt !== expiry && discovery.expiresAt !== Math.floor(expiry / 1000) * 1000)) {
            throw new VaultError("Vault discovery disagreed with the issued bundle or expiration. The session was rejected.");
          }
        }
        if (!current()) throw new VaultError("Approval was canceled or settings changed.");
        if (!discovery.services.length) throw new VaultError("This Vault session has no supported services ready to use.");
        const ca = await this.network.verifyProxy(site, token);
        await this.serial(async () => {
          if (!current() || Date.now() >= softAt) throw new VaultError("Approval was canceled, changed or expired.");
          const old = this.active(workspaceId);
          if (old) this.closeRuntime(old.id);
          const pending = this.state.pending.filter(item => item.id !== lease.id);
          if (old) pending.push(old);
          await this.commit({
            ...this.state, pending,
            notices: [...this.state.notices, { id: randomUUID(), workspaceId, kind: "approved" }],
            active: [...this.state.active.filter(item => item.workspaceId !== workspaceId), lease],
          });
          if (old) this.retry.delete(old.id);
          if (!current()) {
            await this.withdraw(lease);
            throw new VaultError("Approval was canceled or settings changed.");
          }
          this.openRuntime(lease, ca);
        });
      } finally {
        if (candidate) this.validating.delete(candidate.id);
        if (this.approvals.get(workspaceId) === ticket) this.approvals.delete(workspaceId);
        void this.refresh();
      }
    });
  }

  async discardIssued(workspaceId: string, site: Endpoints, token: string, expiry: number) {
    try {
      await this.serial(async () => {
        if ([...this.state.active, ...this.state.pending].some(item => item.token === token)) return;
        const now = Date.now();
        await this.commit({
          ...this.state,
          pending: [...this.state.pending, {
            id: randomUUID(), workspaceId, token, site, services: [],
            expiresAt: expiry > now && Number.isFinite(expiry) ? expiry : Number.MAX_SAFE_INTEGER,
            softAt: now, hardAt: now, reminderAt: null, reminded: false,
          }],
        });
      });
      void this.refresh();
    } catch {
      try { await this.network.selfRevoke(site, token); }
      catch { throw new VaultError("The session was refused. Revocation could not be recorded. Check Vault Sessions."); }
    }
  }

  revoke(workspaceId: string): Promise<LeaseResult> {
    this.approvals.delete(workspaceId);
    const ticket = Symbol();
    this.revoking.set(workspaceId, ticket);
    const current = this.active(workspaceId);
    if (current) this.closeRuntime(current.id);
    return this.action(workspaceId, async () => {
      try {
        await this.serial(async () => {
          const lease = this.active(workspaceId);
          if (lease) await this.withdraw(lease);
        });
      } finally {
        if (this.revoking.get(workspaceId) === ticket) this.revoking.delete(workspaceId);
        void this.refresh();
      }
    });
  }

  private openRuntime(lease: Lease, ca: string) {
    this.closeRuntime(lease.id);
    this.runtime.set(lease.id, {
      dispatcher: this.network.transport(lease.site, lease.token, ca),
      stop: new AbortController(), inFlight: 0, dispatches: 0, lastChecked: Date.now(),
    });
  }

  private closeRuntime(id: string) {
    const runtime = this.runtime.get(id);
    if (!runtime) return;
    this.runtime.delete(id);
    runtime.stop.abort();
    void runtime.dispatcher.destroy().catch(() => undefined);
  }

  private async withdraw(lease: Lease) {
    this.closeRuntime(lease.id);
    const pending = lease.expiresAt <= Date.now() ? this.state.pending : [...this.state.pending, lease];
    await this.commit({
      ...this.state, active: this.state.active.filter(item => item.id !== lease.id), pending,
    });
    this.retry.delete(lease.id);
  }

  getAccess(workspaceId: string) {
    const lease = this.active(workspaceId);
    if (this.closed || this.recoveryFailed || !lease || Date.now() >= lease.hardAt) throw new VaultError("This workspace needs a current Agent Vault approval.");
    const runtime = this.runtime.get(lease.id);
    if (!runtime) throw new VaultError(this.retry.has(lease.id)
      ? "Agent Vault access is paused until Vault can verify the existing approval."
      : "Agent Vault is checking the session.");
    runtime.inFlight++;
    runtime.dispatches++;
    let finished = false;
    return {
      lease, dispatcher: runtime.dispatcher, signal: runtime.stop.signal,
      finish: () => { if (!finished) { finished = true; runtime.inFlight--; } },
    };
  }

  private async idle(lease: Lease): Promise<boolean> {
    const paseo = this.paseo;
    if (!paseo || this.runtime.get(lease.id)?.inFlight) return false;
    try {
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const snapshot = await paseo.agents.list({
          filter: { workspaceId: lease.workspaceId, includeInternal: true, includeBackground: true },
          page: { limit: 100, cursor },
        });
        for (const { agent } of snapshot.entries) {
          if (agent.workspaceId !== lease.workspaceId) return false;
          if (!["idle", "closed", "error"].includes(agent.status)) return false;
          if (agent.status !== "closed") {
            const inventory = agent.backgroundWork;
            if (!inventory || (inventory.runningCount ?? inventory.count) !== 0) return false;
          }
        }
        if (!snapshot.pageInfo.hasMore) return true;
        cursor = snapshot.pageInfo.nextCursor ?? undefined;
        if (!cursor || seen.has(cursor)) return false;
        seen.add(cursor);
      } while (seen.size < 100 && Date.now() < lease.hardAt);
      return false;
    } catch { return false; }
  }

  private async check(lease: Lease) {
    const now = Date.now();
    const runtimeBefore = this.runtime.get(lease.id);
    const dispatches = runtimeBefore?.dispatches;
    const activity = this.activityRevision;
    if (now >= lease.hardAt || (now >= lease.softAt && await this.idle(lease))) {
      await this.serial(async () => {
        if (this.active(lease.workspaceId) !== lease) return;
        if (Date.now() >= lease.hardAt || (activity === this.activityRevision &&
            this.runtime.get(lease.id) === runtimeBefore && runtimeBefore?.dispatches === dispatches &&
            !runtimeBefore?.inFlight)) await this.withdraw(lease);
      });
      return;
    }
    if (!lease.reminded && lease.reminderAt !== null && now >= lease.reminderAt) {
      const notice = await this.notify(lease.workspaceId, "Agent Vault approval ending soon",
        "Review or renew access in the workspace Agent Vault panel.", "vault-reminder-" + lease.id).catch(() => null);
      if (notice?.status === "sent" || notice?.status === "deduplicated") {
        await this.serial(async () => {
          if (this.active(lease.workspaceId) === lease) {
            await this.commit({ ...this.state,
              active: this.state.active.map(item => item === lease ? { ...item, reminded: true } : item) });
          }
        });
        return;
      }
    }
    const runtime = this.runtime.get(lease.id);
    if (runtime && now - runtime.lastChecked < 15_000) return;
    const next = this.retry.get(lease.id);
    if (next && now < next.due) return;
    try {
      const result = await this.network.discover(lease.site, lease.token);
      if (!result || result.expiresAt <= Date.now()) {
        await this.serial(async () => {
          if (this.active(lease.workspaceId)?.id === lease.id) await this.withdraw(lease);
        });
        return;
      }
      const policyChanged = JSON.stringify(result.services) !== JSON.stringify(lease.services) ||
        Boolean(lease.bundle && result.bundle !== lease.bundle);
      if (policyChanged || result.expiresAt < lease.expiresAt) this.closeRuntime(lease.id);
      const ca = !policyChanged && (!runtime || result.expiresAt < lease.expiresAt)
        ? await this.network.verifyProxy(lease.site, lease.token) : undefined;
      await this.serial(async () => {
        if (this.active(lease.workspaceId) !== lease || Date.now() >= lease.hardAt || this.closed) return;
        const expiresAt = Math.min(lease.expiresAt, result.expiresAt);
        const current = {
          ...lease, services: result.services, expiresAt,
          hardAt: Math.min(lease.hardAt, expiresAt), softAt: Math.min(lease.softAt, expiresAt),
        };
        if (policyChanged || current.hardAt <= Date.now() || !current.services.length) {
          await this.withdraw(lease);
          return;
        }
        if (expiresAt !== lease.expiresAt) {
          await this.commit({ ...this.state,
            active: this.state.active.map(item => item === lease ? current : item) });
        }
        if (ca && !this.closed && Date.now() < current.hardAt &&
            !this.revoking.has(lease.workspaceId)) this.openRuntime(current, ca);
        if (runtime) runtime.lastChecked = Date.now();
      });
      this.retry.delete(lease.id);
    } catch (error) {
      logUnexpected("session check", error);
      this.closeRuntime(lease.id);
      this.scheduleRetry(lease.id);
    }
  }

  private scheduleRetry(id: string) {
    const delay = Math.min(60_000, (this.retry.get(id)?.delay ?? 1000) * 2);
    this.retry.set(id, { due: Date.now() + delay, delay });
  }

  private async endPending(lease: Lease, rejecting = false) {
    if (!rejecting && this.validating.has(lease.id)) return;
    const now = Date.now();
    if (now < lease.expiresAt && (this.retry.get(lease.id)?.due ?? 0) > now) return;
    try {
      if (now < lease.expiresAt) await this.network.selfRevoke(lease.site, lease.token);
      await this.serial(async () => {
        await this.commit({ ...this.state, pending: this.state.pending.filter(item => item.id !== lease.id) });
      });
      this.retry.delete(lease.id);
    } catch { this.scheduleRetry(lease.id); }
  }

  private async sendNotices() {
    if (this.sending || this.closed) return;
    this.sending = true;
    try {
      for (const notice of this.state.notices) {
        if (this.closed || !await this.sendNotice(notice)) break;
      }
    } finally { this.sending = false; }
  }

  private async sendNotice(notice: Notice): Promise<boolean> {
    const title = notice.kind === "approved" ? "Agent Vault access approved" : "Agent Vault access extended";
    try {
      const result = await this.notify(notice.workspaceId, title,
        "Review the approval window and Vault expiration in Agent Vault.", "vault-notice-" + notice.id);
      if (result.status !== "sent" && result.status !== "deduplicated") return false;
      await this.serial(async () => {
        await this.commit({ ...this.state, notices: this.state.notices.filter(item => item.id !== notice.id) });
      });
      return true;
    } catch { return false; }
  }

  async refresh() {
    if (!this.journal || this.recoveryFailed || this.closed || this.updating) return;
    this.updating = true;
    void this.sendNotices();
    try {
      await Promise.allSettled([
        ...this.state.active.map(lease => this.check(lease)),
        ...this.state.pending.map(lease => this.endPending(lease)),
      ]);
    } finally { this.updating = false; }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.timer);
    for (const { timer } of this.cutoff.values()) clearTimeout(timer);
    this.cutoff.clear();
    for (const id of this.runtime.keys()) this.closeRuntime(id);
    await this.tail;
    await this.releaseJournal?.();
    this.releaseJournal = undefined;
  }
}
