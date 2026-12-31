/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The complete `/api/admin/*` guard registry — BOTH mirrors, side by side.
 *
 * This is the file to open to answer "what is guarded, and how". The guard list is
 * DOUBLED: every admin path is gated twice, once for an app that configures `app.auth`
 * and once for an app that does not, and the two mirrors stay adjacent here so that an
 * entry missing from one of them shows.
 *
 * ─── THE INVARIANT ──────────────────────────────────────────────────────────
 *
 * Adding an admin route means adding it to BOTH functions in this file. The
 * auth-enabled mirror needs `authMiddleware(auth)` to attach the session before
 * the tier check; the no-auth mirror has no session to attach and registers the
 * tier guard alone. Neither mirror may be left behind.
 *
 * ─── WHY `requireAdminTier` IS NOT CHAINED AFTER `requireAuth` ──────────────
 *
 * `requireAdminTier` answers **404** for a missing session AND for a wrong-role
 * caller, which is the S1 anti-enumeration contract: a 401 or 403 would confirm
 * the route exists to whoever probes it. Chaining `requireAuth()` in front would
 * short-circuit with 401 before the tier check could mask the route, so it is
 * deliberately absent everywhere except the two `/api/admin/storage/*` paths, which are
 * gated by `requireAuth` + `requireAdmin`.
 *
 * ─── ORDER IS LOAD-BEARING ─────────────────────────────────────────────────
 *
 * Hono runs middleware in registration order, so the `/api/admin/*` catch-all is
 * registered LAST in both mirrors. That way it never overrides the per-endpoint
 * 401-vs-404 semantics of the specific guards above it (which short-circuit
 * first for every known path) while still gating any admin sub-path whose own
 * `.use(...)` line is ever forgotten. Do not reorder these chains.
 */

import { requireAdminEditorOnWrites } from '@/presentation/api/middleware/admin-editor-writes'
import {
  authMiddleware,
  requireAuth,
  requireAdmin,
  requireAdminTier,
} from '@/presentation/api/middleware/auth'
import {
  guardDesignSystemBundle,
  guardDesignSystemBundleWithoutAuth,
} from '@/presentation/api/middleware/design-system-bundle-guards'
import type { App } from '@/domain/models/app'
import type { createAuthInstance } from '@/infrastructure/auth/better-auth/auth'
import type { Hono } from 'hono'

/**
 * The Hono instance type at the point the admin guards are registered.
 *
 * The guard chain is built on the server's plain `Hono` instance in both the
 * auth-enabled and the no-auth arm; a handler reads the session through
 * `ContextWithSession` (`context-helpers.ts`), not through the instance's env.
 * Hono's env parameter is invariant, so the alias names that one instance type
 * rather than a wider env neither arm actually carries.
 */
export type SessionHono = Hono

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/**
 * Register every `/api/admin/*` guard for an app that CONFIGURES `app.auth`.
 *
 * `authMiddleware(auth)` attaches the Better Auth session; the tier guard then
 * decides. Mirrored by `chainAdminRouteGuardsWithoutAuth` below.
 */
