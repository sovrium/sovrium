/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/mcp/clients` — the AI clients people have
 * connected to their accounts, as rows the console's MCP page lists — and for
 * `POST /api/admin/mcp/clients/:id/disconnect`, which ends one of them.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/developer-docs.md
 *
 * ─── ONE ROW PER GRANT ─────────────────────────────────────────────────────
 *
 * A grant is what a person gives on the consent screen: one account, one
 * client. Two people connecting Claude are two rows; one person connecting
 * Claude twice is still one row, connected at the first Allow and last active
 * at the newest token. The person-side "Connected apps" page reads the same
 * grant rows for one account, and this row is that row's client fields plus the
 * account, under the same names, so the two reads can never disagree about
 * whether a client is connected. The person-side row's `role` and `tables` are
 * not repeated here: they cost a tool judgement per row, and the operator's
 * question is who connected what.
 *
 * ─── WHAT IS NOT PUBLISHED ─────────────────────────────────────────────────
 *
 * No token, no client secret, no client id and no scope. The operator needs to
 * know who connected what and when, and to end it; none of those helps with
 * either, and a scope list would invite reading access into it, which MCP
 * decides by the account's role instead. A registered client shows the origin
 * of its first redirect address, unverified, as the consent screen does. What
 * the client may do (`access`, read only or read and change) is published as
 * the person chose it; the operator cannot change it, only end the grant.
 *
 * ─── WHO VOUCHES FOR THE CLIENT ────────────────────────────────────────────
 *
 * `identifiedBy` is the host of a client identified by its metadata document,
 * the only thing such a document proves. A client registered through the
 * registration endpoint has none. The console words both cases; it never
 * reads either as "verified".
 *
 * ─── AUTHORISATION ──────────────────────────────────────────────────────────
 *
 * Admin only. Any other caller, signed in or not, gets 404 on both routes, as
 * on every console read (rule S1). An id no grant holds is 404 too.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { connectionAccessSchema } from '@/domain/models/api/auth/connected-apps/connected-apps'

export const connectedAiClientAccountSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The account that gave the grant.' }),
  name: Schema.String.annotate({ description: "The account's display name." }),
  email: Schema.String.annotate({ description: "The account's email address." }),
}).annotate({ identifier: 'ConnectedAiClientAccount' })

export const connectedAiClientSchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      'The grant: one account and one client, unique on the instance. The id the disconnect route takes. Never the client id, which for a client identified by its metadata document is an address.',
  }),
  name: Schema.NullOr(Schema.String).annotate({
    description:
      'The name the client gives itself, in its metadata document or its registration. Null when it gives none.',
    examples: ['Claude'],
  }),
  identifiedBy: Schema.NullOr(Schema.String).annotate({
    description:
      'For a client identified by its metadata document, the host that serves the document; null for a registered client. It proves only that this host serves the document, never that anyone checked the client.',
    examples: ['claude.ai'],
  }),
  redirectOrigin: Schema.NullOr(Schema.String).annotate({
    description:
      'For a registered client, the origin of its first registered redirect address, which nobody verified; null for a client identified by its metadata document.',
    examples: ['http://localhost:33418'],
  }),
  account: connectedAiClientAccountSchema,
  connectedAt: looseIsoDateTime({
    description: 'When the account first allowed this client on the consent screen.',
  }),
  lastActiveAt: Schema.NullOr(looseIsoDateTime()).annotate({
    description:
      'When the client last obtained access for this account, through its sign-in or a token refresh. Null when unknown.',
  }),
  access: connectionAccessSchema.annotate({
    description:
      'What the client may do as the account, as the person chose it: `read` or `full`. Shown to the operator, never changed by the operator.',
  }),
}).annotate({ identifier: 'ConnectedAiClient' })

export type ConnectedAiClient = typeof connectedAiClientSchema.Type

export const connectedAiClientsResponseSchema = Schema.Struct({
  clients: Schema.Array(connectedAiClientSchema).annotate({
    description:
      'Every grant on this instance, most recently used first, then most recently connected. Empty when nobody has connected an AI client, which is a fact, not an error.',
  }),
  total: Schema.Finite.annotate({
    description: 'How many grants the list holds. The page gates its empty state on it.',
  }),
}).annotate({ identifier: 'ConnectedAiClientsResponse' })

export type ConnectedAiClientsResponse = typeof connectedAiClientsResponseSchema.Type

export const disconnectAiClientResponseSchema = Schema.Struct({
  disconnected: Schema.Literal(true).annotate({
    description:
      'The grant is ended: the client can no longer refresh, and its current access token is refused on its next request.',
  }),
}).annotate({ identifier: 'DisconnectAiClientResponse' })

export type DisconnectAiClientResponse = typeof disconnectAiClientResponseSchema.Type
