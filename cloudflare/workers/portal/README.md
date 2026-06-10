# conduit-portal-api — Cloudflare Worker (E.7.3.a)

Read-only API in front of the D1 `conduit-published` database. Serves a single project's published-subset data to the static portal frontend at `projects.roughinadvisory.com`. Enforces per-project PIN auth via bcrypt + HMAC-signed session cookie.

This Worker has the only D1 binding. The D1 database itself is never publicly exposed.

---

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET  | `/api/portal/health` | uptime check (`{ ok: true }`) |
| GET  | `/api/portal/:slug` | project + phases (gates 401 if PIN required) |
| POST | `/api/portal/:slug/auth` | body `{ pin }` — bcrypt.compare; sets `portal_session` cookie on success |
| GET  | `/api/portal/:slug/activity` | published activity stream |
| GET  | `/api/portal/:slug/tasks` | client-visible tasks |
| GET  | `/api/portal/:slug/permits` | client-visible permits |

The `/api` prefix is optional — `/portal/...` works the same way (so this Worker can be mounted via Pages routes or stand-alone at `*.workers.dev`).

### Auth model

- If the project's `client_pin_hash` is `NULL` → reads succeed without auth.
- If it's set → the read endpoints return `401 { error: { require_pin: true } }` until `POST /auth` succeeds. That sets a `portal_session` cookie (HMAC-signed, 24h, slug-bound) which subsequent reads accept.

The cookie is bound to one slug. A leaked cookie cannot be replayed against a different project.

### Auth posture (D-082 + E.7.3.a)

- `client_pin_hash` is a bcrypt hash; the raw PIN is never persisted anywhere on the path between Conduit ↔ D1 ↔ Worker.
- The Worker NEVER returns `client_pin_hash` in any response body — `stripPinHash()` mirrors the same shape the main Conduit app uses (Project responses surface `client_pin_configured: boolean` instead).
- The `PORTAL_COOKIE_SECRET` is a Worker secret (`wrangler secret put`), never committed.

---

## First-time deploy

> **About `wrangler` invocation.** `wrangler` is a local devDependency, not a global install — it's NOT on your `PATH`. Invoke it via `npx wrangler ...` (or the npm-script aliases below). If you see `'wrangler' is not recognized`, that's why.

1. **Install** dependencies:

   ```sh
   cd cloudflare/workers/portal
   npm install
   ```

   The `npm install` will print `4 vulnerabilities` from `npm audit` against wrangler's transitive build-time deps. **Do NOT run `npm audit fix --force`** — that breaking-changes wrangler. The audit-clean version of wrangler doesn't exist as of writing; these advisories are accepted upstream.

2. **Login** (one-time per machine; auth stays cached, nothing committed):

   ```sh
   npx wrangler login
   ```

3. **Set the cookie secret** — paste a long random string when prompted. This signs every session cookie; rotating it invalidates all live sessions. ~32 random characters is enough.

   ```sh
   npx wrangler secret put PORTAL_COOKIE_SECRET
   ```

4. **Deploy**:

   ```sh
   npx wrangler deploy
   # OR equivalently
   npm run deploy
   ```

   First deploy creates the Worker at `https://conduit-portal-api.<your-subdomain>.workers.dev`. Note the URL — the portal frontend (E.7.3.b) will hit it during dev. Production routes the Worker via `projects.roughinadvisory.com/api/*` once Pages is wired (E.7.3.c).

5. **Smoke test**:

   ```sh
   curl https://conduit-portal-api.<your-subdomain>.workers.dev/api/portal/health
   # → {"ok":true,"service":"conduit-portal-api","version":"0.1.0"}

   curl https://conduit-portal-api.<your-subdomain>.workers.dev/api/portal/wdg013-pittsburgh-pa
   # → project + phases JSON (WDG013 has no PIN yet, so this works without auth)
   ```

   On Windows PowerShell, `curl` is aliased to `Invoke-WebRequest` — works for these GETs but the response is wrapped in an object. Use `curl.exe` (the real curl) or `Invoke-RestMethod` for raw JSON.

---

## Local dev (Miniflare)

```sh
cd cloudflare/workers/portal
npm install
npx wrangler dev --remote    # hits the real D1 (need `npx wrangler login` first)
# OR
npx wrangler dev --local     # local D1 emulation (you'd need to seed test data)
# OR
npm run dev                  # equivalent to: wrangler dev
```

`--remote` is usually what you want — the WDG013 row is already in the production D1, and dev becomes "hit the same data the deployed Worker will hit." Listens on `http://localhost:8787` by default.

You'll need the cookie secret available locally too:

```sh
echo PORTAL_COOKIE_SECRET=dev_secret_change_me > .dev.vars
```

`.dev.vars` is gitignored at the repo root; it's read automatically by `wrangler dev`. Don't commit it. The dev secret can be anything reasonably long; production uses `wrangler secret put`.

---

## Logs

Live tail of the deployed Worker:

```sh
npx wrangler tail
# OR
npm run tail
```

Errors at status 5xx are logged with the request path. 4xx (auth failures, not-found) are not — they're not actionable.

---

## What this Worker DOESN'T do

- **Write back to D1.** Read-only by design. The only writer to D1 is Conduit's local publish action (`server/lib/cloudPublisher.js`).
- **Serve static files.** The portal frontend (E.7.3.b) is a separate Pages deployment.
- **Photo uploads.** That's E.7.4 (R2 + a separate upload endpoint).
- **Comments back from clients.** Not in v1 scope.
- **Multi-project session.** A cookie unlocks one project. Each project has its own PIN; clients with access to multiple projects auth into each separately. (Realistic shape — most clients only ever see their own.)

---

## Bundle size

Workers have a 1 MB limit on the free tier and 10 MB on paid. `bcryptjs` is ~50 KB minified; total bundled Worker is well under 100 KB. No concern.

---

## Why HMAC-signed cookie (not JWT)

- Same security properties for our case (server-only secret, signed payload, expiration).
- 1/3 the code, no JWT library dependency.
- Smaller cookies (one signature vs JOSE's structured headers).
- We don't need cross-service token verification — the same Worker that issues the cookie also verifies it.

If we ever add a separate token-issuance service or want clients to verify tokens themselves, swap to JWT then. For E.7.3.a the simpler primitive is right.
