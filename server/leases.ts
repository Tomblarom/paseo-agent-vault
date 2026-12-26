import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSettingsState } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import type { ProxyAgent } from "undici";
import { minute, settings, type LeaseView, type LeaseResult } from "../shared/contracts";
import { Journal, type JournalState, type Lease, type Notice } from "./journal";
import {
  bindEndpoints, discover, parsePaste, publicOrigin, redact, selfRevoke,
  transport, verifyProxy, VaultError,
} from "./network";

type Runtime = {
  dispatcher: ProxyAgent;
  stop: AbortController;
  inFlight: number;
  lastChecked: number;
};
type Config = PluginSettingsState<typeof settings.schema>;

export class Leases {
  private state: JournalState = { version: 1, active: [], pending: [], notices: [] };
  private runtime = new Map<string, Runtime>();
  private delivery = new Map<string, { workspace: string; delivers: boolean }>();
  private retry = new Map<string, { due: number; delay: number }>();
  private config?: Config;
  private paseo?: PaseoApi;
  private journal?: Journal;
  private tail: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private updating = false;
  private sending = false;
  private cutoff = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  private recoveryFailed = false;

  constructor(
    private readonly notifications: PluginServerContext["notifications"],
    private readonly isolation: () => LeaseView["isolation"],
  ) {}

  start(home: string) {
    void this.serial(async () => {
      this.journal = await Journal.open(home);
      this.state = await this.journal.load();
      this.scheduleCutoffs();
    }).catch(() => { this.recoveryFailed = true; });
    this.timer = setInterval(() => { void this.tick(); }, 1000);
  }

  setConfig(config: Config) { this.config = config; }
  setPaseo(paseo: PaseoApi) { this.paseo = paseo; }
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
    await this.journal.save(next);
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

  private notify(workspaceId: string, title: string, body: string, key?: string) {
    return this.notifications.send({
      title, body, open: { type: "workspace", workspaceId },
      ...(key ? { key } : {}),
    });
  }

  request(workspaceId: string) {
    void this.notify(workspaceId, "Agent Vault approval requested",
      "Open Agent Vault in this workspace to review access.", "vault-request-" + workspaceId).catch(() => undefined);
  }

  view(workspaceId: string): LeaseView {
    const now = Date.now();
    const lease = this.active(workspaceId);
    const config = this.config?.status === "ready" ? this.config.values : undefined;
    const delivery = [...this.delivery.values()].filter(item => item.workspace === workspaceId);
    const pending = this.state.pending.filter(item => item.workspaceId === workspaceId).length;
    const phase = this.recoveryFailed || !this.journal ? "unavailable"
      : lease && now < lease.hardAt
        ? !this.runtime.has(lease.id) ? "checking" : now >= lease.softAt ? "draining" : "active"
        : pending || lease ? "revoking" : "unapproved";
    return {
      phase, pending, isolation: this.isolation(),
      revision: this.config?.status === "ready" ? this.config.revision : null,
      vaultOrigin: config ? publicOrigin(config.vaultUrl) : null,
      proxyOrigin: config ? publicOrigin(config.proxyAddress, true) : null,
      leaseOrigin: lease?.site.vault ?? null,
      leaseProxy: lease?.site.proxy ?? null,
      approvalMinutes: config?.approvalMinutes ?? 300,
      graceMinutes: config?.graceMinutes ?? 120,
      softAt: lease?.softAt ?? null, hardAt: lease?.hardAt ?? null, expiresAt: lease?.expiresAt ?? null,
      services: lease?.services.map(service => redact(service.name)) ?? [],
      toolDelivery: !delivery.length ? "unknown" : delivery.every(item => item.delivers) ? "available"
        : delivery.every(item => !item.delivers) ? "unavailable" : "mixed",
    };
  }

  private action(workspaceId: string, work: () => Promise<void>): Promise<LeaseResult> {
    return work().then(() => ({ ok: true as const, view: this.view(workspaceId) })).catch(error => ({
      ok: false as const,
      message: error instanceof VaultError ? error.message : "The Vault action could not be completed. Check the connection and try again.",
    }));
  }

