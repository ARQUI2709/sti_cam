# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

**Package manager: pnpm, never npm** (owner's preference). It applies to every command you run, document or tell the user to run, in `sti-cam/` and `mcp/`.

All commands run from `sti-cam/`:

```bash
pnpm dev          # Dev server at http://localhost:5173/sti_cam/ (mobile accessible on same LAN)
pnpm build        # Production build → dist/
pnpm preview      # Preview production build locally
pnpm deploy       # Build + publish to GitHub Pages (gh-pages)
```

No test suite — this is a PWA, not a library.

**Environment setup:** Copy `.env.example` to `.env` and set `VITE_GOOGLE_CLIENT_ID`. The Client ID is intentionally public (frontend OAuth 2.0). Without it, the app runs in demo mode (login simulated, uploads faked).

## Architecture

**STI-Cam** is a React 18 + Vite PWA for construction-site photo documentation. Photos are captured and uploaded directly to Google Drive, with a Google Sheets row appended per photo. The architecture is layered:

```
Screens (AuthScreen, HomeScreen, CameraScreen)
  → Hooks (useAuth, useCamera, useUploadQueue)
    → Domain (Photo entity, UploadManager)
      → Infrastructure (GoogleAuth, GoogleDrive, GoogleSheets, CameraService, OfflineQueue, Logger)
```

### Key data flows

**Capture → Upload:**
1. `CameraService` (getUserMedia wrapper) captures a full-resolution frame via ImageCapture API
2. `createPhoto()` in `domain/Photo.js` builds the entity — filename format: `STI_{prefix}_{ISO}_{seq}.jpg`
3. `useUploadQueue` immediately persists the photo to IndexedDB (ArrayBuffer, not Blob — iOS PWA compatibility), then enqueues to `UploadManager`
4. `UploadManager` runs max 2 concurrent uploads (`MAX_CONCURRENT=2`), retrying transient failures at 3s / 10s / 30s (`RETRY_DELAYS`). On success it calls `sheetsService.appendPhotoRow()` to log the photo in the project's Google Sheet

**Drive links:**
- `driveLink(fileId, webViewLink)` in `domain/DriveLink.js` is the only place links are built. Queue items derive theirs from the `driveFileId` emitted with `done` (no extra API call); demo mode has none, so no link is shown
- Links can be opened/copied (`LinkActions`, `useCopyText`) from `UploadQueueSheet` (opened from `UploadStatusBar` on HomeScreen or the upload status button on CameraScreen), the photo viewer and multi-select
- HomeScreen refreshes the gallery ~1.5s after the last upload of the selected project finishes, deferred while the viewer or select mode is open. **This automatic refresh must only list files, never call `syncSheetFromDrive()`**: `UploadManager` appends the row for the same photo after `done`, so syncing there would duplicate it. The sheet sync runs only on project change and manual refresh

**Gallery loading (projects have 1,600+ photos):**
- HomeScreen shows the list in stages: saved copy (`GalleryCache.js`, IndexedDB `sti-cam-gallery`) → newest 60 → full list from Drive. The open photo is tracked by ID (`viewerId`), never by index, because the list changes underneath
- Drive's `thumbnailLink` is signed: it changes on every listing and expires in hours, so the browser cache can't reuse it. `public/drive-images-sw.js` (imported by the Workbox SW) caches images by file ID; `DriveImage` tries saved copy → signed link → original file, and deletes saved entries that fail to render (responses are opaque, so errors can't be detected earlier)
- Chrome counts ~7 MB of quota per opaque response and doesn't report the real quota. The image cache is capped, and `saveToQueue()` clears it if a pending photo doesn't fit: pending photos always win
- Sign-out clears both caches. Without an active service worker (dev, first visit) images load straight from Google
- `useScrollLock` freezes the page behind the viewer by fixing the body (iOS ignores `overflow: hidden` in installed PWAs). Don't use `scrollIntoView` in the viewer: it scrolls the page too

**Auth lifecycle:**
- `GoogleAuth.js` uses Google Identity Services (GIS) token model (not OAuth redirect flow)
- Token + user persisted in `localStorage` key `sti-cam-auth`; restored on load even if expired (offline-safe)
- **PWA silent renewal is intentionally disabled**: `getAccessToken()` detects `display-mode: standalone` and throws `interaction_required` instead of attempting `prompt:'none'` (which the browser blocks in installed PWAs). The module-level `silentRenewalFailed` flag short-circuits further silent attempts. It resets on sign-out (`revokeToken`) or token clear (`clearToken`)
- Background API callers (thumbnail loading, Drive helpers) call `getAccessToken()` with no args; user-initiated actions pass `forceConsent=true` to force a popup
- The only scope is `drive.file` (the Sheets API accepts it). Adding a sensitive scope would require Google verification for the published OAuth app
- `public/privacidad.html` is the privacy policy linked from the OAuth consent screen and AuthScreen. Keep it true: update it whenever what the app accesses, stores or shares changes

**Offline resilience:**
- `App.jsx` owns the sync orchestration: listens to `online`, `offline`, and `visibilitychange` events
- On reconnect, retries with delays `[0, 2s, 5s, 10s]` (iOS fires `online` before the radio is usable)
- A 30s periodic interval catches cases where the `online` event never fires
- If the token is expired and silent renewal is blocked (PWA), a "Sesión expirada" banner is shown requiring a manual user gesture to re-authenticate
- The HomeScreen header "Drive" status dot reflects the same connectivity/auth state: red (`colors.error`) when offline / no user / no Client ID, amber (`colors.warning`) when signed in but the session is expired (driven by the `sessionExpired` prop = `needsReauth || offlineBanner?.needsAuth`), green (`colors.success`) when connected with a valid token

**Project sync:**
- `config/projects.js` keeps a localStorage cache (`sti-cam-projects`) as the fast path, with Drive as source-of-truth (`sti-cam-projects.json` in the `STI-Fotos` root folder)
- Merges local + remote on init; writes to Drive fire-and-forget

### MCP server (`mcp/`)

Standalone Node package (own `package.json`): a local, read-only stdio MCP server so Claude Desktop on the user's PC can fetch photo links from Drive. Run `pnpm test` from `mcp/` (sign-in is `pnpm run login`; plain `pnpm login` is the registry login); setup is in `mcp/README.md`. It depends on the Drive layout the app writes (`STI-Fotos/{project}`, `STI_000_{project}` sheet, `createdTime` = capture date, `properties.lat/lng`) — change both together. It needs a Desktop OAuth client in the same Google Cloud project as the PWA (`drive.file` only sees that project's files). Credentials live outside the repo.

### Infrastructure notes

- `OfflineQueue.js`: IndexedDB v1, stores photos as ArrayBuffers. Has backward-compatible handling for corrupted Blob entries from a previous schema
- `Logger.js`: Ring buffer (last 200 entries), subscribable. Mirrored to console. Accessible in-app via the ⓘ button (bottom-right) → `DebugOverlay`
- `GoogleSheets.js`: Each project gets one sheet named `STI_000_{ProjectName}`. `syncSheetFromDrive()` backfills rows for photos uploaded before the sheet existed
- iOS status bar: `index.html` uses `black`, not `black-translucent`, because iOS 26+ blurs content drawn under the status bar in installed PWAs. Keep top bars opaque. The value is read only at install time
- HomeScreen: importing is the main action; "Tomar foto con GPS" (CameraScreen) stays because it stores the device location, which the iOS picker's own "Take Photo" does not
- Workbox service worker caches all app assets. All `googleapis.com`, `accounts.google.com`, and `oauth2.googleapis.com` URLs are `NetworkOnly` — never cached

### Google Cloud requirements

The app needs a Google Cloud project with:
- **Google Drive API** enabled
- **Google Sheets API** enabled
- OAuth 2.0 Client ID (Web Application type) with authorized origins for localhost and the deployed URL
- The user's email added as a test user on the OAuth consent screen
