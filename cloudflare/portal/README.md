# conduit-portal — client portal frontend (E.7.3.b)

Read-only React app served at `https://projects.roughinadvisory.com/<slug>`. Talks to the [conduit-portal-api Worker](../workers/portal/) which reads from the D1 published-subset DB. Privacy filters apply at the publish boundary (in Conduit's local server) — this app trusts whatever the Worker returns.

Built as a separate Vite app (not a sub-route of the main Conduit client at `client/`) so it can deploy independently to Cloudflare Pages. Visual language mirrors the main app intentionally — same color tokens, same status pills, same activity-card shape.

---

## Routes

| Path | Page |
|---|---|
| `/` | Landing — bare-domain message ("Use the URL your PM sent you") |
| `/:slug` | Project portal — header + phase strip + activity / tasks / permits |
| `*` | 404 |

When a project's `client_pin_hash` is set, hitting `/:slug` triggers the API's 401 + the portal renders [`PinGate`](src/components/PinGate.tsx). Successful auth sets a session cookie (Worker-side, HMAC-signed, 24h) and the portal re-runs every query.

---

## Local dev

```sh
cd cloudflare/portal
npm install
npm run dev
```

Vite serves at `http://localhost:5174/`. `/api/*` requests proxy to the deployed Worker by default.

To point at a `wrangler dev` instance instead (e.g., for local Worker iteration):

```sh
echo VITE_PORTAL_API_PROXY_TARGET=http://localhost:8787 > .env.local
npm run dev
```

`.env.local` is gitignored.

### Smoke test against the live Worker

```sh
# WDG013 has no PIN, so the page renders without auth
open http://localhost:5174/wdg013pittsburghpa
```

Every section will render (header, phase strip with 11 phases, activity / tasks / permits empty-states because nothing is flagged client-visible yet).

---

## Production build

```sh
npm run build
```

Outputs `dist/`. Deploy to Cloudflare Pages (E.7.3.c):

```sh
# from cloudflare/portal/
npx wrangler pages deploy ./dist --project-name=conduit-portal
```

First deploy creates the Pages project at `https://conduit-portal.pages.dev`. Subsequent deploys update it.

To wire the custom domain `projects.roughinadvisory.com`:
1. In the Cloudflare dashboard → Pages → conduit-portal → Custom domains, add `projects.roughinadvisory.com`.
2. Cloudflare's DNS (you already use it for the zone) auto-creates the CNAME.
3. SSL provisions automatically; usually <2 min.

To route the API proxy: in the same Pages project → Functions → Routes (or `_routes.json` config in `dist/`), add `/api/portal/*` → `conduit-portal-api` Worker. Until that's wired, the prod build will hit a same-origin `/api/portal/*` URL that 404s. Set `VITE_PORTAL_API_BASE` to the absolute Worker URL (`https://conduit-portal-api.<sub>.workers.dev/api/portal`) for the production build if you want to skip the Pages-route step temporarily.

---

## Type-check

```sh
npm run type-check
```

Vite's `npm run build` runs `tsc -b` first; type errors fail the build.

---

## File layout

```
src/
├── main.tsx              entry — QueryClientProvider + RouterProvider
├── App.tsx               router config
├── index.css             design tokens (mirror of client/src/index.css)
├── lib/
│   ├── portalApi.ts      typed fetch wrappers + PortalApiError
│   └── colors.ts         per-project color hex + status semantic mapper
├── components/
│   ├── PortalHeader.tsx  color stripe + project name + status banner + target date
│   ├── PhaseStrip.tsx    horizontal phase progress bar
│   ├── ActivityStream.tsx chronological published_summary cards (token-grammar HTML)
│   ├── TaskList.tsx      grouped by phase + task_group
│   ├── PermitList.tsx    permits with status pill + key dates
│   ├── PinGate.tsx       401 → password input → POST /auth → session cookie
│   ├── ProjectColorBar.tsx
│   └── StatusPill.tsx
└── pages/
    ├── Landing.tsx       bare-domain message
    ├── Portal.tsx        the project page
    └── NotFound.tsx
```

---

## Deps

- `react`, `react-dom`, `react-router` — runtime
- `@tanstack/react-query` — data fetching + caching
- `clsx` — conditional class names
- `tailwindcss`, `@tailwindcss/vite` — styling
- `vite` — bundler

No dnd-kit (read-only — no reordering). No Radix Dialog (the PIN gate is full-page, not a modal). No testing libs in v1.

---

## What this app DOESN'T do

- **Edit anything.** Read-only by design.
- **Photo display.** That's E.7.4 — adds an R2-backed image surface.
- **Comment back to the PM.** Not in v1 scope.
- **Multi-project landing for one client.** Each client URL covers exactly one project; clients with multiple projects auth into each separately.
