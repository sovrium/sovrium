/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  pageRoutePatterns,
  primaryPagePath,
  type DeclaredPagePath,
} from '@/domain/kernel/matching/localized-path'
import {
  analyticsIsEnabled,
  analyticsKeepsEveryEvent,
} from '@/domain/models/app/analytics/analytics-enabled'
import { TEMPLATE_ASSET_KINDS, resolveAssetKind } from '@/domain/models/app/assets/asset'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { isSignUpOpen } from '@/domain/models/app/auth/sign-up-service'
import {
  componentTreeHasMatch,
  placedTemplatesOf,
  someRenderedNode,
  type TreeNode,
} from '@/domain/models/app/pages/component-tree-has-type'
import { isEngineBuiltPage } from '@/domain/models/app/pages/engine-built-page-service'
import { pruneSidebarEntriesToDroppedPages } from '@/domain/models/app/pages/sidebar-requires-service'
import type { App } from '@/domain/models/app'
import type { PageCapability } from '@/domain/models/app/pages/requires'

/** A `form` whose auth action is `method` (`resetPassword`, `setNewPassword`). */
const isAuthFormOf =
  (method: string) =>
  (node: TreeNode): boolean => {
    if (node['type'] !== 'form') return false
    const action = node['action'] as { readonly type?: unknown; readonly method?: unknown } | null
    return action?.type === 'auth' && action.method === method
  }

/** A `form` whose action asks for a password-reset link (`auth` / `resetPassword`). */
const isResetRequestForm = isAuthFormOf('resetPassword')

/**
 * Whether the app signs in with email and password AND one of its pages draws
 * the form that asks for a reset link — written on the page, in a breakpoint's
 * children, or placed through a template (`component:` / `$ref`) at any depth.
 * Without that page, a "Forgot password?" link would lead to a 404.
 */
const passwordResetIsOffered = (app: App): boolean =>
  (app.auth?.strategies ?? []).some((strategy) => strategy.type === 'emailAndPassword') &&
  componentTreeHasMatch(app, isResetRequestForm)

/**
 * The path of the first page that draws a node `trips` matches — on the page,
 * in a breakpoint's children or through a placed template — or `undefined`
 * when the app serves none. A page whose path takes a parameter or a wildcard
 * is passed over: it has no single address a link could lead to.
 */
const firstPagePathDrawing = (
  app: PageTreeApp,
  trips: (node: TreeNode) => boolean
): string | undefined => {
  const templates: readonly unknown[] = app.components ?? []
  const page = (app.pages ?? []).find((candidate) => {
    const items: readonly unknown[] = candidate.components ?? []
    return (
      !pageRoutePatterns(candidate.path).some((pattern) => /[:*]/.test(pattern)) &&
      someRenderedNode(items, placedTemplatesOf(items, templates), trips)
    )
  })
  return page === undefined ? undefined : primaryPagePath(page.path, app.languages?.default)
}

/**
 * The path of the first page that draws the form asking for a reset link (see
 * {@link firstPagePathDrawing}). An email sign-in form draws "Forgot your
 * password?" towards this page, and none without it.
 */
export const passwordResetRequestPath = (app: App): string | undefined =>
  firstPagePathDrawing(app, isResetRequestForm)

/**
 * Where an emailed reset link lands when the app draws no page choosing the
 * new password: the default address of the `auth-password-reset-new` block.
 */
export const DEFAULT_PASSWORD_RESET_LANDING_PATH = '/reset-password/new'

/**
 * The parts of an app a page-tree question reads: its pages, its templates and
 * its default language (which picks a localized page's primary address).
 */
export type PageTreeApp = {
  readonly components?: readonly unknown[]
  readonly pages?: ReadonlyArray<{
    readonly path: DeclaredPagePath
    readonly components?: readonly unknown[]
  }>
  readonly languages?: { readonly default?: string }
}

/**
 * The path of the first page drawing a `setNewPassword` form, or `undefined`
 * when no page of the app draws one.
 */
export const setNewPasswordPagePath = (app: PageTreeApp): string | undefined =>
  firstPagePathDrawing(app, isAuthFormOf('setNewPassword'))

/**
 * The page an emailed password-reset link opens: the first page drawing a
 * `setNewPassword` form (see {@link firstPagePathDrawing}), else
 * {@link DEFAULT_PASSWORD_RESET_LANDING_PATH}. The link appends its token to
 * this path, so it must be one the app serves.
 */
