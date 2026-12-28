/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'

/**
 * `POST /api/auth/invite-links` body. Every field is read as it comes and
 * judged by the invite-link rules, which answer each refusal with its own
 * sentence; a body that is not an object, or that holds another name, is
 * refused here.
 */
export const createInviteLinkBodySchema = Schema.Struct({
  role: Schema.optional(Schema.Unknown).annotate({
    description: 'One of the roles a link may grant',
  }),
  expiresIn: Schema.optional(Schema.Unknown).annotate({
    description: 'How long the link lasts, as a number of days such as "7d"; at most maxLifetime',
  }),
  maxUses: Schema.optional(Schema.Unknown).annotate({
    description: 'How many accounts the link may create, from 1 to 1000; omitted, no count',
  }),
  allowedEmailDomains: Schema.optional(Schema.Unknown).annotate({
    description: 'The email domains an address must belong to, on top of the app-wide list',
  }),
}).annotate(strictKeysAnnotation('CreateInviteLinkBody'))

/** One link as its creators see it: never its secret. @public */
export const inviteLinkSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The link id' }),
  role: Schema.String.annotate({ description: 'The role the link grants' }),
  creatorId: Schema.String.annotate({ description: 'The account that created the link' }),
  maxUses: Schema.NullOr(Schema.Finite).annotate({
    description: 'How many accounts the link may create, or null for no count',
  }),
  uses: Schema.Finite.annotate({ description: 'How many accounts the link has created' }),
  allowedEmailDomains: Schema.Array(Schema.String).annotate({
    description: 'The domains an address must belong to; empty for the app-wide rule alone',
  }),
  createdAt: looseIsoDateTime({ description: 'When the link was created' }),
  expiresAt: looseIsoDateTime({ description: 'When the link stops working' }),
}).annotate({ identifier: 'InviteLink' })

/**
 * `201` answer to a link created: the link, and its address. The address
 * carries the secret and is shown this once; no later answer holds it.
 */
export const inviteLinkCreatedSchema = Schema.Struct({
  link: inviteLinkSchema,
  url: Schema.String.annotate({
    description: 'The link to share, on the app origin. Shown once: it is never answered again',
  }),
}).annotate({ identifier: 'InviteLinkCreated' })

/** `GET /api/auth/invite-links` answer: the live links the caller may see. */
export const inviteLinkListSchema = Schema.Struct({
  items: Schema.Array(inviteLinkSchema),
}).annotate({ identifier: 'InviteLinkList' })

/** `DELETE /api/auth/invite-links/{id}` answer. */
export const inviteLinkRevokedSchema = Schema.Struct({
  success: Schema.Literal(true),
}).annotate({ identifier: 'InviteLinkRevoked' })

/**
 * The body posted from a link's page to ask for an invitation: the address
 * to invite. The secret travels in the path, never in the body.
 *
 * @public
 */
export const redeemInviteLinkBodySchema = Schema.Struct({
  email: Schema.optional(Schema.Unknown).annotate({
    description: 'The address the invitation is sent to',
  }),
}).annotate({ identifier: 'RedeemInviteLinkBody' })

/**
 * `202` answer to an invitation asked for through a link: the same whatever
 * the address, whether it has an account, has none, or is already invited.
 */
export const inviteLinkRedeemedSchema = Schema.Struct({
  status: Schema.Literal('sent'),
}).annotate({ identifier: 'InviteLinkRedeemed' })
