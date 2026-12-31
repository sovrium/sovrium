/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// Users — the account directory, and the invitation lifecycle beside it.
//
// TWO pages, because they answer two questions that must not share a table:
//
//   `/users`              every account this app has, with the account
//                         writes an administrator may make on one.
//   `/users/invitations`  who has been invited and has not accepted yet.
//
// ─── WHY INVITATIONS IS A TAB ──────────────────────────────────────────────
//
// `invite-user` mints the `auth.user` row immediately and only then sends the token, so an
// invited-but-unaccepted person is ALREADY in the directory above. Rendering the pending
// list BESIDE that grid would show the same address twice, in two tables, meaning two
// different things — "this account exists" and "this invitation is outstanding" — with no
// way to tell which row a control belonged to.
//
// A tab strip never shows the two at once: exactly one of the two tables is in the document
// at a time, each under a caption naming which question it answers. And it keeps the
// comparison: an operator asking "did this person accept?" stays on one route, under one
// breadcrumb.
//
// `/users/invitations` IS A ROUTE. It is the same page opened on the other tab, so a
// bookmark or a link into it lands there. It is not a redirect: `redirects[]` is inert under
// the console mount — it decodes, ships inside the preset, and both `/_admin/<from>` and
// `/<from>` answer 404 — so a 301 is not available here.
//
// ─── WHO SEES THE CONTROLS, AND WHICH ROLES THEY OFFER ─────────────────────
//
// The row action column and the Invite affordance are painted only for a caller who is
// admin-EQUIVALENT: every endpoint behind them lives on `/api/auth/admin/*`, which 404s an
// admin-TIER-but-not-equivalent operator, so painting them for an `admin-viewer` would be
// three controls their own backend refuses. `capability` on the action column and
// `visibility.capability` on the button say that — and a MOUNTED page renders session-less,
// so the mount states the caller's POWERS (`callerCapabilities`) rather than handing over
// the session; see `holdsCapability` in `presentation/rendering/visibility-filter.ts` for
// why.
//
// And both role pickers offer `assignableRoleNames(app)` — the built-ins, the
// admin-tier names, and every name the OPERATOR declared. That set is computed
// from the auth config and stored in no table, so a literal list cannot reach it: an app may
// declare roles that share no member with the built-ins. `optionsSource` over `GET
// /api/admin/roles` is what makes the affordance and the write boundary one set, which is
// the only arrangement under which they cannot disagree.
//
// Accounts are OBSERVED and administered here; creating one goes through the
// admin API (Developers → API), which is why there is no create form.

import dashboardDataUsers from './dashboard-data-users.page.json'
import { accountPage } from './users-account'
import type { Page as PageConfig } from '@/domain/models/app'

export default [
  dashboardDataUsers as PageConfig,
  accountPage as PageConfig,
] satisfies readonly PageConfig[]