export const passwordResetLandingPath = (app: PageTreeApp): string =>
  setNewPasswordPagePath(app) ?? DEFAULT_PASSWORD_RESET_LANDING_PATH

/**
 * What a capability is asked ABOUT, beyond the app itself.
 *
 * Empty for every question asked at the level of the whole app — a page's
 * `requires`, a component bound to nothing. `table` is the table the gated
 * thing is bound to, already a concrete name: a `$param.table` binding has been
 * substituted by the route-param pass before any gate runs. Only
 * `auth.scopeTables` reads it; every other capability is a fact about the app
 * and answers the same whatever table is named.
 *
 * @public
 */
export interface CapabilityScope {
  readonly table?: string
}

/**
 * `auth.scopeTables`, read at the level the question is asked.
 *
 * Bound to a table: that table is one whose records are limited to the
 * accounts granted them. Not bound: the app limits at least one table that way.
 * A table name that is not a scope table — including one the app does not
 * declare at all — answers `false`, so an affordance about grants never shows
 * on a table that has none to show.
 */
const scopeTablesAreDeclared = (app: App, scope: CapabilityScope): boolean => {
  const scoped = app.auth?.scopeTables ?? []
  return scope.table === undefined ? scoped.length > 0 : scoped.includes(scope.table)
}

/**
 * Whether a host app declares one capability.
 *
 * Every predicate is a plain read of the decoded `App` — no I/O, no env, no
 * database. That is what makes page registration a boot-time decision rather
 * than a per-request one, and it is why {@link PAGE_CAPABILITIES} is closed to
 * exactly the names answerable this way.
 *
 * An empty declaration counts as ABSENT (`tables: []` is not "this instance has
 * tables"), because the pages this gates exist to operate on the things
 * declared, and there are none.
 *
 * By the same reading, an explicit `false` counts as absent too. `auth.apiKeys`
 * is a plain `Schema.Boolean`, so `apiKeys: false` is a config an operator can
 * write, and it means the plugin is NOT mounted — every `/api/auth/api-key/*`
 * endpoint answers 404. A `!== undefined` test would have served the API-keys
 * page to exactly that instance: a page whose every control calls a route that
 * is not there. `=== true` is what makes "declared" mean "enabled", and it is
 * the behaviour the hand-written builder gate this replaced already had
 * (`operatorApp.auth?.apiKeys !== true` → no surface). `auth.twoFactor` takes
 * the same shape for the same reason — its schema is `Boolean | Struct`, so
 * only the literal `false` is excluded and an options object still counts.
 */
const CAPABILITY_PREDICATES: Readonly<
  Record<PageCapability, (app: App, scope: CapabilityScope) => boolean>
> = {
  auth: (app) => app.auth !== undefined,
  'auth.apiKeys': (app) => app.auth?.apiKeys === true,
  'auth.twoFactor': (app) => app.auth?.twoFactor !== undefined && app.auth.twoFactor !== false,
  'auth.groups': (app) => (app.auth?.groups?.length ?? 0) > 0,
  'auth.organizations': servesOrganizations,
  'auth.passkeys': (app) => app.auth?.passkeys !== undefined && app.auth.passkeys !== false,
  'auth.magicLink': (app) =>
    (app.auth?.strategies ?? []).some((strategy) => strategy.type === 'magicLink'),
  'auth.oauth': (app) => (app.auth?.strategies ?? []).some((strategy) => strategy.type === 'oauth'),
  'auth.sso': (app) => (app.auth?.sso?.length ?? 0) > 0,
  // Sign-up is closed unless the config opens it with `allowSignUp: true`
  'auth.signUp': (app) => isSignUpOpen(app.auth),
  'auth.passwordReset': passwordResetIsOffered,
  'auth.scopeTables': scopeTablesAreDeclared,
  tables: (app) => (app.tables?.length ?? 0) > 0,
  forms: (app) => (app.forms?.length ?? 0) > 0,
  links: (app) => (app.links?.length ?? 0) > 0,
  automations: (app) => (app.automations?.length ?? 0) > 0,
  agents: (app) => (app.agents?.length ?? 0) > 0,
  buckets: (app) => (app.buckets?.length ?? 0) > 0,
  connections: (app) => (app.connections?.length ?? 0) > 0,
  // `!== undefined` here served the page to an instance whose every
  // analytics endpoint 404s. The shared predicate is the one `api-auth-guards.ts`
  // gates those endpoints on, `false` included.
  analytics: analyticsIsEnabled,
  'analytics.full': analyticsKeepsEveryEvent,
  decisions: (app) => (app.decisions?.length ?? 0) > 0,
  signatures: (app) => (app.signatures?.length ?? 0) > 0,
  // A page the engine added to run the app (its own sign-in page) is not one it declares.
  pages: (app) => (app.pages ?? []).some((page) => !isEngineBuiltPage(page)),
  components: (app) => (app.components?.length ?? 0) > 0,
  'assets.templates': (app) =>
    (app.assets ?? []).some((entry) => {
      const kind = resolveAssetKind(entry)
      return kind !== undefined && TEMPLATE_ASSET_KINDS.includes(kind)
    }),
  'design.brand': (app) =>
    app.design?.logo !== undefined ||
    app.design?.colorRoles !== undefined ||
    app.design?.imagery !== undefined ||
    app.design?.principles !== undefined ||
    app.design?.zones !== undefined,
  'design.voice': (app) => app.design?.voice !== undefined,
  data: (app) =>
    (app.tables?.length ?? 0) > 0 || (app.forms?.length ?? 0) > 0 || (app.buckets?.length ?? 0) > 0,
}

