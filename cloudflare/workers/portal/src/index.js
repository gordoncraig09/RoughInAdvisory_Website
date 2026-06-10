/**
 * Conduit client portal API Worker — Build E.7.3.a (D-081, D-082).
 *
 * Read-only API in front of the D1 `conduit-published` database. Serves
 * exactly the public, deliberately-published subset of a single project at
 * a time. Enforces per-project PIN auth (bcrypt-hashed PIN stored on the
 * `projects` row) via an HMAC-signed session cookie.
 *
 *   GET  /api/portal/:slug                    project + phases (gates 401 if PIN required)
 *   POST /api/portal/:slug/auth   { pin }     bcrypt.compare; sets cookie on success
 *   GET  /api/portal/:slug/activity           is_published activity_log entries
 *   GET  /api/portal/:slug/tasks              client-visible tasks
 *   GET  /api/portal/:slug/permits            client-visible permits
 *   GET  /api/portal/health                   `{ ok: true }` — for uptime checks
 *
 * Privacy contract: the D1 database itself is NEVER exposed publicly. Only
 * this Worker has a binding to it. Every read is scoped to a single project
 * by slug. The Worker NEVER returns `client_pin_hash` to the client — it's
 * read internally for bcrypt.compare only.
 *
 * Auth model:
 *   - If `client_pin_hash` is NULL → unauthenticated reads succeed.
 *   - Else → reads require either a valid `Cookie: portal_session=<token>`
 *           or a successful POST to /auth that sets the cookie.
 *
 * Cookie format:  base64url(JSON { slug, exp }) . base64url(HMAC-SHA256)
 *   - HMAC keyed by env.PORTAL_COOKIE_SECRET
 *   - exp = unix-seconds, 24h ahead by default (env.COOKIE_TTL_HOURS)
 *   - Bound to a single slug so a leaked cookie can't be replayed across projects
 *
 * No JWT library — Web Crypto's HMAC-SHA256 is enough and keeps the bundle small.
 * bcryptjs is the only npm dependency (pure JS — Workers don't run native modules).
 */

import bcrypt from 'bcryptjs';

const COOKIE_NAME = 'portal_session';

// ============================================================
// Entry point
// ============================================================
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Strip the optional /api prefix so the Worker can be mounted with or
    // without a Pages route prefix. Both `/api/portal/...` and `/portal/...`
    // hit the same handlers.
    let pathname = url.pathname;
    if (pathname.startsWith('/api/portal')) pathname = pathname.slice(4);

    // CORS preflight — allowed origins listed in wrangler.toml `[vars]`.
    if (request.method === 'OPTIONS') {
      return cors(request, env, new Response(null, { status: 204 }));
    }

    let response;
    try {
      response = await route(pathname, request, env, ctx);
    } catch (err) {
      const status = err && Number.isInteger(err.status) ? err.status : 500;
      const message = err && err.message ? err.message : 'internal error';
      if (status >= 500) console.error(`[portal] ${pathname}`, err);
      response = json({ error: { message } }, status);
    }
    return cors(request, env, response);
  },
};