  approve(workspaceId: string, revision: string, paste: string): Promise<LeaseResult> {
    return this.action(workspaceId, async () => {
      const config = this.config;
      if (config?.status !== "ready" || config.revision !== revision) {
        throw new VaultError("Settings changed. Review the Vault and proxy addresses and try again.");
      }
      const token = parsePaste(paste);
      const site = await bindEndpoints(config.values);
      const discovery = await discover(site, token);
      if (!discovery || discovery.expiresAt <= Date.now()) throw new VaultError("This Vault session is expired, revoked or invalid.");
      if (!discovery.services.length) throw new VaultError("This Vault session has no supported services ready to use.");
      const ca = await verifyProxy(site, token);
      await this.serial(async () => {
        if (this.config?.status !== "ready" || this.config.revision !== revision) {
          throw new VaultError("Settings changed. Review the Vault and proxy addresses and try again.");
        }
        if ([...this.state.active, ...this.state.pending].some(item => item.token === token)) {
          throw new VaultError("This session is already recorded. Use Extend or create a fresh session in Vault.");
        }
        const now = Date.now();
        const softAt = Math.min(now + config.values.approvalMinutes * minute, discovery.expiresAt);
        if (softAt <= now) throw new VaultError("This Vault session has expired.");
        const hardAt = Math.min(softAt + config.values.graceMinutes * minute, discovery.expiresAt);
        const reminderAt = config.values.reminderMinutes === 0 ? null
          : Math.max(now, softAt - config.values.reminderMinutes * minute);
        const lease: Lease = {
          id: randomUUID(), workspaceId, token, site, ...discovery,
          softAt, hardAt, reminderAt, reminded: false,
        };
        const old = this.active(workspaceId);
        if (old) this.closeRuntime(old.id);
        await this.commit({
          ...this.state,
          notices: [...this.state.notices, { id: randomUUID(), workspaceId, kind: "approved" }],
          active: [...this.state.active.filter(item => item.workspaceId !== workspaceId), lease],
          pending: old ? [...this.state.pending, old] : this.state.pending,
        });
        this.openRuntime(lease, ca);
      });
      void this.sendNotices();
      void this.tick();
    });
  }

  extend(workspaceId: string, revision: string): Promise<LeaseResult> {
    return this.action(workspaceId, async () => {
      await this.serial(async () => {
        const lease = this.active(workspaceId);
        const config = this.config;
        if (config?.status !== "ready" || config.revision !== revision) {
          throw new VaultError("Settings changed. Review the approval window and try again.");
        }
        const now = Date.now();
        if (!lease || now >= lease.hardAt || !this.runtime.has(lease.id)) {
          throw new VaultError("There is no usable approval to extend. Approve a fresh session.");
        }
        const softAt = Math.min(now + config.values.approvalMinutes * minute, lease.expiresAt);
        if (softAt <= lease.softAt) throw new VaultError("The new window would not extend this approval.");
        const updated = {
          ...lease, softAt, hardAt: Math.min(softAt + config.values.graceMinutes * minute, lease.expiresAt),
          reminded: false, reminderAt: config.values.reminderMinutes === 0 ? null
            : Math.max(now, softAt - config.values.reminderMinutes * minute),
        };
        await this.commit({
          ...this.state, active: this.state.active.map(item => item.id === lease.id ? updated : item),
          notices: [...this.state.notices, { id: randomUUID(), workspaceId, kind: "extended" }],
        });
      });
      void this.sendNotices();
    });
  }

  revoke(workspaceId: string): Promise<LeaseResult> {
    return this.action(workspaceId, async () => {
      await this.serial(async () => {
        const lease = this.active(workspaceId);
        if (lease) await this.withdraw(lease);
      });
      void this.tick();
    });
  }

  private openRuntime(lease: Lease, ca: string) {
    this.closeRuntime(lease.id);
    this.runtime.set(lease.id, {
      dispatcher: transport(lease.site, lease.token, ca),
      stop: new AbortController(), inFlight: 0, lastChecked: Date.now(),
    });
  }

  private closeRuntime(id: string) {
    const runtime = this.runtime.get(id);
    if (!runtime) return;
    this.runtime.delete(id);
    runtime.stop.abort();
    void runtime.dispatcher.destroy().catch(() => undefined);
  }