export const chainAdminRouteGuards = (
  honoApp: SessionHono,
  auth: AuthInstance,
  app: App
): SessionHono =>
  guardDesignSystemBundle(honoApp, auth, app)
    .use('/api/admin/storage/status', authMiddleware(auth))
    .use('/api/admin/storage/status', requireAuth())
    .use('/api/admin/storage/status', requireAdmin(app))
    // Admin-tier endpoints — `requireAdminTier` enforces the anti-
    // enumeration 404 for both missing-session and wrong-role callers,
    // so `requireAuth` is intentionally NOT chained (it would short-
    // circuit with 401 before the tier check could mask the route).
    .use('/api/admin/buckets/overview', authMiddleware(auth))
    .use('/api/admin/buckets/overview', requireAdminTier(app))
    // Admin-tier per-bucket file browser.
    // The wildcard covers `/api/admin/buckets/:name/files`; the bare-list
    // and overview paths above carry their own gates (middleware stacks).
    .use('/api/admin/buckets/*', authMiddleware(auth))
    .use('/api/admin/buckets/*', requireAdminTier(app))
    .use('/api/admin/buckets', authMiddleware(auth))
    .use('/api/admin/buckets', requireAdminTier(app))
    // Admin-tier forms catalog + submissions endpoints. Wildcards cover
    // both the bare list/detail (`/api/admin/forms`, `/api/admin/forms/:name`)
    // and the nested submissions paths (`.../submissions`,
    // `.../submissions/:id`, `.../submissions/_bulk`).
    .use('/api/admin/forms', authMiddleware(auth))
    .use('/api/admin/forms', requireAdminTier(app))
    .use('/api/admin/forms/*', authMiddleware(auth))
    .use('/api/admin/forms/*', requireAdminTier(app))
    .use('/api/admin/audit-log', authMiddleware(auth))
    .use('/api/admin/audit-log', requireAdminTier(app))
    // The console root's companion attention read. An exact path with no sub-segments, so
    // it needs no `/*` partner — but it does need THIS pair, and both halves of it (see
    // "Nothing belongs between a pair" below). S1: 404 to anyone but the console's tier.
    .use('/api/admin/attention', authMiddleware(auth))
    .use('/api/admin/attention', requireAdminTier(app))
    .use('/api/admin/config/version', authMiddleware(auth))
    .use('/api/admin/config/version', requireAdminTier(app))
    // Config-introspection reads authorised by ADR-022 amendment A1: the
    // App-schema reflection and the declared-env viewer. `requireAdminTier`
    // 404s missing-session AND wrong-role callers (S1): what it reads is the app's whole
    // configuration.
    .use('/api/admin/config/schema', authMiddleware(auth))
    .use('/api/admin/config/schema', requireAdminTier(app))
    .use('/api/admin/env', authMiddleware(auth))
    .use('/api/admin/env', requireAdminTier(app))
    // ADR-022 A6: the decisions register read. The EXACT path, never a `/*` wildcard —
    // Hono needs at least one segment to match `/*`, and `/api/admin/decisions` is the
    // only URL that surface serves.
    .use('/api/admin/decisions', authMiddleware(auth))
    .use('/api/admin/decisions', requireAdminTier(app))
    // ADR-022 A6: the boot ledger. BOTH spellings, and neither substitutes for the other:
    // Hono needs at least one segment to match `/*`, so the bare path is the LIST's and
    // the wildcard the per-boot detail's. An admin releases ledger spec asserts the list
    // path.
    .use('/api/admin/releases', authMiddleware(auth))
    .use('/api/admin/releases', requireAdminTier(app))
    .use('/api/admin/releases/*', authMiddleware(auth))
    .use('/api/admin/releases/*', requireAdminTier(app))
    .use('/api/admin/reports/*', authMiddleware(auth), requireAdminTier(app))
    // The four Developers reads: the instance facts, the exposed MCP
    // tools, and the reflection record + declaration rows the Schema page reads.
    // Same A1 gate as the two reflections above, and EXPLICIT rather than left to the
    // catch-all: which tools an instance exposes to an AI is a map of its write surface,
    // so the 404 matters here as much as anywhere in the group.
    .use('/api/admin/instance', authMiddleware(auth))
    .use('/api/admin/instance', requireAdminTier(app))
    .use('/api/admin/mcp/*', authMiddleware(auth))
    .use('/api/admin/mcp/*', requireAdminTier(app))
    .use('/api/admin/config/reflection', authMiddleware(auth))
    .use('/api/admin/config/reflection', requireAdminTier(app))
    .use('/api/admin/config/declarations', authMiddleware(auth))
    .use('/api/admin/config/declarations', requireAdminTier(app))
    // The design-system exports (ADR-022 amendment A2). Same gate as the two reflections
    // above: the document is a whole projection of how this app looks.
    .use('/api/admin/design-system.json', authMiddleware(auth))
    .use('/api/admin/design-system.json', requireAdminTier(app))
    .use('/api/admin/design-system.md', authMiddleware(auth))
    .use('/api/admin/design-system.md', requireAdminTier(app))
    // The component catalog's fixture rows. Same gate: the payload is a platform
    // constant, but the ROUTE is part of the admin design surface.
    .use('/api/admin/design-system/specimen-rows', authMiddleware(auth))
    .use('/api/admin/design-system/specimen-rows', requireAdminTier(app))
    // The design-system share endpoints (ADR-022 amendment A3 Part 2): mint,
    // list and revoke. BOTH lines are needed — Hono requires at least one
    // segment to match `/*`, so the bare `/shares` path (list + mint) would
    // fall through to the catch-all alone while `DELETE /shares/:id` needs the
    // wildcard. Same pairing as `/api/admin/links` above.
    //
    // These have no guard by inheritance: the three `design-system` entries
    // above are EXACT paths with no wildcard, and the `/_admin` console page
    // gates itself through `resolveCallerHasAccess` rather than through this
    // middleware. Only the `/s/` reader is open to an anonymous caller; mint, revoke and
    // list are admin acts, so each carries its own guard.
    .use('/api/admin/design-system/shares', authMiddleware(auth))
    .use('/api/admin/design-system/shares', requireAdminTier(app))
    .use('/api/admin/design-system/shares/*', authMiddleware(auth))
    .use('/api/admin/design-system/shares/*', requireAdminTier(app))
    // The five FACET reads: the operator's own tokens, sentences, declaration ledger,
    // export sizes and per-type usage. Each needs its OWN entry for the reason `/shares`
    // gave — the `design-system.*` exports above are exact paths with no wildcard. And
    // each is an exact path with no sub-segments of its own, so none needs a `/*`
    // partner.
    .use('/api/admin/design-system/tokens', authMiddleware(auth))
    .use('/api/admin/design-system/tokens', requireAdminTier(app))
    // NOTHING BELONGS BETWEEN A PAIR: a tier check with no `authMiddleware` ahead of it
    // judges a context no session is attached to, and answers 404 to every caller, the
    // admin included. An admin design system facets spec reads the type ladder as a
    // signed-in admin.
    .use('/api/admin/design-system/guidance', authMiddleware(auth))
    .use('/api/admin/design-system/guidance', requireAdminTier(app))
    .use('/api/admin/design-system/coverage', authMiddleware(auth))
    .use('/api/admin/design-system/coverage', requireAdminTier(app))
    .use('/api/admin/design-system/exports', authMiddleware(auth))
    .use('/api/admin/design-system/exports', requireAdminTier(app))
    .use('/api/admin/design-system/usage', authMiddleware(auth))
    .use('/api/admin/design-system/usage', requireAdminTier(app))
    .use('/api/admin/design-system/brand', authMiddleware(auth))
    .use('/api/admin/design-system/brand', requireAdminTier(app))
    .use('/api/admin/design-system/zones', authMiddleware(auth))
    .use('/api/admin/design-system/zones', requireAdminTier(app))
    // The PLATFORM type ladder. A build constant rather than an operator fact, and gated
    // all the same: the console is admin-only whole.
    .use('/api/admin/design-system/type-ladder', authMiddleware(auth))
    .use('/api/admin/design-system/type-ladder', requireAdminTier(app))
    // The component-type schema reads (catalogue + per-type detail). BOTH lines
    // are needed — Hono requires at least one segment to match `/*`, so the bare
    // catalogue path would fall through to the catch-all alone while `/:type`
    // needs the wildcard. Same pairing as `/api/admin/links` above.
    .use('/api/admin/schema/component-types', authMiddleware(auth))
    .use('/api/admin/schema/component-types', requireAdminTier(app))
    .use('/api/admin/schema/component-types/*', authMiddleware(auth))
    .use('/api/admin/schema/component-types/*', requireAdminTier(app))
    // The FIELD-type catalogue — a sibling read under `/schema/`, not under
    // `/schema/component-types/`, so it inherits neither line above and needs
    // its own pair. One path, no `/*`: there is no per-field-type detail route.
    .use('/api/admin/schema/field-types', authMiddleware(auth))
    .use('/api/admin/schema/field-types', requireAdminTier(app))
    .use('/api/admin/roles', authMiddleware(auth))
    .use('/api/admin/roles', requireAdminTier(app))
    .use('/api/admin/tables/overview', authMiddleware(auth))
    .use('/api/admin/tables/overview', requireAdminTier(app))
    .use('/api/admin/footprint/overview', authMiddleware(auth))
    .use('/api/admin/footprint/overview', requireAdminTier(app))
    // Admin-tier automations endpoints (overview + runs list/detail).
    // Wildcard covers /api/admin/automations/overview, /api/admin/automations/runs,
    // and /api/admin/automations/runs/:runId.
    .use('/api/admin/automations', authMiddleware(auth))
    .use('/api/admin/automations', requireAdminTier(app))
    .use('/api/admin/automations/*', authMiddleware(auth))
    .use('/api/admin/automations/*', requireAdminTier(app))
    // Admin-tier users overview.
    // requireAdminTier 404s for missing-session AND wrong-role callers
    // per S1 (anti-enumeration), so the route surface stays
    // hidden from non-admin-tier traffic.
    .use('/api/admin/users/overview', authMiddleware(auth))
    .use('/api/admin/users/overview', requireAdminTier(app))
    // Bare users-directory path. The
    // `GET /api/admin/users` account directory reads the auth `user` table
    // directly (decoupled from Better Auth's literal-`admin` plugin gate),
    // so a custom top-role operator reaches it. Hono needs at least one
    // segment to match `/*`, so the segment-less bare path needs its own
    // gate; mirrors how the bare `/api/admin/connections` sits beside the
    // `/api/admin/connections/*` wildcard. `requireAdminTier` 404s
    // missing-session AND non-admin callers (S1 anti-enumeration).
    .use('/api/admin/users', authMiddleware(auth))
    .use('/api/admin/users', requireAdminTier(app))
    // Admin read surfaces for agents + connections. `requireAdminTier` 404s
    // missing-session AND non-admin callers (S1 anti-enum); the handlers add
    // the per-resource unknown-name 404. The `/*` wildcards cover the agent
    // conversations transcript viewer (`/api/admin/agents/:name/conversations`)
    // and the connections directory detail (`/api/admin/connections/:id`).
    // These admin read paths are distinct from the schema-author-facing
    // `/api/agents/*` and `/api/connections/*` runtime routes (which carry
    // their own per-(scope,role) gates).
    .use('/api/admin/agents/*', authMiddleware(auth))
    .use('/api/admin/agents/*', requireAdminTier(app))
    .use('/api/admin/connections/*', authMiddleware(auth))
    .use('/api/admin/connections/*', requireAdminTier(app))
    // Bare connection-list path. Hono
    // requires at least one segment to match `/*`, so the segment-less
    // `/api/admin/connections` list endpoint needs its own gate; mirrors
    // how `/api/admin/buckets` (bare) sits beside `/api/admin/buckets/*`.
    .use('/api/admin/connections', authMiddleware(auth))
    .use('/api/admin/connections', requireAdminTier(app))
    // Short-link console (the admin links requirement-*). BOTH the bare list path and the
    // `/*` wildcard are needed: Hono requires at least one segment to match
    // `/*`, so `/api/admin/links` (list + create) would fall through to the
    // catch-all alone, while `/api/admin/links/:slug` and the
    // `/:slug/{enable,disable}` state routes need the wildcard. Same pairing as
    // `/api/admin/buckets` and `/api/admin/connections` above.
    .use('/api/admin/links', authMiddleware(auth))
    .use('/api/admin/links', requireAdminTier(app))
    .use('/api/admin/links/*', authMiddleware(auth))
    .use('/api/admin/links/*', requireAdminTier(app))
    // The Organisation page's access-graph read `/api/admin/organisation` has an explicit
    // entry rather than being left to the defense-in-depth catch-all. The `/*` wildcard
    // matches `/organisation/graph`; the bare path serves nothing, and gating it would
    // gate a URL that does not exist.
    //
    // The payload is a map of who can reach what in this instance, which is
    // precisely the thing a 401 or a 403 must not confirm the existence of.
    .use('/api/admin/organisation/*', authMiddleware(auth))
    .use('/api/admin/organisation/*', requireAdminTier(app))
    // The Signatures list: an explicit entry, as above.
    .use('/api/admin/signatures', authMiddleware(auth), requireAdminTier(app))
    .use('/api/admin/storage/transform-cache', authMiddleware(auth))
    .use('/api/admin/storage/transform-cache', requireAuth())
    .use('/api/admin/storage/transform-cache', requireAdmin(app))
    // Defense-in-depth catch-all (S1). Every `/api/admin/*` path above carries its own
    // explicit guard; this final wildcard gates every other admin sub-path by
    // `requireAdminTier` (anti-enumeration 404 for both missing-session AND non-admin
    // callers). Registered LAST so it never overrides the per-endpoint 401-vs-404
    // semantics of the specific guards above (which short-circuit first for every known
    // path).
    .use('/api/admin/*', authMiddleware(auth))
    .use('/api/admin/*', requireAdminTier(app))
    // The operational writes only `admin-editor` may make, from ONE list
    // (`admin-editor-writes.ts`); the read-only tier gets the stranger's 404.
    .use('/api/admin/*', requireAdminEditorOnWrites(app))

