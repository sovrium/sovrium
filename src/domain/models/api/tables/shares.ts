/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'

/**
 * Wire contracts of record shares: one record of a table whose
 * `permissions.share` admits the caller, shared at run time with one person or
 * one group of the app.
 *
 * ## Routes
 *
 * - `GET /api/tables/{table}/records/{id}/shares` lists the record's shares.
 * - `POST` on the same path shares it, or changes the level and end of a share
 *   the same recipient already holds.
 * - `DELETE /api/tables/{table}/records/{id}/shares/{shareId}` removes one.
 * - `GET /api/shares` lists the shares naming the caller.
 *
 * ## What a share can never do
 *
 * A share gives at most what its sharer holds on the record, and that is
 * checked again on every request: a sharer who loses access takes the access
 * she gave with her. Every route answers the records not-found 404 to a caller
 * who may not list the record's shares, so no answer tells whether a record,
 * a table's sharing or a share exists.
 */

/** The most live shares one record holds. @public */
export const RECORD_SHARE_MAX_PER_RECORD = 25

/** The most shares one person may make or change in a rolling hour. @public */
export const RECORD_SHARE_MAX_MINTS_PER_HOUR = 30

/** The furthest end date of a share, in days from now. @public */
export const RECORD_SHARE_MAX_DAYS = 366

/** The levels of a share, each including the ones before it. @public */
export const recordShareLevelSchema = Schema.Literals(['view', 'comment', 'edit', 'full']).annotate(
  {
    description:
      "What the recipient may do on the record: `view` reads it; `comment` also reads and adds its comments; `edit` also changes its fields; `full` also shares it further and changes or removes its shares. Never more than the sharer's own access.",
  }
)

export type RecordShareLevel = Schema.Schema.Type<typeof recordShareLevelSchema>

const isoInstantSchema = Schema.String.annotate({
  description: 'An instant in ISO 8601, in UTC.',
  examples: ['2026-12-31T23:00:00.000Z'],
}).pipe(Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)))

/** Who a share names: one account, or one declared group. @public */
export const recordShareRecipientSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('user'),
    email: Schema.String.annotate({ description: "The recipient's email address." }),
    name: Schema.String.annotate({ description: "The recipient's name." }),
  }),
  Schema.Struct({
    kind: Schema.Literal('group'),
    name: Schema.String.annotate({
      description: 'The declared group whose members, as they are at each request, hold the share.',
    }),
  }),
]).annotate({ description: 'The person or group the record is shared with.' })

/** One share, as the record's list answers it. @public */
export const recordShareSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'The share id.' }).pipe(Schema.check(Schema.isGUID())),
  recipient: recordShareRecipientSchema,
  level: recordShareLevelSchema,
  expiresAt: Schema.NullOr(isoInstantSchema).annotate({
    description: 'When the share ends by itself; `null` when it lasts until removed.',
  }),
  sharedBy: Schema.Struct({
    name: Schema.String.annotate({
      description: 'Who made the share, or last changed it; their access caps it.',
    }),
  }),
  createdAt: isoInstantSchema,
  canChange: optionalField(
    Schema.Boolean.annotate({
      description:
        "Whether the caller may change this share's level: true for the person who made or last changed it, and for an admin. Anyone who may list the shares may still remove it.",
    })
  ),
}).annotate({ title: 'Record Share' })

export type RecordShare = Schema.Schema.Type<typeof recordShareSchema>

/** `GET /api/tables/{table}/records/{id}/shares`. @public */
export const recordShareListResponseSchema = Schema.Struct({
  shares: Schema.Array(recordShareSchema).annotate({
    description: "The record's live shares, newest first.",
  }),
  canShare: Schema.Boolean.annotate({
    description: 'Whether the caller may share the record further.',
  }),
  maxLevel: optionalField(
    recordShareLevelSchema.annotate({
      description:
        'The highest level the caller may give on this record now, capped by her own access: the Share dialog offers no level above it.',
    })
  ),
})

/** `POST /api/tables/{table}/records/{id}/shares`: exactly one of `email` and `group`. @public */
export const createRecordShareRequestSchema = Schema.Struct({
  email: optionalField(
    Schema.String.annotate({
      description: 'The address of an account of this app, matched without regard to case.',
    }).pipe(Schema.check(Schema.isMinLength(3), Schema.isMaxLength(320)))
  ),
  group: optionalField(
    Schema.String.annotate({ description: 'The name of a declared group.' }).pipe(
      Schema.check(Schema.isMinLength(1))
    )
  ),
  level: recordShareLevelSchema,
  expiresAt: optionalField(isoInstantSchema),
  notify: optionalField(
    Schema.Boolean.annotate({
      description: 'Mail a person recipient that the record was shared (default: true).',
    })
  ),
  page: optionalField(
    Schema.String.annotate({
      description:
        'The page the share was made from, linked in the mail with the record opened. Ignored unless it is a declared page path without parameters.',
    }).pipe(Schema.check(Schema.isPattern(/^\//)))
  ),
}).annotate(strictKeysAnnotation('CreateRecordShareRequest'))

export type CreateRecordShareRequest = Schema.Schema.Type<typeof createRecordShareRequestSchema>

/** The answer to a share made (201) or changed (200). @public */
export const recordShareResponseSchema = Schema.Struct({ share: recordShareSchema })

/** One share naming the caller, as `GET /api/shares` lists it. @public */
export const receivedRecordShareSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table of the shared record.' }),
  recordId: Schema.String.annotate({ description: 'The shared record id.' }),
  label: Schema.String.annotate({
    description:
      "The record's label: its first single-line-text field both people may read, else a generic word.",
  }),
  level: recordShareLevelSchema,
  sharedBy: Schema.Struct({ name: Schema.String }),
  expiresAt: Schema.NullOr(isoInstantSchema),
})

/** `GET /api/shares`. @public */
export const receivedRecordShareListResponseSchema = Schema.Struct({
  shares: Schema.Array(receivedRecordShareSchema).annotate({
    description: 'The live shares naming the caller, as a person or through a group.',
  }),
})

/** The refusals of a share, each answered 400 except the two noted. @public */
export const recordShareErrorCodeSchema = Schema.Literals([
  'share_recipient_unknown',
  'share_recipient_self',
  'share_level_too_high',
  'share_expiry_invalid',
  'share_limit_reached',
]).annotate({
  description:
    'Why a share was refused. `share_limit_reached` is answered 409; past the hourly ceiling the answer is 429.',
})