// ============================================================
// Router
// ============================================================
async function route(pathname, request, env, ctx) {
  if (pathname === '/portal/health') {
    return json({ ok: true, service: 'conduit-portal-api', version: '0.1.0' });
  }

  // /portal/:slug + /portal/:slug/{auth,activity,tasks,permits,uploads,upload,photos,albums,client-albums,client-photos}
  // D-124 — added `photos` (list) and `photos/:id/raw` (stream bytes).
  // D-130 — added `client-albums` + `client-photos` for client-side
  // photo album management on the portal.
  const photoBytesMatch = pathname.match(
    /^\/portal\/([^/]+)\/photos\/([^/]+)\/raw$/,
  );
  if (photoBytesMatch) {
    if (request.method !== 'GET') {
      return json({ error: { message: 'GET required' } }, 405);
    }
    return await handlePhotoBytes(
      photoBytesMatch[1],
      photoBytesMatch[2],
      request,
      env,
    );
  }

  // D-130 — client-album member routes /client-albums/:id (PATCH + DELETE).
  const clientAlbumMemberMatch = pathname.match(
    /^\/portal\/([^/]+)\/client-albums\/([^/]+)$/,
  );
  if (clientAlbumMemberMatch) {
    return await handleClientAlbumMember(
      clientAlbumMemberMatch[1],
      clientAlbumMemberMatch[2],
      request,
      env,
    );
  }

  // D-130 — client photo member: raw bytes (GET) + DELETE.
  const clientPhotoRawMatch = pathname.match(
    /^\/portal\/([^/]+)\/client-photos\/([^/]+)\/raw$/,
  );
  if (clientPhotoRawMatch) {
    if (request.method !== 'GET') {
      return json({ error: { message: 'GET required' } }, 405);
    }
    return await handleClientPhotoBytes(
      clientPhotoRawMatch[1],
      clientPhotoRawMatch[2],
      request,
      env,
    );
  }
  const clientPhotoMemberMatch = pathname.match(
    /^\/portal\/([^/]+)\/client-photos\/([^/]+)$/,
  );
  if (clientPhotoMemberMatch) {
    if (request.method !== 'DELETE') {
      return json({ error: { message: 'DELETE required' } }, 405);
    }
    return await handleClientPhotoDelete(
      clientPhotoMemberMatch[1],
      clientPhotoMemberMatch[2],
      request,
      env,
    );
  }

  const m = pathname.match(
    /^\/portal\/([^/]+)(?:\/(auth|activity|tasks|permits|uploads|upload|photos|albums|client-albums|client-photos))?$/,
  );
  if (!m) {
    return json({ error: { message: `no route: ${pathname}` } }, 404);
  }
  const slug = m[1];
  const sub  = m[2] || null;

  // Lookup the project once. Used by every handler below.
  // D-134 — pm_internal_counts_json carries notes/documents/plans/pay-apps
  // counts so the portal counts strip can render full "behind-scenes work
  // volume" (these tables don't push rows; only their counts cross).
  const project = await env.DB
    .prepare(
      `SELECT id, slug, name, project_type, client_name, city_state,
              overall_status, status_banner_visible,
              target_completion_date, target_completion_visible,
              construction_value, construction_value_visible,
              color_tag, client_pin_hash, last_published_at,
              pm_internal_counts_json
         FROM projects
        WHERE slug = ? LIMIT 1`
    )
    .bind(slug)
    .first();

  if (!project) {
    return json({ error: { message: 'project not found' } }, 404);
  }

  // Auth POST is the only endpoint that ACCEPTS the bare PIN; everything
  // else relies on the session cookie OR no-PIN-configured fallthrough.
  if (sub === 'auth') {
    if (request.method !== 'POST') {
      return json({ error: { message: 'POST required' } }, 405);
    }
    return await handleAuth(project, request, env);
  }

  // Photo upload (E.7.4) — POST only, gated by the same session cookie.
  if (sub === 'upload') {
    if (request.method !== 'POST') {
      return json({ error: { message: 'POST required' } }, 405);
    }
    const gate = await checkAuth(project, request, env);
    if (!gate.ok) return gate.response;
    return await handleUpload(project, request, env);
  }

  // D-130 — client-albums accepts BOTH GET (list) and POST (create), so
  // it has to bypass the blanket GET-required guard below. Auth-gated
  // here directly. Member operations (PATCH/DELETE on
  // /client-albums/:id) are handled by handleClientAlbumMember above
  // the route table, so they never reach this branch.
  if (sub === 'client-albums') {
    const gate = await checkAuth(project, request, env);
    if (!gate.ok) return gate.response;
    return await handleClientAlbumsCollection(project, request, env);
  }

  if (request.method !== 'GET') {
    return json({ error: { message: 'GET required' } }, 405);
  }

  // Gate every read endpoint
  const gate = await checkAuth(project, request, env);
  if (!gate.ok) return gate.response;

  // Strip client_pin_hash before returning the project — UI never needs it.
  const safeProject = stripPinHash(project);

  if (sub === null) {
    // Project + phases.
    // D-122 — synthesize `is_visible_to_client = 1` on every phase. The
    // cloudPublisher filter at the source already enforces this (only
    // visible phases are pushed to D1), but the unified ProjectPage
    // portal-mode render still applies the filter client-side as a
    // defense-in-depth guard. Returning the constant 1 here is the
    // cheapest way to keep that guard a no-op on D1-sourced data.
    const phases = await env.DB
      .prepare(
        `SELECT id, phase_number, phase_name, phase_category, status,
                percent_complete, target_start_date, target_end_date,
                actual_start_date, actual_end_date, published_notes
           FROM phases
          WHERE project_id = ?
          ORDER BY phase_number ASC`
      )
      .bind(project.id)
      .all();
    const phaseRows = (phases.results || []).map((p) => ({
      ...p,
      is_visible_to_client: 1,
    }));
    return json({ project: safeProject, phases: phaseRows });
  }

  if (sub === 'activity') {
    // D-122 — added entry_title / is_urgent / task_id / is_published to
    // the SELECT. ProjectPage reads all four when rendering Recent
    // Updates + linked-task cards. is_published is always 1 here (the
    // pushed subset filters drafts out at the source), but we return the
    // stored value rather than a synthesized constant so a future
    // schema change that lets drafts through can surface immediately
    // instead of silently being masked.
    const rows = await env.DB
      .prepare(
        `SELECT id, phase_id, task_id, permit_id, log_type, section_key,
                event_timestamp, manual_sort_order, published_summary,
                entry_title, is_urgent, is_published, contact_name_text
           FROM activity_log
          WHERE project_id = ?
          ORDER BY manual_sort_order ASC, event_timestamp DESC`
      )
      .bind(project.id)
      .all();
    return json({ activity: rows.results || [] });
  }

  if (sub === 'tasks') {
    // D-131 — publisher's per-task is_client_visible filter is gone; all
    // tasks under a visible phase push. The synthesized constant below is
    // now defensive only — the active portal bundle no longer filters on
    // it, but any browser still serving a cached pre-D-131 bundle would
    // drop tasks without it. Safe to remove once cache cycles flush.
    const rows = await env.DB
      .prepare(
        `SELECT id, phase_id, task_number, task_text, task_description,
                task_group, is_complete, is_critical, due_date,
                completed_date, published_note
           FROM tasks
          WHERE project_id = ?
          ORDER BY phase_id, task_number ASC`
      )
      .bind(project.id)
      .all();
    const taskRows = (rows.results || []).map((t) => ({
      ...t,
      is_client_visible: 1,
    }));
    return json({ tasks: taskRows });
  }

  if (sub === 'permits') {
    const rows = await env.DB
      .prepare(
        `SELECT id, phase_id, permit_type, jurisdiction, permit_number,
                status, application_date, issued_date, expiration_date,
                published_summary
           FROM permits
          WHERE project_id = ?
          ORDER BY application_date DESC`
      )
      .bind(project.id)
      .all();
    return json({ permits: rows.results || [] });
  }

  if (sub === 'photos') {
    // D-128 — PM-promoted photos in albums. cloudPublisher writes one
    // row per photo into portal_photos at publish time (now scoped to
    // photos in visible albums) + uploads bytes to R2 under r2_key.
    // This endpoint returns metadata only; the bytes ride the
    // /photos/:id/raw streaming endpoint. Ordered: album_id, then
    // uploaded_at DESC within album, then id for tie-break.
    const rows = await env.DB
      .prepare(
        `SELECT id, phase_id, album_id, portal_title, uploaded_at,
                content_type, size_bytes, document_name
           FROM portal_photos
          WHERE project_id = ?
          ORDER BY album_id, uploaded_at DESC, id ASC`
      )
      .bind(project.id)
      .all();
    return json({ photos: rows.results || [] });
  }

  if (sub === 'albums') {
    // D-128 — PM-authored albums for this project. cloudPublisher
    // writes one row per visible album. Order: sort_order ASC then
    // created_at DESC (newest album at top). Photos for each album
    // ride the /photos endpoint; client joins on album_id.
    // D-129 — event_date added; PM-settable date for the album.
    const rows = await env.DB
      .prepare(
        `SELECT id, name, description, phase_id, sub_category, event_date,
                sort_order, created_at, updated_at
           FROM portal_albums
          WHERE project_id = ?
          ORDER BY sort_order ASC, created_at DESC`
      )
      .bind(project.id)
      .all();
    return json({ albums: rows.results || [] });
  }

  // D-130.1 — client-albums collection handler was moved above the
  // GET-required guard. The inline block here is gone.

  if (sub === 'client-photos') {
    // D-130 — list client-uploaded photos for the gallery. Metadata
    // only; raw bytes ride /client-photos/:id/raw.
    if (request.method !== 'GET') {
      return json({ error: { message: 'GET required' } }, 405);
    }
    const rows = await env.DB
      .prepare(
        `SELECT id, album_id, uploaded_at, uploader_label, content_type, size_bytes
           FROM client_uploaded_photos
          WHERE project_id = ?
          ORDER BY album_id, uploaded_at DESC, id ASC`,
      )
      .bind(project.id)
      .all();
    return json({ photos: rows.results || [] });
  }

  if (sub === 'uploads') {
    // Lists this client's own recent uploads so the portal can render a
    // "you uploaded these" panel after a successful upload. Last 50.
    const rows = await env.DB
      .prepare(
        `SELECT id, phase_id, uploaded_at, uploader_label, content_type, size_bytes
           FROM client_uploaded_photos
          WHERE project_id = ?
          ORDER BY uploaded_at DESC
          LIMIT 50`
      )
      .bind(project.id)
      .all();
    return json({ uploads: rows.results || [] });
  }

  return json({ error: { message: `unknown sub-route: ${sub}` } }, 404);
}

