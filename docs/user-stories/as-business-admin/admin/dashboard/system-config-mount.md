# US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT: Embed the system dashboard config and auto-mount it at `/_admin` in every booted app

> **Feature Area**: Native Admin Dashboard — Foundations (system-config mount; ADR-021 runtime plumbing; placement and kill switch)
> **Schema**: `src/domain/models/app/admin/index.ts` (`AdminConfigSchema` — the boolean `admin` key)
> **Schemas** (presentation and infrastructure layers: runtime plumbing, not a config family):
>
> - Infrastructure reference — `src/infrastructure/assets/embedded-static-assets.ts` (`MIGRATION_FILES`/`AGENT_FILES`/`EXAMPLE_FILES` accessors over the `with { type: 'file' }` manifest — the binary-embed pattern the dashboard config artifact follows)
> - Infrastructure reference — `src/infrastructure/process/package-paths.ts` (`isCompiled` — `import.meta.dir.startsWith('/$bunfs/')`; the materialization path must branch on `isCompiled`, NOT `isBundled`)
> - Infrastructure reference — `src/infrastructure/server/route-setup/` (the boot path that mounts routes into the running app — where the `/_admin` auto-mount injects the embedded config, kept distinct from the operator's schema)
> - Domain (the on/off key) — `src/domain/models/app/admin/index.ts` (`AdminConfigSchema`): the optional `admin` key, a plain boolean. Absent or `true` serves the console at the fixed `/_admin`; `false` serves it nowhere. It carries no path, no page structure and no backend switch — only WHETHER the platform-owned console is served.
> - Domain (kill switch) — `src/domain/models/process-env/`: `SOVRIUM_ADMIN` (`on` | `off`, default `on`), parsed like every other Sovrium env enum and rejecting an unknown value at boot.
>
> **API Routes**: none of its own — the embedded config renders through the page/component pipeline at the mount path
> **E2E Specs**: `specs/admin/dashboard/system-config-mount.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Per **[ADR-021](../../../../architecture/decisions/021-admin-dashboard-dogfooded-system-config.md)** the Native Admin Dashboard is **dogfooded** — it is rendered from a platform-provided **system app config**, embedded in the binary and version-locked, that the runtime **auto-mounts at `/_admin`** into _every_ running Sovrium app. This US owns that **runtime plumbing**: it is the foundation everything else in the dashboard renders on top of. Without it there is no `/_admin` for the shell, the tabs, or any per-domain surface to render in.

Three facts define it:

1. **Where the embedded config lives** — the system dashboard config is a declarative config artifact authored once and **embedded in the binary** via the `with { type: 'file' }` pattern (the same pattern that embeds migrations / agents / `examples/` in `embedded-static-assets`). It travels with the binary, version-locked to the running Sovrium release.
2. **How it reaches every app** — at boot, the runtime **auto-mounts** the embedded dashboard config at `/_admin` into the running app, rendering it through the page/component pipeline. The mount is **independent of the operator's config**: the operator's `app.ts` never contains the dashboard config (ADR-021 D1).
3. **How it stays a distinct artifact** — because the two artifacts are decoupled (dashboard config = platform-owned/embedded; operator config = operator-owned), the dashboard surfaces are never exposed in the operator API and `/_admin` keeps rendering on the embedded config regardless of the operator's config.

### The `isCompiled` vs `isBundled` gotcha is load-bearing here

The embedded config must be materialized from `$bunfs/...` in the compiled binary but from a real file path in dev. The decisive predicate is **`isCompiled`** (`import.meta.dir.startsWith('/$bunfs/')`), **NOT `isBundled`** — `isBundled` is `false` in compiled mode (it is `!isCompiled && basename(import.meta.dir) === 'dist'`), so branching on `isBundled` would mis-route the compiled binary. This is the documented binary-embedded-assets gotcha; the materialization path follows `embedded-static-assets.ts`, which branches on `isCompiled`.

### Unpluggable, and removable only by the operator

"Auto-mounted into every app" answers _whether_ the console is there. What happens when the operator wants it gone is what the `-005` .. `-008` criteria below hold.

Four rules, and the tension between the first two is the point:

1. **The console is unpluggable.** It is not a feature the operator opts into. With no `admin` key at all — or with `admin: true`, which is the same fact spelled out — it is served at `/_admin`. An operator who never learns this key exists has the console.
2. **Its base path is fixed, and that is a decision rather than an omission.** `/_admin` is not configurable and the console cannot be served twice. A movable base makes "is this request inside the console?" a question the public carve-out, the stylesheet cache key and the subtree collision check each have to re-answer from config — three readers of one rule, which is exactly how a default drifts — and it buys the operator nothing a reverse proxy does not already give them. So `admin` is a plain boolean: one decision, one spelling.
3. **Taking it away is deliberate and belongs to the operator alone.** Exactly two switches do it, and they are deliberately at two different altitudes: `admin: false` in the config (the app declares it has no console), and `SOVRIUM_ADMIN=off` in the environment (the deployment does). The environment **wins** — an operator locked out of a host they control must be able to switch the console off without a config deploy, and a config declaring `admin: true` must not override that. That precedence is what `-006` locks: the console declared on, boot still green, `/_admin` 404 for a signed-in admin.
4. **The mount owns its whole subtree.** The console is not a page that can be partially shadowed. So an operator `pages[]`, `forms[]` or `redirects[].from` route equal to or beneath `/_admin` is a **named boot failure**, not a silently-shadowed route. The operator can neither break nor degrade the console, and refusing at boot is the only answer that respects the operator: the alternative is a page they authored that never renders (if the mount wins) or a console with a hole in it, discovered while trying to diagnose something else (if the page wins). Because the base is fixed, the message can only offer them one lever besides moving their own route, and it names it: `admin: false`.

Two properties of the mount are specified here rather than left to be discovered:

- **The public carve-out is an exact-match set.** `/_admin/login` is public; `/_admin` and everything else under it is 404 for anyone unauthorized (standing rule S1, anti-enumeration). It is an exact-match set, never a `startsWith`. Without outgoing mail the two recovery pages say so and draw no form (`US-ADMIN-DASHBOARD-PASSWORD-RESET`).
- **The console never reaches the crawler-facing sitemap or the operator's OpenAPI document.** Serving it must not widen the operator's public surface by one byte — `-008` is the observable proof, and it is asserted with a positive control (the operator's own page IS listed) so an empty or errored document cannot pass it.

### Every link the console writes is mount-relative — and the walk has to see all of them

The console is authored as a standalone app (`src/admin/`, which boots on its own at `/` under `bun run app:admin`), so its own pages link each other **mount-relative** — `/login`, `/profile` — the one spelling that is correct both standalone and under `/_admin`. Moving those onto the base is `prefixMountHrefs` (`src/domain/models/app/admin/mount-hrefs.ts`), a pure string walk applied to the preset exactly once, at boot.

That walk is driven by a **closed set of key names**: `href`, `navigate`, `to`, `url`, `hrefTemplate`, `section`, and a `navigate` action's `path`. `-009` locks the general property: **every navigation value the console authors resolves inside the mount base.**

**`path` is decided by the surrounding action, not by the key name**, because several places spell `path` for something that is not a link and may begin with `/`:

| `path` in `AppSchema`                                                | What it is                       | Prefixed?                                                           |
| -------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------- |
| `pages[].path` (`pages/page.ts`)                                     | a route                          | No — the mount strips the base with `toMountPath` _before_ matching |
| `forms[].path` (`forms/form.ts`)                                     | a route                          | No — same, for every console form                                   |
| `agents[].knowledge[].path`, a file action's `path`                  | a storage location               | No — a mount base in front of a storage key is not a URL            |
| `dataSource…path` (`components/data-source.ts`)                      | a property path into the session | No                                                                  |
| `action.path` on a `navigate` action (`components/action-client.ts`) | **a link**                       | **Yes**                                                             |

Unit guards in `mount-hrefs.test.ts` pin that distinction. `endpoint` stays excluded: `/api/…` is mounted once for the whole server, outside every mount.

### The console's own `redirects[]`

The console declares its own redirects (`src/admin/config/redirects.ts`), mount-relative like every page path. The mount answers them itself, writes the base onto each target, and answers them only after the access decision: a caller the console would not serve gets the same 404 on an old address as on any console page.

### Vision alignment (docs/vision/VISION.md)

A sovereign, self-hosted platform must give every operator a full operator console with **zero setup** — the dashboard ships in the binary, auto-mounts into their running app, depends on no central service, and is independent of the operator's own config. Auto-mount-into-every-app is what makes "every self-hoster gets their dashboard for free" true; the platform-owned/version-locked embed is what keeps it a distinct artifact.

Sovereignty also cuts the other way, which is why the console is removable at all. A console the operator cannot switch off on a machine they own is a vendor's console living on their host. `admin: false` and `SOVRIUM_ADMIN=off` are what make it theirs — while the thing itself stays platform-owned, so no operator edit can leave them with a half-working console and no way back in.

---

## US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT: Embed the dashboard config and auto-mount it at `/_admin`, independent of and unbreakable by the operator's config

**As a** Sovrium operator, **I want to** have the platform-provided admin dashboard config embedded in the binary and auto-mounted into my running app — independent of my own config, and removable by my config or my environment — **so that** I always have a reachable operator console with zero setup, on a host that is mine, and no edit I make can leave me with a half-working console and no way back in.

### Behavior contract

| Concern              | Contract                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Embedded config      | The system dashboard config is embedded in the binary (`with { type: 'file' }`, version-locked) and materialized via the `isCompiled` path (NOT `isBundled`)                                                                                                   |
| Auto-mount           | At boot, the runtime mounts the embedded dashboard config at `/_admin` into the running app, rendering through the page/component pipeline                                                                                                                     |
| Config-independent   | `/_admin` renders from the embedded config regardless of the operator's own config; the operator's config never contains the dashboard config                                                                                                                  |
| Distinct artifact    | The embedded dashboard config is a separate, platform-owned artifact from the operator's config — it is never exposed in the operator API                                                                                                                      |
| Placement            | Fixed at `/_admin`, and not configurable: `admin` is a plain boolean carrying one decision — served, or not                                                                                                                                                    |
| Removal              | `admin: false` unmounts it in config; `SOVRIUM_ADMIN=off` unmounts it in the environment, and the environment wins over `admin: true` without failing boot                                                                                                     |
| Subtree ownership    | An operator `pages[]` / `forms[]` / `redirects[].from` route equal to or beneath `/_admin` refuses boot, naming both the mount and the offending route                                                                                                         |
| Console redirects    | The console's own `redirects[]` are answered under the mount base, after the access decision, so a denied caller gets 404                                                                                                                                      |
| Public surface       | The public carve-out is an exact-match set (`/_admin/login` and the recovery pair); the mount never reaches the sitemap or the operator OpenAPI document                                                                                                       |
| Mount-relative links | Every navigation value the console authors — including a `navigate` action's `path` — resolves inside the mount base; external and server-global targets are left alone, and page/form ROUTES stay mount-relative because the base is stripped before matching |

### Configuration

The `admin` key carries one decision and nothing else — no path, no page structure, no backend switch.

```yaml
admin: false
```

Omitting the key entirely is the same as `admin: true`: the console is served at `/_admin`. `admin: false` unmounts it in config; `SOVRIUM_ADMIN=off` unmounts it in the environment and wins over `admin: true` without failing boot.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                       | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-001        | An admin who opens `/_admin` on a booted app gets a rendered dashboard surface (200 + shell content) sourced from the embedded system config, not from the operator's own config                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-002        | `/_admin` renders identically whether the operator's config defines pages at `/` or not: the mount is independent of the operator's config (a minimal app and a page-rich app both expose `/_admin`)                                                                                                            | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-003        | The embedded dashboard surfaces are a distinct, platform-owned artifact: they are NOT exposed in the operator API; the operator's config never contains the dashboard config's pages/components                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-005        | `admin: false` removes the console: `/_admin` is 404 for a signed-in admin, not just for anonymous, while the operator's own page still serves                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-006        | `SOVRIUM_ADMIN=off` wins over `admin: true`: boot stays green and `/_admin` is 404 for a signed-in admin, while the operator's own page still serves                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-007        | An operator page inside the `/_admin` subtree is a named boot failure, never a silently shadowed route: startup is refused with a message naming both the mount and the offending page                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-008        | The `/_admin` mount path does not leak into the sitemap or the operator OpenAPI document, while the operator's own page and table routes stay listed in them                                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-009        | Every navigation action the console authors resolves inside the mount base: the operator menu's "My profile" row points at `/_admin/profile` and lands on the console's own profile page, whose `h1` reads My profile, its "My data" row points at `/_admin/gdpr`, and the operator's own `/profile` still 404s | ✅     |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-REGRESSION | An admin signs in, opens `/_admin` on a minimal app and sees the rendered shell sourced from the embedded config, confirms it renders independent of the operator config and stays out of the public surface, then removes it by config and by environment, and is refused a colliding page                     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                 | Spec file                                           |
| ------------------------------------------------------------- | --------------------------------------------------- |
| ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-001 .. -009 + -REGRESSION | `specs/admin/dashboard/system-config-mount.spec.ts` |

### Implementation References

- **Infrastructure (binary embed)**: `src/infrastructure/assets/embedded-static-assets.ts`, `src/infrastructure/assets/admin-preset.ts`
- **Infrastructure (compiled-mode predicate)**: `src/infrastructure/process/package-paths.ts` (`isCompiled` — branch on this, never `isBundled`)
- **Infrastructure (boot/auto-mount)**: `src/infrastructure/server/route-setup/`
- **Schema**: `src/domain/models/app/admin/index.ts` → `AdminConfigSchema` — the optional `admin` key, a plain boolean
- **Domain (the fixed base)**: `src/domain/models/app/admin/mount-hrefs.ts` → `DEFAULT_ADMIN_MOUNT_PATH` — the one place `/_admin` is written down, read by the route layer, the CSS route, the canonicalisation middleware and the collision check alike
- **Domain (mount-relative links)**: `src/domain/models/app/admin/mount-hrefs.ts` → `prefixMountHrefs` and its `NAVIGATION_KEYS` set, applied once at boot from `application/use-cases/admin/embedded-app-mount.ts`; unit coverage in `mount-hrefs.test.ts`
- **Domain (subtree collision)**: `src/domain/models/app/admin/admin-mount-validation.ts` → `validateAllAdminMountRules` — the boot-time refusal against `pages[]` / `forms[]` / `redirects[].from`, called from inside `AppSchema`'s bundled filter
- **Domain (kill switch)**: `src/domain/models/process-env/` — `SOVRIUM_ADMIN` (`on` | `off`, default `on`), rejecting an unknown value at boot like every other Sovrium env enum
- **ADR**: `docs/architecture/decisions/021-admin-dashboard-dogfooded-system-config.md`
- **E2E Spec**: `specs/admin/dashboard/system-config-mount.spec.ts`

---

## Out of scope

- The shell's visual contract — `US-ADMIN-DASHBOARD-SHELL` (this story delivers the mount the shell renders inside; SHELL asserts what renders).
- The authorization gate (`makeTierGuard`, RBAC 404) — `US-ADMIN-DASHBOARD-RBAC-CUSTOM-ROLE` / `US-ADMIN-DASHBOARD-SHELL`.
- The per-domain Data surfaces, each its own story.

## Implementation Notes

- **Branch on `isCompiled`, never `isBundled`.** `isBundled` is `false` in the compiled binary, so a path that branches on it mis-routes compiled mode.
- **The two artifacts are deliberately decoupled** (ADR-021 D1): the dashboard config is platform-owned/embedded/version-locked; the operator config is operator-owned. `-003` is the observable proof — the dashboard surfaces are never exposed in the operator API and `/_admin` renders independent of the operator config.
- Verify the binary path from a CLEAN temp dir, not the repo root: the compiled binary must materialize its embedded config without any repo files present.
