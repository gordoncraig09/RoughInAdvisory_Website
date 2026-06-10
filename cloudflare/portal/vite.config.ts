import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Conduit client portal — Vite config.
 *
 * Dev (`npm run dev`): Vite serves the portal on :5174 and proxies /api/* to
 * the deployed Cloudflare Worker. The Worker enforces auth + reads D1; the
 * portal is just the rendering layer. Default proxy target is the production
 * Worker URL — override locally with VITE_PORTAL_API_BASE in .env.local if
 * you want to point at a `wrangler dev` instance instead.
 *
 * Prod (`npm run build`): outputs ./dist/. The Cloudflare Pages deployment
 * (E.7.3.c) serves dist/ statically and routes /api/* to the Worker so the
 * portal hits a same-origin URL — no CORS at runtime.
 *
 * Why :5174 and not :5173: the main Conduit client (cloudflare/portal/'s
 * older sibling at client/) already binds :5173. Running both side-by-side
 * is the natural dev workflow.
 */
export default defineConfig(({ mode }) => {
  // envDir defaults to the config-file directory; passing '.' explicitly
  // avoids pulling in @types/node just for `process.cwd()`.
  const env = loadEnv(mode, '.', '');
  const apiTarget =
    env.VITE_PORTAL_API_PROXY_TARGET ||
    'https://conduit-portal-api.gordoncraig09.workers.dev';

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      // D-122 — HARD #2. The portal renders the SAME ProjectPage component
      // the PM uses on the Overview, in `viewMode="portal"`. The component
      // tree lives under ../../client/src/ (the main Conduit client app);
      // this alias lets the portal import it without copying.
      //
      // Why `@conduit-client/*` and not relative paths: the imported tree
      // ProjectPage pulls in (Sortable, ClientUpdatesHeadlines, ConfirmationDialog,
      // ClientUpdateComposeModal, PhaseDateEditModal, SearchPanel, TaskAlertsWidget,
      // UrgentBadge, ProjectColorBar, projectWeeks, colors, api types) uses
      // relative `../lib/` and `../components/` imports internally. With a
      // path alias rooted at ../../client/src/, those relative imports
      // resolve correctly inside the aliased tree — no rewrite needed.
      //
      // The portal-mode renders gate every modal mount + drag primitive
      // behind `!isPortal`, so the bundled Radix + dnd-kit code is dead at
      // runtime in the portal. Vite can't tree-shake conditional renders,
      // so the cost is bundle bytes, not user-facing behavior. Worth it to
      // avoid maintaining two parallel component trees.
      // Absolute path resolved from this config file's directory so the
      // alias works regardless of the cwd Vite was launched from.
      alias: {
        '@conduit-client': path.resolve(__dirname, '../../client/src'),
      },
      // D-122 follow-up — Force a single instance of React, react-router,
      // and TanStack Query across the import graph. Without dedupe, files
      // under @conduit-client/* resolve their `react-router` import to
      // ../../client/node_modules/react-router (Node's standard ancestor-
      // walk), while the portal's RouterProvider in main.tsx resolves it
      // to ./node_modules/react-router. Two physical copies = two React
      // contexts; `useLocation()` inside ProjectPage finds no Router and
      // throws "useLocation may be used only in the context of a <Router>".
      // The dedupe list pins the context-bearing packages to the portal's
      // copy, where the RouterProvider + QueryClientProvider mount. Radix
      // Dialog + dnd-kit don't need dedupe because portal-mode renders
      // never mount them (gated by !isPortal in ProjectPage).
      dedupe: [
        'react',
        'react-dom',
        'react-router',
        '@tanstack/react-query',
      ],
    },
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          // Cloudflare Workers don't accept arbitrary X-Forwarded headers
          // and require Host to be the *.workers.dev hostname. changeOrigin
          // handles this automatically.
          secure: true,
        },
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      target: 'es2022',
    },
  };
});