// ============================================================
// Photo bytes — stream R2 object after PIN gating (D-124)
// ============================================================
//
// GET /portal/:slug/photos/:photoId/raw streams the underlying R2
// object bytes for one PM-promoted photo. Auth flow mirrors every
// other GET on this Worker:
//   1. Look up the project by slug; 404 if missing.
//   2. checkAuth — 401 with require_pin when PIN configured + no
//      valid session cookie.
//   3. Look up the photo's r2_key in portal_photos, scoped to the
//      project so a leaked photo id can't be replayed across projects.
//   4. Fetch from env.PHOTOS (R2 binding) + stream the body.
//
// Cache-Control: 1 hour. The bytes are publish-time-stable; if the
// PM re-publishes after editing the photo, the R2 key changes
// (cloudPublisher writes a fresh key on every push), so cache
// invalidation is implicit. A new publish = new id-suffixed key =
// new request URL.
async function handlePhotoBytes(slug, photoId, request, env) {
  if (!env.PHOTOS) {
    return json(
      { error: { message: 'R2 binding `PHOTOS` not configured on this Worker' } },
      500,
    );
  }

  const project = await env.DB
    .prepare('SELECT id, slug, client_pin_hash FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first();
  if (!project) {
    return json({ error: { message: 'project not found' } }, 404);
  }

  const gate = await checkAuth(project, request, env);
  if (!gate.ok) return gate.response;

  const photo = await env.DB
    .prepare(
      `SELECT id, r2_key, content_type
         FROM portal_photos
        WHERE id = ? AND project_id = ? LIMIT 1`
    )
    .bind(photoId, project.id)
    .first();
  if (!photo) {
    return json({ error: { message: 'photo not found' } }, 404);
  }

  const obj = await env.PHOTOS.get(photo.r2_key);
  if (!obj) {
    // R2 row missing — the D1 metadata is stale (either the bytes
    // failed to upload, or someone manually deleted the R2 object).
    // 410 Gone is more honest than 404; the photo IS known, the
    // bytes just aren't there.
    return json({ error: { message: 'photo bytes missing in R2' } }, 410);
  }

  // Stream the body. Set content-type from the photo's recorded
  // mime (cloudPublisher writes it at publish time) rather than R2's
  // since R2 may return application/octet-stream if the upload
  // didn't include httpMetadata.
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': photo.content_type || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}

// ============================================================
// Auth — PIN check + cookie issue
// ============================================================
async function handleAuth(project, request, env) {
  // Project that has no PIN doesn't need /auth. Surface a clear hint so the
  // portal UI knows it can simply load the data.
  if (!project.client_pin_hash) {
    return json({ ok: true, no_pin_required: true });
  }

  let body;
  try { body = await request.json(); }
  catch { return json({ error: { message: 'invalid JSON body' } }, 400); }

  const pin = body && typeof body.pin === 'string' ? body.pin : '';
  if (!pin) return json({ error: { message: 'pin is required' } }, 400);

  let ok = false;
  try {
    ok = await bcrypt.compare(pin, project.client_pin_hash);
  } catch (err) {
    // bcrypt.compare can throw on malformed hashes — treat as auth fail
    console.error('[portal] bcrypt.compare threw', err);
    ok = false;
  }
  if (!ok) return json({ error: { message: 'incorrect pin' } }, 401);

  const token = await issueSessionToken(project.slug, env);
  return json(
    { ok: true },
    200,
    { 'Set-Cookie': formatSetCookie(token, env) }
  );
}

// ============================================================
// Upload — receive a multipart photo, write to R2, record in D1
// ============================================================

const UPLOAD_IMAGE_EXTS = new Set([
  '.jpg', '.jpeg', '.png', '.heic', '.heif',
  '.webp', '.gif', '.bmp', '.tif', '.tiff',
]);
const UPLOAD_MIME_BY_EXT = {
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png':  'image/png',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.webp': 'image/webp',
  '.gif':  'image/gif',
  '.bmp':  'image/bmp',
  '.tif':  'image/tiff',
  '.tiff': 'image/tiff',
};
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB matches Conduit's PM-side limit

async function handleUpload(project, request, env) {
  if (!env.PHOTOS) {
    return json(
      { error: { message: 'R2 binding `PHOTOS` not configured on this Worker' } },
      500,
    );
  }

  // Parse multipart form data
  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: { message: 'expected multipart/form-data body' } }, 400);
  }

  const file = form.get('photo');
  if (!file || typeof file === 'string' || !('arrayBuffer' in file)) {
    return json({ error: { message: 'missing field `photo` (file)' } }, 400);
  }

  const phaseIdRaw = form.get('phase_id');
  const phaseId =
    typeof phaseIdRaw === 'string' && phaseIdRaw.trim() && phaseIdRaw !== 'null'
      ? phaseIdRaw.trim()
      : null;

  // D-130 — optional album_id form field. When set, bytes land in
  // R2 under `client_uploads/<project_id>/<album_id>/<photo_id>.<ext>`
  // and the documents row carries the album_id binding.
  const albumIdRaw = form.get('album_id');
  const albumId =
    typeof albumIdRaw === 'string' && albumIdRaw.trim() && albumIdRaw !== 'null'
      ? albumIdRaw.trim()
      : null;

  const captionRaw = form.get('caption');
  const caption =
    typeof captionRaw === 'string' && captionRaw.trim()
      ? captionRaw.trim().slice(0, 500)
      : null;

  // Validate phase belongs to this project (if provided)
  if (phaseId) {
    const phase = await env.DB
      .prepare('SELECT id FROM phases WHERE id = ? AND project_id = ? LIMIT 1')
      .bind(phaseId, project.id)
      .first();
    if (!phase) {
      return json(
        { error: { message: 'phase_id does not belong to this project' } },
        400,
      );
    }
  }

  // D-130 — validate album_id belongs to this project (if provided)
  if (albumId) {
    const album = await env.DB
      .prepare('SELECT id FROM client_uploaded_albums WHERE id = ? AND project_id = ? LIMIT 1')
      .bind(albumId, project.id)
      .first();
    if (!album) {
      return json(
        { error: { message: 'album_id does not belong to this project' } },
        400,
      );
    }
  }

  const fileName = (file.name || 'upload').toLowerCase();
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx) : '';
  if (!UPLOAD_IMAGE_EXTS.has(ext)) {
    return json(
      { error: { message: `unsupported extension: ${ext || '(none)'}` } },
      415,
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return json(
      { error: { message: `file too large (max ${MAX_UPLOAD_BYTES} bytes)` } },
      413,
    );
  }

  const photoId = crypto.randomUUID();
  // D-130 — when an album is supplied, scope the R2 key under
  // `client_uploads/<project_id>/<album_id>/<photo_id>.<ext>`. Legacy
  // album-less uploads keep `<project_id>/<photo_id>.<ext>` so existing
  // R2 objects + cloudStoragePuller paths don't break.
  const r2Key = albumId
    ? `client_uploads/${project.id}/${albumId}/${photoId}${ext}`
    : `${project.id}/${photoId}${ext}`;
  const contentType = UPLOAD_MIME_BY_EXT[ext] || 'application/octet-stream';

  const bytes = await file.arrayBuffer();
  await env.PHOTOS.put(r2Key, bytes, {
    httpMetadata: {
      contentType,
      contentDisposition: `inline; filename="${fileName.replace(/"/g, '')}"`,
    },
    customMetadata: {
      project_id: project.id,
      project_slug: project.slug,
      phase_id: phaseId || '',
      uploaded_at: new Date().toISOString(),
    },
  });

  const uploadedAt = new Date().toISOString();
  await env.DB
    .prepare(
      `INSERT INTO client_uploaded_photos
         (id, project_id, phase_id, album_id, uploaded_at, uploader_label,
          r2_key, content_type, size_bytes, pulled_to_local)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
    .bind(photoId, project.id, phaseId, albumId, uploadedAt, caption,
          r2Key, contentType, file.size)
    .run();

  return json({
    ok: true,
    photo: {
      id: photoId,
      project_id: project.id,
      phase_id: phaseId,
      album_id: albumId,
      uploaded_at: uploadedAt,
      uploader_label: caption,
      r2_key: r2Key,
      content_type: contentType,
      size_bytes: file.size,
    },
  }, 201);
}

// ============================================================
// D-130 — Client album + client photo handlers
// ============================================================

/** GET (list) + POST (create) for /portal/:slug/client-albums.
 *  Auth gating happens upstream in the route table. */
async function handleClientAlbumsCollection(project, request, env) {
  if (request.method === 'GET') {
    const rows = await env.DB
      .prepare(
        `SELECT a.id, a.name, a.event_date, a.created_at,
                COALESCE(c.photo_count, 0) AS photo_count
           FROM client_uploaded_albums a
           LEFT JOIN (
             SELECT album_id, COUNT(*) AS photo_count
               FROM client_uploaded_photos
              WHERE album_id IS NOT NULL
              GROUP BY album_id
           ) c ON c.album_id = a.id
          WHERE a.project_id = ?
          ORDER BY a.created_at DESC`,
      )
      .bind(project.id)
      .all();
    return json({ albums: rows.results || [] });
  }
  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch { return json({ error: { message: 'invalid JSON body' } }, 400); }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return json({ error: { message: 'name is required' } }, 400);
    }
    const eventDate = normalizeYmd(body.event_date);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB
      .prepare(
        `INSERT INTO client_uploaded_albums (id, project_id, name, event_date, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(id, project.id, name, eventDate, now)
      .run();
    return json({
      album: {
        id,
        name,
        event_date: eventDate,
        created_at: now,
        photo_count: 0,
      },
    }, 201);
  }
  return json({ error: { message: 'GET or POST required' } }, 405);
}

function normalizeYmd(v) {
  if (v == null) return null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** PATCH / DELETE /portal/:slug/client-albums/:album_id */
async function handleClientAlbumMember(slug, albumId, request, env) {
  const project = await env.DB
    .prepare('SELECT id, client_pin_hash FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first();
  if (!project) {
    return json({ error: { message: 'project not found' } }, 404);
  }
  const gate = await checkAuth(project, request, env);
  if (!gate.ok) return gate.response;

  const album = await env.DB
    .prepare(
      'SELECT id FROM client_uploaded_albums WHERE id = ? AND project_id = ? LIMIT 1',
    )
    .bind(albumId, project.id)
    .first();
  if (!album) {
    return json({ error: { message: 'album not found' } }, 404);
  }

  if (request.method === 'PATCH') {
    let body;
    try { body = await request.json(); }
    catch { return json({ error: { message: 'invalid JSON body' } }, 400); }
    const sets = [];
    const params = [];
    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      const v = typeof body.name === 'string' ? body.name.trim() : '';
      if (!v) return json({ error: { message: 'name cannot be empty' } }, 400);
      sets.push('name = ?'); params.push(v);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'event_date')) {
      sets.push('event_date = ?'); params.push(normalizeYmd(body.event_date));
    }
    if (sets.length === 0) {
      return json({ ok: true, changed: false });
    }
    params.push(albumId);
    await env.DB
      .prepare(`UPDATE client_uploaded_albums SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();
    return json({ ok: true, changed: true });
  }

  if (request.method === 'DELETE') {
    // Cascade: collect r2 keys, then DELETE photos rows, then album row,
    // then best-effort R2 object deletes.
    const photos = await env.DB
      .prepare(
        'SELECT id, r2_key FROM client_uploaded_photos WHERE album_id = ? AND project_id = ?',
      )
      .bind(albumId, project.id)
      .all();
    const keys = (photos.results || []).map((p) => p.r2_key).filter(Boolean);
    await env.DB
      .prepare('DELETE FROM client_uploaded_photos WHERE album_id = ?')
      .bind(albumId)
      .run();
    await env.DB
      .prepare('DELETE FROM client_uploaded_albums WHERE id = ?')
      .bind(albumId)
      .run();
    if (env.PHOTOS) {
      for (const k of keys) {
        try { await env.PHOTOS.delete(k); } catch (_err) { /* swallow */ }
      }
    }
    return json({ ok: true, deleted_photos: keys.length });
  }

  return json({ error: { message: 'PATCH or DELETE required' } }, 405);
}

/** GET /portal/:slug/client-photos/:photo_id/raw */
async function handleClientPhotoBytes(slug, photoId, request, env) {
  if (!env.PHOTOS) {
    return json(
      { error: { message: 'R2 binding `PHOTOS` not configured on this Worker' } },
      500,
    );
  }
  const project = await env.DB
    .prepare('SELECT id, slug, client_pin_hash FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first();
  if (!project) {
    return json({ error: { message: 'project not found' } }, 404);
  }
  const gate = await checkAuth(project, request, env);
  if (!gate.ok) return gate.response;

  const photo = await env.DB
    .prepare(
      `SELECT id, r2_key, content_type
         FROM client_uploaded_photos
        WHERE id = ? AND project_id = ? LIMIT 1`,
    )
    .bind(photoId, project.id)
    .first();
  if (!photo) {
    return json({ error: { message: 'photo not found' } }, 404);
  }
  const obj = await env.PHOTOS.get(photo.r2_key);
  if (!obj) {
    return json({ error: { message: 'photo bytes missing in R2' } }, 410);
  }
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': photo.content_type || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}

/** DELETE /portal/:slug/client-photos/:photo_id */
async function handleClientPhotoDelete(slug, photoId, request, env) {
  const project = await env.DB
    .prepare('SELECT id, client_pin_hash FROM projects WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first();
  if (!project) {
    return json({ error: { message: 'project not found' } }, 404);
  }
  const gate = await checkAuth(project, request, env);
  if (!gate.ok) return gate.response;

  const photo = await env.DB
    .prepare(
      'SELECT id, r2_key FROM client_uploaded_photos WHERE id = ? AND project_id = ? LIMIT 1',
    )
    .bind(photoId, project.id)
    .first();
  if (!photo) {
    return json({ error: { message: 'photo not found' } }, 404);
  }
  await env.DB
    .prepare('DELETE FROM client_uploaded_photos WHERE id = ?')
    .bind(photoId)
    .run();
  if (env.PHOTOS && photo.r2_key) {
    try { await env.PHOTOS.delete(photo.r2_key); } catch (_err) { /* swallow */ }
  }
  return json({ ok: true });
}

async function checkAuth(project, request, env) {
  // No PIN configured → public
  if (!project.client_pin_hash) return { ok: true };

  const cookie = readCookie(request, COOKIE_NAME);
  if (!cookie) {
    return {
      ok: false,
      response: json({ error: { message: 'pin required', require_pin: true } }, 401),
    };
  }

  const valid = await verifySessionToken(cookie, project.slug, env);
  if (!valid) {
    return {
      ok: false,
      response: json({ error: { message: 'session expired or invalid', require_pin: true } }, 401),
    };
  }

  return { ok: true };
}

// ============================================================
// Cookie helpers — HMAC-SHA256 session token
// ============================================================
async function issueSessionToken(slug, env) {
  if (!env.PORTAL_COOKIE_SECRET) {
    const e = new Error('PORTAL_COOKIE_SECRET not configured (use `wrangler secret put`)');
    e.status = 500; throw e;
  }
  const ttlHours = parseInt(env.COOKIE_TTL_HOURS, 10) || 24;
  const exp = Math.floor(Date.now() / 1000) + ttlHours * 3600;
  const payload = JSON.stringify({ slug, exp });
  const payloadB64 = base64UrlEncode(payload);
  const sig = await hmacSha256(payloadB64, env.PORTAL_COOKIE_SECRET);
  return `${payloadB64}.${sig}`;
}

async function verifySessionToken(token, expectedSlug, env) {
  if (!env.PORTAL_COOKIE_SECRET) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  const expected = await hmacSha256(payloadB64, env.PORTAL_COOKIE_SECRET);
  if (!constantTimeEqual(sig, expected)) return false;

  let payload;
  try { payload = JSON.parse(base64UrlDecode(payloadB64)); }
  catch { return false; }
  if (!payload || typeof payload !== 'object') return false;
  if (payload.slug !== expectedSlug) return false;        // bind to this project only
  if (typeof payload.exp !== 'number') return false;
  if (payload.exp < Math.floor(Date.now() / 1000)) return false;  // expired
  return true;
}

function formatSetCookie(token, env) {
  const ttlHours = parseInt(env.COOKIE_TTL_HOURS, 10) || 24;
  const parts = [
    `${COOKIE_NAME}=${token}`,
    `Max-Age=${ttlHours * 3600}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Secure',
  ];
  // In production we want the cookie scoped to the public hostname so
  // subdomain leakage is impossible. In `wrangler dev` (localhost) Domain=
  // would prevent the cookie from being set at all, so omit it then.
  if (env.COOKIE_DOMAIN && !env.COOKIE_DOMAIN.includes('localhost')) {
    parts.push(`Domain=${env.COOKIE_DOMAIN}`);
  }
  return parts.join('; ');
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(/;\s*/)) {
    const [k, ...rest] = part.split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

// ============================================================
// Crypto helpers (Web Crypto — built into Workers, no extra dep)
// ============================================================
async function hmacSha256(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return base64UrlEncode(new Uint8Array(sig));
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64UrlEncode(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else {
    bytes = new TextEncoder().encode(String(input));
  }
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return atob(s);
}

// ============================================================
// Response helpers
// ============================================================
function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function cors(request, env, response) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  // Echo only origins we explicitly allow; everything else gets no
  // Access-Control-Allow-Origin header (browser blocks it).
  if (origin && allowed.includes(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

function stripPinHash(project) {
  const { client_pin_hash, ...rest } = project;
  return {
    ...rest,
    client_pin_configured: typeof client_pin_hash === 'string' && client_pin_hash.length > 0,
  };
}
