import { lstat, link, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const providers = {
  kenari: "https://kenari.id/overview",
  bynara: "https://router.bynara.id/status",
  tokenharbor: "https://tokenharbor.ai/dashboard/billing",
  longcat: "https://longcat.ai/platform/usage",
  opendesign: "https://open-design.ai/cloud/dashboard",
} as const;
type Provider = keyof typeof providers;
type Decimal = string | number;
type Window = {
  label: string;
  unit: string;
  used?: number;
  limit?: number;
  remaining?: number;
  percent?: number;
  resets?: string;
  expiresText?: string;
};
type Account = {
  currency?: "USD" | "IDR";
  available?: Decimal;
  balance?: Decimal;
  reserved?: Decimal;
  windows?: Window[];
};
type BrowserCommand = (args: string[]) => Promise<string>;
type BrowserBridge = {
  ensureBrowser(id: string | null, launch: undefined): Promise<string>;
  withBrowserPage<T>(id: string, url: string, work: (session: string, command: BrowserCommand) => Promise<T>,
    command: undefined, beforeNavigate: undefined, env: Record<string, string>): Promise<T>;
};
type Config = {
  sshHost: string;
  sshDirectory: string;
  browserModule?: string;
  browserId?: string;
};

const digestPattern = /^[a-f0-9]{64}$/;
const decimalPattern = /^-?\d{1,40}(?:\.\d{1,24})?$/;
const localExpiry = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const labels = new Set(["Daily allowance", "Request rate", "Current token pack", "5 hours", "Weekly", "Free models", "Pass", "Daily tokens"]);
const units = new Set(["tokens", "requests/min", "credits", "requests", "USD"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDecimal(value: unknown): value is Decimal {
  return typeof value === "number" ? Number.isFinite(value) : typeof value === "string" && decimalPattern.test(value);
}

function isWindowAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function isDate(value: unknown, pattern: RegExp): value is string {
  if (typeof value !== "string" || !pattern.test(value)) return false;
  const iso = pattern === localExpiry ? value.replace(" ", "T") + ".000Z" : value;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString() === iso;
}

function validateAccount(value: unknown): Account {
  if (!isRecord(value)) throw new Error();
  const account: Account = {};
  for (const [key, field] of Object.entries(value)) {
    if (key === "currency" && (field === "USD" || field === "IDR")) account.currency = field;
    else if ((key === "available" || key === "balance" || key === "reserved") && isDecimal(field)) account[key] = field;
    else if (key === "windows" && Array.isArray(field) && field.length <= 64) {
      account.windows = field.map((window: unknown) => {
        if (!isRecord(window) || typeof window.label !== "string" || !labels.has(window.label)
          || typeof window.unit !== "string" || !units.has(window.unit)) throw new Error();
        const sanitized: Window = { label: window.label, unit: window.unit };
        for (const [name, amount] of Object.entries(window)) {
          if (name === "label" || name === "unit") continue;
          if ((name === "used" || name === "limit" || name === "remaining") && isWindowAmount(amount)) sanitized[name] = amount;
          else if (name === "percent" && isWindowAmount(amount)) sanitized.percent = amount;
          else if (name === "resets" && isDate(amount, utc)) sanitized.resets = amount;
          else if (name === "expiresText" && isDate(amount, localExpiry)) sanitized.expiresText = amount;
          else throw new Error();
        }
        return sanitized;
      });
    } else throw new Error();
  }
  return account;
}

// Serialized as one function and evaluated on a task-owned dashboard tab.
export async function readUsage(provider: Provider, origin: string) {
  if (location.origin !== origin) throw new Error();
  const signal = AbortSignal.timeout(20_000);
  async function request(path: string, options?: RequestInit) {
    const response = await fetch(path, {
      ...options, signal, credentials: "include", cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new Error();
    return response;
  }
  async function json(path: string, options?: RequestInit) {
    return (await request(path, options)).json();
  }
  function number(value: unknown): Decimal {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && /^-?\d{1,40}(?:\.\d{1,24})?$/.test(value)) return value;
    throw new Error();
  }
  function count(value: unknown): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error();
    return value;
  }
  function optionalCredits(value: unknown): number | undefined {
    if (value == null) return undefined;
    const amount = Number(number(value));
    if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER) throw new Error();
    return amount;
  }
  function identity(value: unknown): string {
    if (typeof value === "string" && value.trim() && value.length <= 256) return value;
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
    throw new Error();
  }
  function reset(value: unknown): string | undefined {
    if (value == null) return undefined;
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT/.test(value) || !/(Z|[+-]\d\d:\d\d)$/.test(value)) throw new Error();
    return new Date(value).toISOString();
  }

  let ids: string[];
  let scope: "account" | "organization" = "account";
  let account: Account;

  if (provider === "kenari") {
    const workspace = async () => identity((await json("/api/me")).workspace?.id);
    ids = [await workspace()];
    const { perks } = await json("/api/subscription");
    if (await workspace() !== ids[0] || !Array.isArray(perks)) throw new Error();
    const matches = perks.filter((entry: any) => entry.model === "qwen4-35b-a3b-uncensored"
      && entry.granted === true && entry.scope === "workspace" && entry.reset === "daily");
    if (matches.length > 1) throw new Error();
    const perk = matches[0];
    const windows: Window[] = [];
    if (perk && count(perk.expires_at) * 1000 > Date.now()) {
      const limit = count(perk.cap), used = count(perk.used);
      const resets = count(perk.resets_at) * 1000;
      if (limit !== 10_000_000 || used > limit || perk.expires_at !== 1797552000 ||
          resets !== (Math.floor(Date.now() / 86400000) + 1) * 86400000) throw new Error();
      windows.push({ label: "Daily tokens", unit: "tokens", limit, used, resets: new Date(resets).toISOString() });
    }
    account = { windows };
  } else if (provider === "bynara") {
    const session = await json("/api/auth/session");
    ids = [identity(session.user?.id)];
    const [credits, quota] = await Promise.all([json("/api/credits"), json("/api/usage/quota")]);
    if (identity((await json("/api/auth/session")).user?.id) !== ids[0]) throw new Error();
    if (!Array.isArray(quota.buckets)) throw new Error();
    const resets = reset(quota.reset_at);
    const windows: Window[] = quota.buckets.map((bucket: any) => {
      const window: Window = { label: "Daily tokens", unit: "tokens", used: count(bucket.used), resets };
      if (bucket.cap_daily != null) window.limit = count(bucket.cap_daily);
      if (bucket.remaining != null) window.remaining = count(bucket.remaining);
      return window;
    });
    if (quota.free_daily != null) {
      windows.push({ label: "Daily allowance", unit: "tokens", limit: count(quota.free_daily), resets });
    }
    if (quota.rpm_limit != null) windows.push({ label: "Request rate", unit: "requests/min", limit: count(quota.rpm_limit) });
    account = { currency: "IDR", available: number(credits.available), balance: number(credits.balance), reserved: number(credits.held), windows };
  } else if (provider === "tokenharbor") {
    async function billingIdentity() {
      const html = await (await request("/dashboard/billing")).text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const ids = new Set<string>();
      for (const script of doc.scripts) {
        const match = (script.textContent ?? "").match(/^self\.__next_f\.push\((.*)\)$/s);
        if (!match) continue;
        const [, flight] = JSON.parse(match[1]);
        if (typeof flight !== "string") continue;
        const paired = /"userId"\s*:\s*"([^"\\]+)"[^{}]{0,1000}"initialBalance"\s*:|"initialBalance"\s*:[^{}]{0,1000}?"userId"\s*:\s*"([^"\\]+)"/g;
        for (const fields of flight.matchAll(paired)) ids.add(identity(fields[1] ?? fields[2]));
      }
      if (ids.size !== 1) throw new Error();
      return [...ids][0];
    }
    ids = [await billingIdentity()];
    const { wallet } = await json("/api/wallet/live");
    if (await billingIdentity() !== ids[0]) throw new Error();
    const available = [wallet.balance_paid, wallet.balance_trial, wallet.balance_bonus]
      .reduce((sum, value) => sum + Number(number(value)), 0);
    account = { currency: "USD", available: number(available) };
  } else if (provider === "longcat") {
    async function longcatIdentity() {
      return identity((await json("/api/v1/user-current?includeAccountInfo=true")).data?.userId);
    }
    ids = [await longcatIdentity()];
    const response = await json("/api/pay/quota/metering/token-packs/summary", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    if (response.code !== 0 || await longcatIdentity() !== ids[0]) throw new Error();
    const lot = response.data.currentLot;
    const windows: Window[] = [];
    if (lot !== null) {
      const used = count(lot.consumedToken);
      const remaining = count(lot.remainingToken);
      const limit = count(lot.totalToken);
      if (used > limit || remaining > limit || typeof lot.expireTime !== "string"
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(lot.expireTime)) throw new Error();
      windows.push({ label: "Current token pack", unit: "tokens", used, remaining, limit, expiresText: lot.expireTime });
    }
    account = { windows };
  } else {
    const base = "https://amr-api.open-design.ai/api/v1/workspaces";
    const workspace = await json(base + "/current");
    if (workspace.permissions?.canViewUsage !== true) throw new Error();
    const workspaceId = identity(workspace.workspaceId);
    const memberId = identity(workspace.workspaceMemberId);
    ids = [workspaceId, memberId];
    if (workspace.workspaceType === "team") scope = "organization";
    else if (workspace.workspaceType !== "personal") throw new Error();
    const billing = await json(base + "/" + encodeURIComponent(workspaceId) + "/billing/snapshot", {
      headers: { "x-vela-workspace-id": workspaceId },
    });
    if (billing.workspaceId !== workspaceId || billing.workspaceMemberId !== memberId
      || !Array.isArray(billing.designPlanWindows)) throw new Error();
    const windows: Window[] = [];
    for (const window of billing.designPlanWindows) {
      const label = window.kind === "5h" ? "5 hours" : window.kind === "7d" ? "Weekly" : undefined;
      if (!label) continue;
      const credits: Window = { label, unit: "credits", resets: reset(window.resetsAt) };
      const limit = optionalCredits(window.limitCredits);
      const remaining = optionalCredits(window.remainingCredits);
      if (limit !== undefined) credits.limit = limit;
      if (remaining !== undefined) credits.remaining = remaining;
      windows.push(credits);
    }
    account = { currency: "USD", available: number(billing.wallet.balanceUsd), windows };
  }

  const bytes = new TextEncoder().encode(JSON.stringify([provider, ...ids]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { digest, scope, account, capturedAt: new Date().toISOString() };
}

async function readPin(path: string): Promise<string | undefined> {
  const stat = await lstat(path).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!stat) return undefined;
  if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) throw new Error();
  const pin = (await readFile(path, "utf8")).trim();
  if (!digestPattern.test(pin)) throw new Error();
  return pin;
}

async function writePin(path: string, digest: string) {
  const temporary = path + "." + crypto.randomUUID();
  await writeFile(temporary, digest + "\n", { mode: 0o600, flag: "wx" });
  try {
    await link(temporary, path);
  } finally {
    await unlink(temporary);
  }
}

async function transfer(config: Config, provider: Provider, payload: string) {
  // The host and directory are validated before interpolation. The remote directory must already exist.
  const command = `set -eu
umask 077
cd '${config.sshDirectory}'
test -d . && test ! -L '${provider}.json'
tmp=$(mktemp '.${provider}.XXXXXXXX')
trap 'rm -f -- "$tmp"' EXIT
cat > "$tmp"
chmod 600 "$tmp"
test "$(wc -c < "$tmp")" -eq ${Buffer.byteLength(payload, "utf8")}
mv -fT -- "$tmp" '${provider}.json'
test "$(stat -c %a -- '${provider}.json')" = 600`;
  const result = Bun.spawn(["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
    "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=2", "--", config.sshHost, command], {
    stdin: new Blob([payload]), stdout: "ignore", stderr: "ignore", signal: AbortSignal.timeout(40_000),
  });
  if (await result.exited !== 0) throw new Error();
}

async function main() {
  const args = process.argv.slice(2);
  const enroll = args.length === 1 && args[0] === "--enroll";
  if (args.length && !enroll) throw new Error();
  const directory = dirname(fileURLToPath(import.meta.url));
  const config = JSON.parse(await readFile(process.env.RAWROUTE_USAGE_CONFIG ?? join(directory, "collect-usage.json"), "utf8")) as Config;
  if (typeof config.sshHost !== "string" || !/^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(config.sshHost)
    || typeof config.sshDirectory !== "string" || !/^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(config.sshDirectory)
    || config.sshDirectory.split("/").some((part) => part === "." || part === "..")) throw new Error();
  const modulePath = config.browserModule ?? join(process.env.HOME ?? "", ".t3/projects/provider-bridge/browser.ts");
  if (!isAbsolute(modulePath)) throw new Error();
  const bridge = await import(pathToFileURL(modulePath).href) as BrowserBridge;
  const browserId = await bridge.ensureBrowser(config.browserId ?? null, undefined);
  for (const provider of Object.keys(providers) as Provider[]) {
    try {
      const url = providers[provider];
      const pinPath = join(directory, `.${provider}.pin`);
      const pin = await readPin(pinPath);
      if (provider === "kenari" && ((!pin && !enroll) || Date.now() >= Date.parse("2026-12-18T00:00:00Z"))) continue;
      if (!pin && !enroll) throw new Error();
      const summary = await bridge.withBrowserPage(browserId, url, async (session, command) => {
        let sync: string;
        try {
          sync = await command(["cooperate", "sync", "--session", session, "--json"]);
        } catch (error) {
          if (!String(error).includes("ref_not_found")) throw error;
          await command(["observe", "--session", session, "--json"]);
          sync = await command(["cooperate", "sync", "--session", session, "--json"]);
        }
        const context = JSON.parse(sync).context_id;
        if (typeof context !== "string" || !context) throw new Error();
        const script = `(${readUsage.toString()})(${JSON.stringify(provider)}, ${JSON.stringify(new URL(url).origin)})`;
        const result = JSON.parse(await command(["evaluate", "--session", session, "--context", context, "--unverified", "--json", script]));
        if (result.ok !== true || !isRecord(result.value)) throw new Error();
        return result.value;
      }, undefined, undefined, {});
      const { digest, scope, capturedAt, account } = summary;
      if (typeof digest !== "string" || !digestPattern.test(digest) || (pin && digest !== pin)
        || (scope !== "account" && scope !== "organization") || !isDate(capturedAt, utc)) throw new Error();
      const payload = JSON.stringify({ provider, capturedAt, scope, account: validateAccount(account) }) + "\n";
      if (!pin) await writePin(pinPath, digest);
      await transfer(config, provider, payload);
      console.log(`${provider}: synced`);
    } catch {
      console.error(`${provider}: skipped (collection or transfer failed)`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) await main().catch(() => {
  for (const provider of Object.keys(providers)) console.error(`${provider}: skipped (collector unavailable)`);
  process.exitCode = 1;
});
