# RawRoute deployment

Linux, Docker Engine, Docker Compose v2 with `up --wait`, and Python 3 are required.
This is a standalone deployment repository. Nothing deploys on clone or test.

## Local source and parallel deployment

`python3 build.py` builds clean committed source from the `rawroute` Git submodule
in this repository and prints the local deployment command. After cloning without
submodules, fetch the source with `git submodule update --init --recursive`. Production deployment accepts a published immutable
image, or a locally built immutable image via `deploy.py --local-image` (no
registry pull). Review schema compatibility before applying either.

To coexist with another deployment, set `RAWROUTE_SITE=:80`,
`RAWROUTE_HTTP_PORT=8081`, `RAWROUTE_HTTPS_PORT=8443`, and
`RAWROUTE_PUBLIC_URL=http://your-server:8081` in `.env`. The default remains HTTPS
on ports 80/443. Host port 8443 is reserved but does not serve HTTPS in HTTP mode.
Persist imported runtime overrides/secrets in private `.state/runtime.env`
(raw Docker env-file format; requires Compose 2.30+). Explicit Compose environment
values override that file. Keep it mode 0600 and `.state/` private.

Parallel installations must use independent data volumes. Import the entire data
volume only with the original writer stopped, then restart the original. Apply
any required offline migrations only to the new copy before starting it.
Credentials and data start identical; subsequent writes are independent.
Keep the old deployment and its data until a deliberate final cutover.

For an existing Cloudflare/Tailscale tunnel to `127.0.0.1:8080`, use HTTP mode
(`RAWROUTE_SITE=:80`, `RAWROUTE_HTTP_PORT=8080`) and set `RAWROUTE_PUBLIC_URL`
to the external HTTPS URL. Include both external origins in
`RAWROUTE_ALLOWED_ORIGINS` in the private runtime env file. Caddy trusts forwarded
headers from private-network proxies so external HTTPS sessions remain secure.

## Optional catalog and account bridge

After building RawRoute, add `--bridge` to each deployment that should include
the additional model catalogs and provider account overviews. Preview first, then append `--apply` to run the transaction.

```sh
git submodule update --init --recursive rawroute rawroute-bridge
python3 build.py
python3 deploy.py --bridge --local-image "rawroute-local:sha-$(git -C rawroute rev-parse HEAD)"
```

From a separate worktree, export `RAWROUTE_DEPLOYMENT_ROOT` pointing to the
existing deployment directory for both deploy and recovery. Its private state,
backups, Caddy mounts and .env stay in place. Source comes from this checkout.

Private deployment backups are written under `~/rawroute-deployment-backups` by
default; set `RAWROUTE_DEPLOYMENT_BACKUPS` to use another private directory and
pass the same setting to recovery. Keep backups off constrained data mounts.

The sidecar builds before maintenance, has outbound network access and no
published ports. RawRoute reads its Unix socket through a read-only volume.
Public pricing needs no cookie. The shared catalog always uses provider-wide
data. Remove any legacy BYNARA_API_KEY filter from deployment configuration
when migrating. Review auto-enable before syncing a previously filtered list.
For development outside Docker,
run `bun start` in rawroute-bridge and set `RAWROUTE_BRIDGE_URL=http://127.0.0.1:3000`
on the RawRoute server for catalog access only.