/**
 * Register every `/api/admin/*` guard for an app with NO `app.auth`.
 *
 * The exact mirror of `chainAdminRouteGuards` above, minus the
 * `authMiddleware(auth)` lines — there is no auth instance to extract a session
 * with. The admin dashboard itself already 404s without auth, so nothing
 * legitimate reaches these routes here; the guards exist so that nothing
 * ILLEGITIMATE does either.
 */
export const chainAdminRouteGuardsWithoutAuth = (honoApp: SessionHono, app: App): SessionHono =>
  guardDesignSystemBundleWithoutAuth(honoApp, app)
    .use('/api/admin/storage/status', requireAuth())
    .use('/api/admin/storage/status', requireAdmin(app))
    .use('/api/admin/buckets/overview', requireAdminTier(app))
    .use('/api/admin/buckets', requireAdminTier(app))
    .use('/api/admin/forms', requireAdminTier(app))
    .use('/api/admin/forms/*', requireAdminTier(app))
    .use('/api/admin/audit-log', requireAdminTier(app))
    // The console root's companion attention read — the no-auth mirror. One
    // line, not two: there is no auth instance to attach a session with.
    .use('/api/admin/attention', requireAdminTier(app))
    // The four Developers reads — the no-auth mirror. See the
    // auth-enabled branch for why each needs an explicit entry rather than
    // inheriting from the defense-in-depth catch-all.
    .use('/api/admin/instance', requireAdminTier(app))
    .use('/api/admin/mcp/*', requireAdminTier(app))
    .use('/api/admin/config/reflection', requireAdminTier(app))
    .use('/api/admin/config/declarations', requireAdminTier(app))
    // Design-system share endpoints (ADR-022 A3 Part 2) — the no-auth mirror.
    // See the auth-enabled branch above for why these need explicit entries
    // rather than inheriting from the `/api/admin/design-system.*` exports.
    .use('/api/admin/design-system/shares', requireAdminTier(app))
    .use('/api/admin/design-system/shares/*', requireAdminTier(app))
    // The schema reads — the no-auth mirror. See the auth-enabled
    // branch for why each needs an explicit entry rather than inheriting.
    .use('/api/admin/schema/component-types', requireAdminTier(app))
    .use('/api/admin/schema/component-types/*', requireAdminTier(app))
    .use('/api/admin/schema/field-types', requireAdminTier(app))
    // The five facet reads — the no-auth mirror. See the
    // auth-enabled branch for why each needs an explicit entry rather than
    // inheriting from the `/api/admin/design-system.*` exports.
    .use('/api/admin/design-system/tokens', requireAdminTier(app))
    .use('/api/admin/design-system/guidance', requireAdminTier(app))
    .use('/api/admin/design-system/coverage', requireAdminTier(app))
    .use('/api/admin/design-system/exports', requireAdminTier(app))
    .use('/api/admin/design-system/usage', requireAdminTier(app))
    .use('/api/admin/footprint/overview', requireAdminTier(app))
    .use('/api/admin/automations', requireAdminTier(app))
    .use('/api/admin/automations/*', requireAdminTier(app))
    .use('/api/admin/users/overview', requireAdminTier(app))
    // Admin read surfaces for agents (conversations) + connections (list/detail).
    .use('/api/admin/agents/*', requireAdminTier(app))
    .use('/api/admin/connections/*', requireAdminTier(app))
    // Bare connection-list path — the `/*` wildcard does not cover the bare list.
    .use('/api/admin/connections', requireAdminTier(app))
    // ADR-022 A6: the decisions register read, the EXACT path, as in the auth-enabled
    // branch.
    .use('/api/admin/decisions', requireAdminTier(app))
    // ADR-022 A6: the boot ledger — the no-auth mirror of the pair above, and
    // both spellings for the same reason.
    .use('/api/admin/releases', requireAdminTier(app))
    .use('/api/admin/releases/*', requireAdminTier(app))
    .use('/api/admin/reports/*', requireAdminTier(app))
    // Short-link console — both spellings, as in the auth-enabled branch.
    .use('/api/admin/links', requireAdminTier(app))
    .use('/api/admin/links/*', requireAdminTier(app))
    // The Organisation and Signatures reads — the no-auth mirror, one line each
    // (no auth instance to attach a session with); see the auth-enabled branch.
    .use('/api/admin/organisation/*', requireAdminTier(app))
    .use('/api/admin/signatures', requireAdminTier(app))
    // Defense-in-depth catch-all (S1) — the no-auth mirror of the `/api/admin/*` line in
    // the branch above: it gates every admin sub-path that has no `.use(...)` entry of
    // its own here. The admin dashboard itself already 404s without auth, so nothing
    // legitimate reaches these routes on a no-auth app. Registered LAST so the
    // `requireAuth()` 401s on `/api/admin/storage/*` above keep short-circuiting first.
    .use('/api/admin/*', requireAdminTier(app))
    .use('/api/admin/*', requireAdminEditorOnWrites(app))