/**
 * Whether a host app declares a capability.
 *
 * @param app - the app the page is SERVED FOR: the operator's app for a mounted
 *   embedded app, the app itself when it is served standalone.
 * @param scope - what the question is about beyond the app: the table the
 *   gated thing is bound to, if any (see {@link CapabilityScope}). Omitted, the
 *   question is about the whole app.
 */
export const isCapabilityMet = (
  app: App,
  capability: PageCapability,
  scope: CapabilityScope = {}
): boolean => CAPABILITY_PREDICATES[capability](app, scope)

/**
 * Whether every capability a page requires holds for its host app.
 *
 * A page with no `requires` is always served — the key is opt-in, so no
 * existing page changes behaviour.
 *
 * `every` on an empty list is `true`, but the schema already refuses an empty
 * `requires`, so that case cannot reach here from a decoded config.
 *
 * @param app - the app the page is SERVED FOR (see {@link isCapabilityMet}).
 * @param requires - the page's declared requirements, if any.
 */
export const pageRequirementsMet = (
  app: App,
  requires: readonly PageCapability[] | undefined
): boolean => requires === undefined || requires.every((one) => isCapabilityMet(app, one))

/**
 * Drop every page whose requirements the host does not meet.
 *
 * ─── WHY DROPPING, RATHER THAN GATING PER REQUEST ──────────────────────────
 *
 * The property `requires` must have is ABSENCE, not degradation: an unmet page
 * 404s, appears in no sitemap, in no command-palette page list and in no
 * derived navigation — the same state as a page nobody wrote. A per-request
 * check in the route layer would deliver the 404 and none of the rest, leaving
 * the app advertising URLs it refuses to serve.
 *
 * Every predicate reads the decoded config with no I/O, so the decision is a
 * boot-time one and a page cannot appear and disappear between two requests.
 *
 * A sidebar entry whose destination is a dropped page is dropped with it, and
 * a group it leaves empty with that — one declaration decides both the route
 * and the way to it.
 *
 * Returns the SAME object when nothing is dropped, so an app with no `requires`
 * anywhere — which is every app that has not opted in — pays one `every` over
 * its pages and no copy at all.
 *
 * @param app - the app whose pages are being filtered.
 * @param hostApp - the app the requirements are evaluated AGAINST. For a
 *   mounted embedded app that is the OPERATOR's config, which is the fact the
 *   embedded app cannot otherwise reach; for a standalone app it is `app`.
 */
export const prunePagesByRequirements = <T extends App>(app: T, hostApp: App = app): T => {
  const { pages } = app
  if (pages === undefined) return app
  const kept = pages.filter((page) => pageRequirementsMet(hostApp, page.requires))
  if (kept.length === pages.length) return app
  // The way to a page follows the page: a sidebar entry leading to one of the
  // dropped pages goes with it (see `sidebar-requires-service.ts`).
  const dropped = pages
    .filter((page) => !kept.includes(page))
    .flatMap((page) => pageRoutePatterns(page.path))
  return pruneSidebarEntriesToDroppedPages({ ...app, pages: kept }, dropped)
}
