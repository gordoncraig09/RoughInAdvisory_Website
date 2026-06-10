# Rough-In Advisory — Client Portal Website

The public website for [Rough-In Advisory LLC](https://roughinadvisory.com), deployed on
Cloudflare. A read-only client portal served at `https://projects.roughinadvisory.com/<slug>`,
backed by a Cloudflare Worker reading from a D1 database (published-subset only).

> The internal "Conduit" PM application that *publishes* into this site (local Node/Express +
> SQLite + React app) is maintained separately and is not part of this repo.

## Layout

```
cloudflare/
├── portal/            Vite + React + Tailwind frontend → Cloudflare Pages (conduit-portal)
│   ├── src/pages/     Landing, Portal (the project page), NotFound
│   ├── src/components/ PortalHeader, PhaseStrip, ActivityStream, TaskList, PinGate, ...
│   └── dist/          production build (deployed artifact)
├── workers/portal/    Cloudflare Worker API (conduit-portal-api) — wrangler.toml, D1 + R2 bindings
└── d1/                D1 SQL migrations (published-subset schema, photos, albums)
```

## Deploy

**Worker API** (`projects.roughinadvisory.com/api/portal/*`):
```sh
cd cloudflare/workers/portal
npm install
wrangler login                              # one-time
wrangler secret put PORTAL_COOKIE_SECRET    # one-time, paste a long random string
wrangler deploy
```

**Portal frontend** (Cloudflare Pages, project `conduit-portal`):
```sh
cd cloudflare/portal
npm install
npm run build
npx wrangler pages deploy ./dist --project-name=conduit-portal
```
Custom domain `projects.roughinadvisory.com` is wired in the Cloudflare dashboard
(Pages → conduit-portal → Custom domains). See `cloudflare/portal/README.md` for full
deploy + API-route details and `cloudflare/workers/portal/README.md` for the Worker.

## Local dev

```sh
cd cloudflare/portal && npm install && npm run dev      # Vite at http://localhost:5174
# Worker, in another terminal:
cd cloudflare/workers/portal && wrangler dev            # http://localhost:8787
```

## License

Proprietary — Rough-In Advisory LLC.
