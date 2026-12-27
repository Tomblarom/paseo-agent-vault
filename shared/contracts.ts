import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const minute = 60_000;
const connectionText = z.string().refine(value => !/agv_/i.test(value));
export const bundleName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);

export const settings = defineSettings({
  id: "vault",
  scope: "host",
  version: 1,
  schema: z.object({
    vaultUrl: z.string().max(512).and(connectionText).default(""),
    proxyAddress: z.string().max(512).and(connectionText).default(""),
    caFingerprint: z.string().max(128).and(connectionText).default(""),
    bubblewrap: z.boolean().default(false),
    allowPublicPlainHttp: z.boolean().default(false),
    approvalMinutes: z.number().int().min(1).max(52_596_000).default(300),
    graceMinutes: z.number().int().min(0).max(52_596_000).default(120),
    reminderMinutes: z.number().int().min(0).max(52_596_000).default(15),
    issuer: z.string().max(512).and(connectionText).default(""),
    clientId: z.string().max(255).and(connectionText).default(""),
    vaultProjectId: z.union([z.uuid(), z.literal("")]).default(""),
    vaultIdentityId: z.union([z.uuid(), z.literal("")]).default(""),
    defaultBundle: z.union([bundleName, z.literal("")]).default(""),
    allowedBundles: z.array(bundleName).max(40).default([]),
  }),
});
export type VaultSettings = z.output<typeof settings.schema>;

export const workspace = z.object({ workspaceId: z.string().min(1).max(256) });
export const phase = z.enum(["unapproved", "checking", "paused", "active", "draining", "revoking", "unavailable"]);
export const view = z.object({
  phase,
  revision: z.string().nullable(),
  vaultOrigin: z.string().nullable(),
  proxyOrigin: z.string().nullable(),
  leaseOrigin: z.string().nullable(),
  leaseProxy: z.string().nullable(),
  approvalMinutes: z.number(),
  graceMinutes: z.number(),
  softAt: z.number().nullable(),
  hardAt: z.number().nullable(),
  expiresAt: z.number().nullable(),
  services: z.array(z.string()),
  toolDelivery: z.enum(["unknown", "available", "unavailable", "mixed"]),
  pending: z.number(),
  isolation: z.enum(["off", "checking", "available", "unavailable"]),
  bundle: z.string().nullable().default(null),
});
export type LeaseView = z.output<typeof view>;
const result = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), view }),
  z.object({ ok: z.literal(false), message: z.string() }),
]);
export type LeaseResult = z.output<typeof result>;

export const getLease = defineRpc({ name: "lease.status", input: workspace, output: view });
// Keep secrets out of host-side validation errors. The handler validates this input
// separately and returns a fixed error for malformed requests.
export const approvalInput = workspace.extend({
  revision: z.string().min(1).max(256),
  paste: z.string().min(1).max(8192),
});
export const approveLease = defineRpc({
  name: "lease.approve",
  input: z.custom<z.input<typeof approvalInput>>(() => true),
  output: result,
});
export const revokeLease = defineRpc({ name: "lease.revoke", input: workspace, output: result });

const deviceView = z.object({
  status: z.enum(["disabled", "blocked", "idle", "starting", "ready", "checking", "complete", "error"]),
  bundle: z.string().nullable(),
  requestId: z.string().nullable().default(null),
  approvalMinutes: z.number().nullable(),
  graceMinutes: z.number().nullable(),
  reason: z.string().nullable(),
  expiresAt: z.number().nullable(),
  code: z.string().nullable(),
  verificationUrl: z.string().nullable(),
  codePrefilled: z.boolean(),
  message: z.string().nullable(),
  choices: z.array(bundleName).max(41).default([]),
});
export type DeviceView = z.output<typeof deviceView>;
export const getDevice = defineRpc({ name: "device.status", input: workspace, output: deviceView });
export const startDevice = defineRpc({ name: "device.start", input: workspace.extend({ bundle: bundleName.optional(), ifIdle: z.boolean().optional() }), output: deviceView });
export const cancelDevice = defineRpc({ name: "device.cancel",
  input: workspace.extend({ requestId: z.uuid() }), output: deviceView });
export const testConnection = defineRpc({
  name: "vault.test-connection", input: z.object({}),
  output: z.array(z.object({ step: z.string(), ok: z.boolean(), message: z.string(), checked: z.boolean().default(true) })),
});

const lockView = z.object({
  status: z.enum(["setup", "unlocked", "locked", "mismatch", "unavailable"]),
  revision: z.string().nullable(),
  message: z.string().optional(),
});
export type LockView = z.output<typeof lockView>;
export const getLock = defineRpc({ name: "vault.lock-status", input: z.strictObject({}), output: lockView });
export const createLock = defineRpc({
  name: "vault.lock-settings",
  input: z.strictObject({ revision: z.string().min(1).max(256) }),
  output: lockView,
});
