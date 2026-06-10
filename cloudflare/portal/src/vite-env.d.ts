/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Override the API base path. Defaults to `/api/portal` so dev (Vite proxy)
   * and prod (Pages routes) hit the same path. Set to an absolute URL like
   * `https://conduit-portal-api.<subdomain>.workers.dev/api/portal` if you
   * want to bypass the proxy / Pages route.
   */
  readonly VITE_PORTAL_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
