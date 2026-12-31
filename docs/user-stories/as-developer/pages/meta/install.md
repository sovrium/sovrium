# Installable App

> **Feature Area**: Pages - Metadata
> **Schema**: `src/domain/models/app/install/install.ts`
> **E2E Specs**: `specs/pages/meta/install.spec.ts`, `specs/pages/meta/favicons.spec.ts`

---

## Overview

Members can install an app on a phone's home screen and open it without the browser around it, and find a page of its own rather than the browser's error page when the network is gone.

The top-level `install` key is opt-in. It makes the engine serve a manifest generated from the app (specified with the favicons, `US-PAGES-META-FAVICONS`, `APP-PAGES-FAVICONSET-010` … `-012`), and with `offline: true` it registers a service worker for an offline shell — the subject of this story.

---

## US-PAGES-META-INSTALL: An Installable App with an Offline Shell

**As a** developer,
**I want to** make my app installable with an offline shell, in one line of config,
**so that** members can open it from their home screen and are told plainly when they are offline, without anything they saw while signed in staying on the device.

### Configuration

```yaml
displayName: Riverside Studio
install:
  shortName: Studio
  display: standalone # standalone | minimal-ui | browser
  offline: true # register the offline shell
```

### Acceptance Criteria

| ID              | Criterion                                                                                                                                         | Status |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-INSTALL-001 | With `offline` on, the app registers one service worker over its whole origin; with `install` alone, it registers none                            | ✅     |
| APP-INSTALL-002 | The offline shell caches the built assets and its offline page, never an API answer nor a page's HTML, even for a signed-in member                | ✅     |
| APP-INSTALL-003 | With the network gone, the installed app opens its offline page saying it is offline                                                              | ✅     |
| APP-INSTALL-004 | A new release replaces the cache of the previous one, and removing `offline` unregisters the worker                                               | ✅     |
| APP-INSTALL-005 | An app that declares no version still drops the previous engine release's shell cache on the next visit, its cache named after the engine release | ✅     |

### Implementation Notes

- **Static assets only.** The worker caches the built scripts and styles and one offline page — a fixed engine page in this version — and nothing else: never an API answer and never a page's HTML. Nothing a signed-in member saw stays on a shared device, and erasing an account is not undone by a cache. `/api/`, `/_admin` and the sign-in routes pass straight through.
- **One worker, one origin.** It is served at `/service-worker.js` with the scope `/`. A page path holds no `.`, so no page — not even a catch-all `/:slug` — can answer that address or `/manifest.webmanifest`.
- **A release replaces its caches.** The cache is named after the engine release and the app's `version` (`sovrium-shell-<engine>+<version>`, `sovrium-shell-<engine>` when the app declares none), so changing `version` or upgrading the engine activates a new worker and the next visit deletes every other `sovrium-shell-` cache. An app that declares no `version` therefore still starts each engine release from a clean cache, and no asset copy an earlier release cached is served offline.
- **Turning it off is clean, while `install` stays.** Turning `offline` off with `install` still declared makes the next visit unregister the worker and delete its caches. Removing `install` entirely leaves an already-registered worker in place: the pages then carry no install tag at all.
- **Eco.** The shell saves repeat transfers of the same assets; the worker is one small script and is opt-in.

### Implementation References

- **Schema**: `src/domain/models/app/install/install.ts`
- **Manifest criteria**: `docs/user-stories/as-developer/pages/meta/favicons.md` (`APP-PAGES-FAVICONSET-010` … `-012`)

---

## Regression Tests

| Spec ID                  | Workflow                                                                               | Status |
| ------------------------ | -------------------------------------------------------------------------------------- | ------ |
| `APP-INSTALL-REGRESSION` | A member installs the studio, browses it, loses the network and finds the offline page | `[x]`  |

---

## Coverage Summary

| User Story            | Title                                    | Spec Count           | Status   |
| --------------------- | ---------------------------------------- | -------------------- | -------- |
| US-PAGES-META-INSTALL | An Installable App with an Offline Shell | 5                    | Complete |
| **Total**             |                                          | **5 + 1 regression** |          |
