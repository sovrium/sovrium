/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `/api/admin/*` half of the API chain — one family, chained in one place.
 *
 * Extracted from the main chain because it is the half that grows: every new
 * operator console read adds a link here and nowhere else. Authorisation for
 * these paths is mounted upstream, in `api-auth-guards.ts`.
 */

import {
  CONFIG_READ_OPERATIONS,
  CONSOLE_READ_OPERATIONS,
  DESIGN_SYSTEM_BUNDLE_READ_OPERATIONS,
  DESIGN_SYSTEM_READ_OPERATIONS,
  DESIGN_SYSTEM_SPECIMEN_SHARE_READ_OPERATIONS,
  DEVELOPER_READ_OPERATIONS,
  RECORD_ACCESS_READ_OPERATIONS,
  RELEASE_READ_OPERATIONS,
  REPORTS_READ_OPERATIONS,
  SCHEMA_READ_OPERATIONS,
  SIGNATURES_READ_OPERATIONS,
  TEMPLATES_READ_OPERATIONS,
} from '@/application/use-cases/admin/admin-read-registry'
import { chainAdminAgentsRoutes } from '@/presentation/api/admin/agents-routes'
import { chainAdminAuditLogRoutes } from '@/presentation/api/admin/audit-log-routes'
import { chainAdminAutomationsRoutes } from '@/presentation/api/admin/automations-routes'
import { chainAdminBucketsRoutes } from '@/presentation/api/admin/buckets-routes'
import { chainAdminConnectionActionRoutes } from '@/presentation/api/admin/connection-action-routes'
import { chainAdminConnectionsRoutes } from '@/presentation/api/admin/connections-routes'
import { chainAdminCustomerOrganizationsRoutes } from '@/presentation/api/admin/customer-organizations-routes'
import { chainAdminDesignSystemBundleRoutes } from '@/presentation/api/admin/design-system-bundle-routes'
import { chainAdminDesignSystemShareRoutes } from '@/presentation/api/admin/design-system-share-routes'
import { chainEmailSuppressionAdminRoutes } from '@/presentation/api/admin/email-suppression-routes'
import { chainAdminFormsRoutes } from '@/presentation/api/admin/forms-routes'
import { chainInboundMailAdminRoutes } from '@/presentation/api/admin/inbound-mail-routes'
import { chainAdminLinksRoutes } from '@/presentation/api/admin/links-routes'
import { chainAdminMcpClientsRoutes } from '@/presentation/api/admin/mcp-clients-routes'
import { chainAdminOrganisationRoutes } from '@/presentation/api/admin/organisation-routes'
import { chainAdminRoutes } from '@/presentation/api/admin/overview-routes'
import { chainAdminReadRoutes } from '@/presentation/api/admin/read-operation-routes'
import { chainAdminUserGroupsRoutes } from '@/presentation/api/admin/user-groups-routes'
import { chainAdminUsersRoutes } from '@/presentation/api/admin/users-routes'
import type { App } from '@/domain/models/app'
import type { Hono } from 'hono'