  private async withdraw(lease: Lease, alreadyEnded = false) {
    this.closeRuntime(lease.id);
    const pending = alreadyEnded || lease.expiresAt <= Date.now() ? this.state.pending : [...this.state.pending, lease];
    await this.commit({
      ...this.state, active: this.state.active.filter(item => item.id !== lease.id), pending,
    });
  }

  getAccess(workspaceId: string) {
    const lease = this.active(workspaceId);
    if (!lease || Date.now() >= lease.hardAt) throw new VaultError("This workspace needs a current Agent Vault approval.");
    const runtime = this.runtime.get(lease.id);
    if (!runtime) throw new VaultError("The Vault session is being checked or is temporarily unavailable.");
    runtime.inFlight++;
    return {
      lease, dispatcher: runtime.dispatcher, signal: runtime.stop.signal,
      finish: () => { runtime.inFlight--; },
    };
  }

  private async idle(lease: Lease): Promise<boolean> {
    const paseo = this.paseo;
    if (!paseo || this.runtime.get(lease.id)?.inFlight) return false;
    try {
      const snapshot = await paseo.agents.list({
        filter: { workspaceId: lease.workspaceId, includeInternal: true, includeBackground: true },
        page: { limit: 100 },
      });
      if (snapshot.pageInfo.hasMore) return false;
      for (const { agent } of snapshot.entries) {
        if (agent.status === "running" || agent.status === "initializing") return false;
        if (agent.status !== "closed" && agent.status !== "error") {
          const inventory = agent.backgroundWork;
          if (inventory && (inventory.runningCount ?? inventory.count) > 0) return false;
          if (!inventory && agent.provider !== "claude" && agent.provider !== "codex") return false;
        }
      }
      return !this.runtime.get(lease.id)?.inFlight;
    } catch { return false; }
  }

  private async check(lease: Lease) {
    const now = Date.now();
    if (now >= lease.hardAt || (now >= lease.softAt && await this.idle(lease))) {
      await this.serial(async () => {
        if (this.active(lease.workspaceId) === lease) await this.withdraw(lease);
      });
      return;
    }
    if (!lease.reminded && lease.reminderAt !== null && now >= lease.reminderAt) {
      const notice = await this.notify(lease.workspaceId, "Agent Vault approval ending soon",
        "Review or extend access in the workspace Agent Vault panel.", "vault-reminder-" + lease.id).catch(() => null);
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
      const result = await discover(lease.site, lease.token);
      if (!result || result.expiresAt <= Date.now()) {
        await this.serial(async () => {
          if (this.active(lease.workspaceId)?.id === lease.id) await this.withdraw(lease, true);
        });
        return;
      }
      const ca = runtime ? undefined : await verifyProxy(lease.site, lease.token);
      await this.serial(async () => {
        if (this.active(lease.workspaceId) !== lease || Date.now() >= lease.hardAt || this.closed) return;
        const expiresAt = Math.min(lease.expiresAt, result.expiresAt);
        const current = {
          ...lease, services: result.services, expiresAt,
          hardAt: Math.min(lease.hardAt, expiresAt), softAt: Math.min(lease.softAt, expiresAt),
        };
        await this.commit({ ...this.state,
          active: this.state.active.map(item => item === lease ? current : item) });
        if (ca) this.openRuntime(current, ca);
        if (runtime) runtime.lastChecked = Date.now();
      });
      this.retry.delete(lease.id);
    } catch {
      this.closeRuntime(lease.id);
      this.scheduleRetry(lease.id);
    }
  }

  private scheduleRetry(id: string) {
    const delay = Math.min(60_000, (this.retry.get(id)?.delay ?? 1000) * 2);
    this.retry.set(id, { due: Date.now() + delay, delay });
  }

  private async endPending(lease: Lease) {
    const now = Date.now();
    if (now < lease.expiresAt && (this.retry.get(lease.id)?.due ?? 0) > now) return;
    try {
      if (now < lease.expiresAt) await selfRevoke(lease.site, lease.token);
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

  private async tick() {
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

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const { timer } of this.cutoff.values()) clearTimeout(timer);
    this.cutoff.clear();
    for (const id of this.runtime.keys()) this.closeRuntime(id);
  }
}