Account overviews require the private socket. Docker configures it with
`--bridge`. For local development, set `BRIDGE_SOCKET` on the bridge and
`RAWROUTE_BRIDGE_SOCKET` on RawRoute to the same socket path in a private
directory. The key row opens balance, limits and usage for supported providers.
The bridge can read selected-key information directly. Optional browser
sessions, organization keys and CLI quota snapshots are bound to specific
workspace, provider and key IDs in the source checkout's `rawroute-bridge/.env`.
See the [binding instructions](rawroute-bridge/README.md#private-credentials).
Use mode 0600. Only the bridge service receives that file.
RawRoute detects providers by hostname or linked catalog ID. An exact supported URL takes precedence. For a
custom HTTPS URL matched by catalog, confirm the destination before sending
the selected key. Only confirm if that key belongs to the named service.

The Models tab supports `bynara`, `kenari`, `tokenharbor`, `longcat`, `meta`,
`opendesign`, `openrouter`, `nous` and `tokenrouter`. RawRoute merges exact native IDs with models.dev.
See the [provider audit](PROVIDER_AUDIT.md) for scope and limitations. Existing custom rates
stay local. Reset a linked model to follow its catalog pricing and show active
discounts. RawRoute refreshes linked bridge catalogs about every five minutes and keeps the
upstream catalog on bridge failures. Writes wait for a complete provider snapshot. Verified list rates resume
at the exact promo end even offline. Deployed bridge snapshots retain private runtime files for rollback.

Omit `--bridge` to disconnect on the next deployment. To stop a previously
started sidecar after disconnecting, run
`RAWROUTE_IMAGE=unused docker compose --profile bridge stop bridge` in the
deployment directory using the updated Compose file. Existing linked rows remain.

## Optional usage sync from a signed-in computer

The [collector](collector/collect-usage.ts) reads Kenari, Bynara, Token Harbor,
LongCat and OpenDesign on the browser host. Each account must correspond
to the local key selected in [the bridge configuration](rawroute-bridge/README.md#browser-hosted-usage-summaries).
The collector requires Bun, mise, BrowserSkill, a connected browser and an
existing SSH connection to the deployment user with a verified host key.
It opens temporary dashboard tabs and leaves browser credentials on that host.

1. Create `~/.local/share/rawroute/provider-usage` on the deployment host
   with mode 0700. Its owner must match the bridge UID (1000 in this image).
   Compose mounts this directory read-only. Use `RAWROUTE_BRIDGE_USAGE_DIR`
   for a different path. Do not share this directory between deployments.
2. On the browser host copy `collector/collect-usage.ts` to a private
   `~/.local/share/rawroute/` directory. In the same directory create a
   private `collect-usage.json` containing `sshHost` (SSH alias),
   `sshDirectory` (absolute destination path) and optionally `browserModule`
   (absolute path to the trusted provider-bridge browser.ts module, default
   `~/.t3/projects/provider-bridge/browser.ts`) and `browserId`.
3. Verify the signed-in accounts before running
   `mise exec -- bun ~/.local/share/rawroute/collect-usage.ts --enroll`.
   Enrollment pins identity digests locally. Future runs skip mismatches.
   To change an account, stop the timer, verify the new mapping, remove only
   its old private pin and summary and repeat enrollment.
4. Install the two supplied unit files under `~/.config/systemd/user/`,
   run `systemctl --user daemon-reload` and
   `systemctl --user enable --now rawroute-provider-usage.timer`.
   The timer runs every 20 minutes while the user manager is active.
   Use `systemctl --user start rawroute-provider-usage.service` to refresh
   immediately and `systemctl --user disable --now rawroute-provider-usage.timer`
   to stop future runs.

For the Kenari Qwen subscriber event, update the browser host's collector
and enroll the selected Kenari workspace before December 18, 2026 at 07:00 WIB.
Set `KENARI_PRIMARY_BINDING` and `KENARI_PRIMARY_SUMMARY=1` in the private
bridge environment. Only a token count, limit and reset time leave the browser
for this event. Existing installs without a Kenari pin skip this collection.

If a browser disconnects, a session expires or SSH fails, the last successful
summary expires within one hour. Reconnect the browser or sign in again and
run the service. Check per-provider status through the user service journal.
No dashboard is published by the collector.

## Linked-server usage sync

Set `RAWROUTE_PUBLIC_ORIGIN` in A's `.env` to its canonical HTTPS origin, such as
`https://gateway.example.com`, with no path or trailing slash. This is the trusted
origin used in pairing links; the app does not derive it from request headers.
B does not need a public origin. Keep both servers on the same immutable RawRoute
release and verify their local health, Storage, request path and budget before
pairing from B's Linked Servers settings.

Before rollout, rehearse `migrations/linked-servers.js` with a sanitized,
stopped-writer volume archive (mode 0600) on an isolated Docker volume:

```sh
python3 deploy.py docker.io/rasyidrafi/rawroute:sha-<full-commit> \
  --rehearse-sync /private/path/sanitized-volume.tar
```

The rehearsal does not use the production volume or start the app service. Normal
deployment previews and applies the migration with the writer stopped, verifies
the post-migration database, and retains the full-volume recovery backup. Follow
the same-version rollout and first-sync reconciliation steps in `plan.md` before
enabling a link. Unlink stops future exchange and keeps already applied peer usage.

The full-volume backup includes the database-adjacent `rawroute.sqlite.sync-key`
identity file. Restore it together with `rawroute.sqlite`; never restore or replace
either one independently. Keep the original volume and backup until recovery and
service health are verified. If the deployment journal is pending, use the
matching recovery command below and do not start an old image against migrated
data.

## Setup (when ready)

Point a public DNS hostname at the server and allow inbound TCP 80/443. Copy
`.env.example` to `.env` and set `RAWROUTE_HOST`. Caddy obtains and persists TLS
certificates automatically. This stack owns ports 80/443; do not run it beside
another proxy using those ports without adapting the deployment boundary.

Preview only (safe; no Docker commands or files written):

```sh
python3 deploy.py docker.io/rasyidrafi/rawroute:sha-<full-commit>
```

This release is the stopped-writer Codex credential migration. Use the published
immutable image only after CI and the image are ready:

```sh
python3 deploy.py docker.io/rasyidrafi/rawroute:sha-<full-commit> --apply
```

Use an actual published commit tag or image digest, not the literal placeholder.
The script resolves the pulled image to its local content ID before starting it.
Initial login uses password `123456` and requires a password change.

## Deployment behavior

1. Pull and pin the candidate and previous images by local image ID; validate both
   Compose configurations and the offline migration helper before downtime.
2. Journal the previous image/config, enter Caddy maintenance (503,
   Retry-After, no caching), and verify the ingress gate.
3. Gracefully stop the only `/data` writer (60-second grace) and verify the
   volume is idle. Create and verify a private, full-volume backup containing
   SQLite/WAL, CLIProxy auth/config, and Storage state.
4. Run the required offline migrations (Codex credentials, usage protocol, and
   model pricing grouping cleanup) with preview, apply under `--writers-stopped`,
   and re-preview with network disabled. Each applied migration keeps a verified
   database backup.
5. Start the candidate with CLIProxy settings removed and Storage host publishing
   disabled. Require database and internal Storage readiness, exact image/volume,
   and verify port 9000 is not reachable on the host.
6. Durably commit, then publish Storage only on `127.0.0.1:9000`, verify it, and
   reopen Caddy only after readiness. Before commit, failures restore the matching
   full-volume backup when data may have changed, then the prior image/config.
   After Storage is published, recovery never restores stale data; it resumes the
   committed candidate.

During startup Docker checks readiness every 500 ms so both application starts
can proceed promptly. Normal health checks run every two seconds.
Downloads and image validation are outside downtime. Downtime includes drain,
full backup, offline migration, and candidate startup/readiness; large data
volumes increase it. Existing AI streams may finish during drain, but are not
transferable and can be interrupted at the shutdown deadline. This is less
downtime, NOT zero downtime. No parallel writers or rolling replicas are used.
Recovery can fail (for example, if Docker, storage, or the host fails), and abrupt
process termination can interrupt it; monitor the deployment until public service
is confirmed.

This migration requires an existing `rawroute-production` application and the
fixed external volume `rawroute-production-data`; it does not install a fresh
deployment or adopt another Compose volume. Never run two deployments against the
same data. The script checks running Docker containers using this volume but
cannot detect native processes, remote writers, or bind-mount aliases. Keep one
deployment owner.

Storage's S3 API listens over HTTP at `http://127.0.0.1:9000` on the host. It is
loopback-only and is not covered by Caddy's HTTPS listener. Remote S3 clients
need a separately configured TLS-terminating proxy that forwards to this local
endpoint; never expose port 9000 directly. Storage creates its encryption key in
the persistent data volume, which full-volume backups include. Preserve the
matching key when restoring; saved Storage credentials cannot be recovered
without it. Backups contain credentials; restrict access and encrypt off-host
copies.

## Recovery and migration releases

If automatic recovery fails, immediately inspect `.state/pending.json`, container logs,
and the backup, and restore service. If the deployment process is killed or the host
fails during maintenance, recovery must also be initiated manually.
If interrupted before the durable commit/Storage-publish boundary, recovery
restores the matching old data, image, and configuration. After that boundary it
resumes only the candidate and never restores the pre-migration snapshot:

```sh
python3 deploy.py --recover --apply
```

If the previous image was the cause of failure or is unavailable, repair manually;
do not repeatedly retry recovery blindly. First-install failures have no previous
image and require manual repair. Retain `.state/`, local previous images, and backups.
Do not prune images during an update/recovery or run `docker compose down -v`.

The script implements this Codex migration only; it does not infer compatibility,
retain CLIProxy at runtime, or accept a compatibility bypass. Backups contain
credentials: restrict access, encrypt off-host copies, test restoration, and
manage retention. No existing image, backup, or data is pruned or deleted.

The proxy is not recreated during normal updates. Updating Caddy/Caddyfile is a
separate maintenance operation; validate configuration and use graceful reload.
The final application readiness check is internal: separately verify public HTTPS,
DNS, certificate issuance, and firewall reachability. Do not use unattended cron
deployments or external Compose operations alongside this script's lock.

## Local checks (no Docker/deployment)

```sh
python3 -m unittest -v
```

## Realtime access

See [RawRoute’s external app guide](rawroute/README.md#realtime-for-external-apps)
for WebSocket voice, WebRTC, temporary client secrets and experimental Skydive.
Use the [Rosetta fork](rawroute/vendor/rosetta-ai/README.md#realtime) for browser
connections and event translation. Keep WebSocket upgrades enabled and forward
the `Sec-WebSocket-Protocol` header without logging it.

### Native Codex Live

Connect a Codex OAuth account in the workspace. Use a workspace API key without a spend cap (metered Live billing is not supported). The catalog lists `codex/gpt-live-1.1-codex` as `openai-realtime`. Availability depends on the upstream account.

1. Send a bearer-authenticated multipart `POST /v1/realtime/calls` with the WebRTC offer string in `sdp` and JSON text in `session`, e.g. `{"type":"realtime","model":"gpt-live-1.1-codex","output_modalities":["audio"]}`.
2. Use the 201 SDP answer as the remote description. Take the last segment of the response's `Location` and open `wss://<host>/v1/realtime?call_id=<id>` with the same bearer key within 60 seconds. Keep the key server-side. The sideband forwards native Codex Live V3 events, including `delegation.created` and `delegation.context.append`. Audio travels directly over WebRTC.
3. Close the sideband to end the call. In **Gateway → Realtime**, workspace admins can inspect the account, key name/ID and duration, force stop, or retry an unconfirmed hangup.

The single gateway process rotates through idle enabled accounts in the key's workspace. It reserves each upstream account identity once across workspaces, including connection setup and hangup. HTTP 409 means all eligible accounts are busy. A failed hangup keeps that account blocked until a successful retry. Locks are in memory and cannot coordinate separate installations or track calls made outside RawRoute.