export const chainAdminApiRoutes = <T extends Hono>(honoWithForms: T, app: App) => {
  // Chain the console overview reads (overview, attention, search, footprint,
  // storage status, tables overview) from the admin read registry, then the
  // transform-cache purge. Auth gating (admin-only) is applied above via authMiddleware →
  // requireAuth → requireAdmin on the matching route paths.
  const honoWithAdmin = chainAdminRoutes(
    chainAdminReadRoutes(honoWithForms, app, [
      ...CONSOLE_READ_OPERATIONS,
      // One record's permissions, admin-equivalent callers only (the read narrows the tier).
      ...RECORD_ACCESS_READ_OPERATIONS,
    ])
  )

  // Chain admin/buckets + admin/audit-log routes (the buckets list and
  // overview). Auth gating (admin + operator tier) is
  // applied above via authMiddleware → requireAuth → requireAdminTier on
  // /api/admin/buckets, /api/admin/buckets/overview, and /api/admin/audit-log.
  // `app` is threaded in so both endpoints enumerate the buckets the config
  // declares (`app.buckets[]`) rather than the single env-resolved backend.
  const honoWithAdminBuckets = chainAdminBucketsRoutes(honoWithAdmin, app)
  // Chain admin/forms routes — list/detail of `app.forms[]`, the form-
  // submissions sub-resource (list, export, detail, bulk) and the analytics.
  // The registry mounts the export BEFORE the `:submissionId` read, so `/submissions/export`
  // is not captured as a submission id.
  const honoWithAdminForms = chainAdminFormsRoutes(honoWithAdminBuckets, app)
  const honoWithAdminAuditLog = chainAdminAuditLogRoutes(honoWithAdminForms, app)

  // Chain the READ-ONLY projections of the running configuration — one family,
  // chained together because they are gated identically and answer the same
  // question at two levels of detail:
  // [internal ref] A1: the App-schema reflection (`/api/admin/config/schema`) and
  //               the declared-env viewer (`/api/admin/env`).
  // [internal ref] A2: the design-system exports (`/api/admin/design-system.json`
  //               and `.md`), both projecting `buildDesignSystem(app)` so the
  //               two formats cannot describe different systems.
  // Auth gating is applied above via authMiddleware → requireAdminTier on each
  // of the four paths.
  // [internal ref] A3: the design-system SHARE endpoints (mint / list / revoke).
  //               Their anonymous counterpart, `GET /s/design-system/{token}`,
  //               is a platform route registered in `server.ts` — these three
  //               are admin-guarded like every other A1/A2 surface, and their
  //               guard is EXPLICIT: `admin-route-guards.ts` lists the
  //               `/api/admin/design-system.*` exports as exact paths with no
  //               wildcard, so `/design-system/shares` inherits nothing.
  //   The SCHEMA reads of the same family: the component-type catalogue and
  //               one type's fields. Same gate and same
  //               explicit-guard requirement — the
  //               `/api/admin/schema/*` namespace is new, so both mirrors of
  //               `admin-route-guards.ts` list it rather than leaving it to the
  //               defense-in-depth catch-all.
  //   The FACET reads of the same family: the operator's own tokens, the prose
  //               they declared, which layers they authored, what their exports
  //               weigh, and where their pages write a type. Same gate; every
  //               one of these is a function of the operator's config rather
  //               than of the build.
  //   The four DEVELOPERS reads — the instance facts, the exposed MCP
  //               tools, and the reflection record + declaration rows. Same A1
  //               gate as their siblings above: each is a function of the
  //               operator's config, and the three console
  //               pages that read them are config rather than builders because
  //               of it.
  // [internal ref] A11: the design-system bundle as one zip — an archive, not a
  //               registry read, so it is chained by hand beside them.
  const honoWithAdminConfigReads = chainAdminDesignSystemBundleRoutes(
    chainAdminDesignSystemShareRoutes(
      // Every read above that is a registry entry — the configuration and
      // release reads, the design-system exports, facets, specimen rows and share
      // list, and the schema reads — is mounted from the admin read registry, one
      // description per read, with its MCP tool and OpenAPI operation derived
      // from the same entry. The share mint and revoke are actions, chained by hand.
      chainAdminReadRoutes(honoWithAdminAuditLog, app, [
        ...RELEASE_READ_OPERATIONS,
        ...CONFIG_READ_OPERATIONS,
        ...DEVELOPER_READ_OPERATIONS,
        ...DESIGN_SYSTEM_READ_OPERATIONS,
        ...DESIGN_SYSTEM_BUNDLE_READ_OPERATIONS,
        ...DESIGN_SYSTEM_SPECIMEN_SHARE_READ_OPERATIONS,
        ...SCHEMA_READ_OPERATIONS,
        // The template catalogue and its read-only preview (rendered, never the raw file).
        ...TEMPLATES_READ_OPERATIONS,
        // The bug report addresses of a failed request and of a run that stopped on a defect.
        ...REPORTS_READ_OPERATIONS,
      ]),
      app
    ),
    app
  )

  // Chain admin/automations routes (overview + runs list/detail). Auth gating
  // is applied above via authMiddleware → requireAdminTier on
  // /api/admin/automations + /api/admin/automations/*.
  // With them, received email exported or erased by its sender's address.
  // And an address put back on a mailing list (the suppression list's lift).
  // And an administrator ending one AI client's connection to one account,
  // the write beside the connected AI clients read mounted above.
  const honoWithAdminAutomations = chainAdminMcpClientsRoutes(
    chainEmailSuppressionAdminRoutes(
      chainInboundMailAdminRoutes(chainAdminAutomationsRoutes(honoWithAdminConfigReads, app), app)
    )
  )

  // Chain admin/users routes (overview tile). Auth gating is applied above
  // via authMiddleware → requireAdminTier on /api/admin/users/overview.
  // The overview reads auth.user + auth.session.
  // The account-groups write (`PUT /api/admin/users/:userId/groups`) rides the
  // `/api/admin/*` tier guard and narrows it to admin-equivalent callers
  // itself; the App names the groups a request may set.
  // The operator export of one person (`GET /api/admin/users/:userId/export`)
  // is chained with the account routes whose program it shares
  // (`auth/admin-user-export-routes.ts`).
  // The customer organisations (`GET /api/admin/organizations`) are gated by
  // the trailing `/api/admin/*` catch-all, in an app that declares them.
  const honoWithAdminUsers = chainAdminCustomerOrganizationsRoutes(
    chainAdminUserGroupsRoutes(chainAdminUsersRoutes(honoWithAdminAutomations, app), app),
    app
  )

  // Chain admin agent-conversation read endpoints:
  // GET /api/admin/agents and /api/admin/agents/:name/conversations[/:id]. Shares
  // the `/api/admin/agents/*` wildcard (authMiddleware → requireAdminTier) with the
  // per-agent metrics endpoint below; the segment-less index is gated by the
  // trailing `/api/admin/*` catch-all. `app` feeds the
  // `isConversationSourceAgent` anti-enum gate.
  const honoWithAdminAgents = chainAdminAgentsRoutes(honoWithAdminUsers, app)

  // Chain admin connection read endpoints:
  // GET /api/admin/connections[/:id]. Reads the RUNTIME DB rows in
  // `system.connections` + the per-connection token summary from
  // `system.connection_tokens` (NOT `app.connections` config). Auth gating is
  // applied above via authMiddleware →
  // requireAdminTier on BOTH the `/api/admin/connections/*` wildcard and the
  // bare `/api/admin/connections` path. The single-segment `/:id` detail route
  // is the connections directory's only per-resource sub-path.
  const honoWithAdminConnections = chainAdminConnectionsRoutes(honoWithAdminAgents, app)

  // Chain admin connection ACTION endpoints: POST /api/admin/connections/:id/authorize, GET .../:name/callback,
  // POST .../:id/disconnect. `app` is threaded in for the by-name
  // OAuth-props resolution (clientId/clientSecret/urls live in `app.connections`
  // config, not the runtime DB row). Auth gating is applied above via
  // authMiddleware → requireAdminTier on the `/api/admin/connections/*` wildcard
  // (admits the admin tier incl. a custom top role; 404s member/anon). The
  // two-segment action paths are distinct from the single-segment `/:id` detail
  // route registered above, so they never shadow it.
  const honoWithAdminConnectionActions = chainAdminConnectionActionRoutes(
    honoWithAdminConnections,
    app
  )

  // Chain the short-link console. The
  // catalog is a UNION of two populations — `app.links[]` entries resolved from
  // the file and `system.links` rows minted at runtime — so `app` is threaded
  // through: a config link reserves its slug against mutation. Auth gating is
  // applied above via authMiddleware → requireAdminTier
  // on BOTH the bare `/api/admin/links` path and the `/api/admin/links/*`
  // wildcard, which the `/:slug/{enable,disable}` state routes need.
  const honoWithAdminLinks = chainAdminLinksRoutes(honoWithAdminConnectionActions, app)

  // Chain the Organisation page's one read:
  // GET /api/admin/organisation/graph, drawn from the configuration the
  // server is running. Auth gating is applied above via
  // authMiddleware → requireAdminTier on `/api/admin/organisation/*` (404s
  // missing-session AND non-admin callers, S1 anti-enumeration).
  const honoWithAdminOrganisation = chainAdminOrganisationRoutes(honoWithAdminLinks, app)

  // Chain the Signatures page's list: GET /api/admin/signatures, one row per
  // signing request, read-only. Auth gating is applied above via authMiddleware →
  // requireAdminTier on `/api/admin/signatures` (404 for anyone else, S1).
  return chainAdminReadRoutes(honoWithAdminOrganisation, app, SIGNATURES_READ_OPERATIONS)
}
