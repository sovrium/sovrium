/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { email, looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { transformed } from '@/domain/kernel/config-parsing/transform'
import { isIssuedAvatarUrl } from '@/domain/models/app/auth/avatar-url'
import { accountExportInboundEmailsField } from '../../automations/ingest/inbound-email'
import { timestampSchema } from '../../common'
import { signatureIdentitySchema } from '../../signatures/common'
import { viewStateSchema } from '../../tables/view-state'
import {
  accountExportAccessRequestsField,
  accountExportAiFactSchema,
  accountExportAiMemberUsageSchema,
  accountExportApprovalAnswersField,
  accountExportConnectedAppsField,
  accountExportEngineSectionFields,
  accountExportFormClockSchema,
  accountExportHeldElsewhereField,
  accountExportNotificationPreferenceSchema,
  accountExportNotificationSchema,
  accountExportReadStateSchema,
  accountExportRecordSharesField,
} from './export'

/**
 * Account self-service & GDPR API schemas
 *
 * Zod schemas for the authenticated account endpoints:
 * - `GET  /api/account/export` — GDPR Art. 15 (access) + Art. 20 (portability)
 * - `POST /api/account/delete` — GDPR Art. 17 (erasure)
 *
 * Both endpoints operate only on the authenticated caller. There is no
 * client-supplied user id, so cross-account access is impossible by
 * construction (anti-enumeration).
 */

// ============================================================================
// Account Export Schemas
// ============================================================================

/**
 * Account export — profile section
 *
 * The caller's `auth.user` row. Secret material is never present on this row.
 */
export const accountExportProfileSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Unique user identifier' }),
    email: Schema.NullOr(email({ description: 'Email address, or null when there is none' })),
    name: Schema.NullOr(Schema.String.annotate({ description: 'User display name' })),
    image: transformed(Schema.NullOr(Schema.String), Schema.NullOr(Schema.String), (value) =>
      // `null` is this field's wire contract (`Schema.NullOr` above);
      // `undefined` would drop the key from the JSON export entirely.
      // eslint-disable-next-line unicorn/no-null -- `null` is this field's wire contract, as the note above says
      isIssuedAvatarUrl(value) ? value : null
    ).annotate({ description: 'User avatar URL: a root-relative bucket object, or null' }),
    emailVerified: Schema.Boolean.annotate({
      description: 'Whether the email address is verified',
    }),
    role: Schema.Literals(['admin', 'member', 'viewer']).annotate({ description: 'User role' }),
    // The caller's own interface-language preference — an engine-owned column on
    // `auth.user`, declared through Better Auth's `user.additionalFields` rather
    // than as an app config option, so it exists for every auth-enabled app and
    // is hard-deleted with the subject's row.
    //
    // It belongs on the export because this section IS the caller's `auth.user`
    // row, and the access right covers the row rather than a chosen subset of
    // it. Note that the erasure/export coverage map is keyed by TABLE and
    // already reads `auth.user` as exported, so a new column cannot grow that
    // map — the reason to declare the field here is completeness, not the gate.
    //
    // REQUIRED and nullable, like `name` and `image` beside it.
    language: Schema.NullOr(
      Schema.String.annotate({
        description:
          "The user's interface-language preference (a code or locale the app declares), or null",
      })
    ),
    // The two operator-email preferences — engine-owned `auth.user` columns,
    // `NOT NULL DEFAULT true`, exported for the reason `language` is: this
    // section IS the caller's row. Required, because `buildExportPayload`
    // always writes them.
    notifyAutomationAlerts: Schema.Boolean.annotate({
      description: 'Whether this account receives automation-failure emails',
    }),
    notifyWeeklyDigest: Schema.Boolean.annotate({
      description: 'Whether this account receives the weekly summary email',
    }),
    // The values an administrator set on the account (`auth.attributes`):
    // personal data on the caller's row, so the access right covers them.
    attributes: Schema.optional(
      Schema.Record(
        Schema.String,
        Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])
      ).annotate({
        description: 'The values an administrator set on this account, by attribute name',
      })
    ),
    // A number confirmed by a texted code: personal data on the caller's row.
    phoneNumber: Schema.optional(
      Schema.String.annotate({ description: 'The phone number confirmed on this account' })
    ),
    walletAddresses: Schema.optional(
      Schema.Array(
        Schema.Struct({
          chain: Schema.Literals(['ethereum', 'solana']).annotate({ description: 'The chain' }),
          address: Schema.String.annotate({ description: 'Lower-case hex, or base58 for Solana' }),
        })
      ).annotate({ description: 'The wallet addresses this account signs in with' })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'AccountExportProfile' })

/**
 * Account export — session section
 *
 * One entry per `auth.session` row belonging to the caller. The session token
 * is deliberately omitted — it is a live credential, not export-relevant data.
 */
export const accountExportSessionSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Session identifier' }),
    userId: Schema.String.annotate({ description: 'User ID this session belongs to' }),
    expiresAt: looseIsoDateTime({ description: 'ISO 8601 session expiration timestamp' }),
    ipAddress: Schema.NullOr(
      Schema.String.annotate({ description: 'IP address the session was created from' })
    ),
    userAgent: Schema.NullOr(
      Schema.String.annotate({ description: 'User agent string of the session client' })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'AccountExportSession' })

/**
 * Account export — linked-account section
 *
 * One entry per `auth.account` row (OAuth providers and the email/password
 * credential record). Secret material (`password`, `accessToken`,
 * `refreshToken`, `idToken`) is deliberately OMITTED — exporting credentials is
 * a security risk and is not required by GDPR Art. 15.
 */
export const accountExportLinkedAccountSchema = Schema.Struct({
  ...Schema.Struct({
    id: Schema.String.annotate({ description: 'Linked account identifier' }),
    userId: Schema.String.annotate({ description: 'User ID this linked account belongs to' }),
    providerId: Schema.String.annotate({
      description: 'Authentication provider identifier (e.g. "credential", "google")',
    }),
    accountId: Schema.String.annotate({ description: 'Provider-scoped account identifier' }),
    scope: Schema.NullOr(
      Schema.String.annotate({ description: 'OAuth scopes granted, if applicable' })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'AccountExportLinkedAccount' })

/**
 * Account export — authored-record section
 *
 * One entry per table record across the app where `created_by` equals the
 * caller. Satisfies the GDPR Art. 20 portability requirement for
 * user-generated content.
 */
export const accountExportRecordSchema = Schema.Struct({
  ...Schema.Struct({
    tableSlug: Schema.String.annotate({ description: 'Slug of the table the record belongs to' }),
    recordId: Schema.String.annotate({ description: 'Record identifier' }),
    fields: Schema.Record(Schema.String, Schema.Unknown).annotate({
      description: 'Record field values keyed by field name',
    }),
    proposals: optionalField(
      Schema.Record(Schema.String, Schema.String).annotate({
        description:
          'The waiting proposals of the record’s reviewed AI fields, as text keyed by field name, for the fields the caller may read with every one of their source fields. Omitted when there is none',
      })
    ),
  }).fields,
  ...timestampSchema.fields,
}).annotate({ identifier: 'AccountExportRecord' })

/**
 * Account export — form-submission section
 *
 * One entry per `system.form_submissions` row whose `submitter_user_id` equals
 * the caller. Submissions made anonymously (no `submitter_user_id`) belong to
 * nobody and are never attributed to an exporting user.
 *
 * `submitter_ip_hash` is deliberately OMITTED. Sovrium never holds the
 * submitter's IP: it is hashed at the route boundary and the raw address never
 * reaches the application layer, so there is no address to disclose — only a
 * digest of one. That digest is stable — the salt is derived from the install's
 * root secret, so the same address hashes identically across restarts — but it
 * remains an opaque, install-scoped correlation token: the salt never leaves
 * the install, so the value is meaningless anywhere else and cannot be reversed
 * to an address. It is therefore neither intelligible under Art. 15 nor portable
 * under Art. 20. Where an IP IS retained in clear, the
 * export already surfaces it (`sessions[].ipAddress`).
 */
export const accountExportFormSubmissionSchema = Schema.Struct({
  submissionId: Schema.String.annotate({ description: 'Ledger row identifier of the submission' }),
  formName: Schema.NullOr(
    Schema.String.annotate({
      description:
        'Name of the submitted form. Nullable because the ledger also stores share-link submissions, which carry no form name',
    })
  ),
  status: Schema.NullOr(
    Schema.String.annotate({ description: 'Lifecycle status of the submission (e.g. "received")' })
  ),
  data: Schema.Record(Schema.String, Schema.Unknown).annotate({
    description: 'The values the caller actually submitted, keyed by field name',
  }),
  userAgent: Schema.NullOr(
    Schema.String.annotate({
      description: 'User agent string the submission was sent with, when recorded',
    })
  ),
  submittedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the submission was received' }),
}).annotate({ identifier: 'AccountExportFormSubmission' })

/**
 * Account export — one audit-log entry the caller made
 *
 * One `audit_log` row whose actor is the caller: what they did, when, to what,
 * and with what outcome. Nothing else. The row's `metadata` is left out because
 * emitters write free-form metadata and some of it describes somebody else (a
 * role change carries the target's previous and new role); the transport and
 * the actor block are left out because the actor is the caller. Entries in
 * which the caller is only the resource acted upon (their role was changed,
 * they were banned) are an admin's act and are not listed.
 */
export const accountExportAuditEntrySchema = Schema.Struct({
  action: Schema.String.annotate({
    description: 'What the caller did, as an audit action name (e.g. "user.role.changed")',
  }),
  occurredAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the act was recorded' }),
  resourceType: Schema.String.annotate({
    description: 'Kind of thing the act was done to (e.g. "user", "account")',
  }),
  resourceId: Schema.String.annotate({
    description: 'Identifier of the thing the act was done to',
  }),
  result: Schema.String.annotate({
    description: 'Outcome the audit trail recorded for the act (e.g. "success")',
  }),
}).annotate({ identifier: 'AccountExportAuditEntry' })

/**
 * Account export — one file the caller attached to a chat
 *
 * One `system.ai_chat_attachments` row the caller uploaded: its name, size,
 * type, and the conversation it was sent in (`null` when it was never sent).
 * The bytes are not inlined; the caller downloads each file from
 * `GET /api/ai/chat/attachments/{id}` while it exists.
 */
export const accountExportChatAttachmentSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Attachment identifier' }),
  name: Schema.String.annotate({ description: 'The file name as uploaded' }),
  size: Schema.Int.annotate({ description: 'Size of the file in bytes' }),
  mimeType: Schema.String.annotate({ description: 'The media type read from the file content' }),
  sessionId: Schema.NullOr(
    Schema.String.annotate({ description: 'The conversation the file was sent in' })
  ),
  uploadedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the file was uploaded' }),
}).annotate({ identifier: 'AccountExportChatAttachment' })

/**
 * Account export — one tool call an assistant turn asked for, by reference
 *
 * The call's correlation id and the tool's name. Its arguments are left out:
 * the model wrote them from the conversation, and they routinely name the
 * people and rows the caller asked about, which are somebody else's data. The
 * caller's own words are already in the message `content` they typed.
 */
export const accountExportAiToolCallRefSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Correlation id the model gave the tool call' }),
  name: Schema.String.annotate({ description: 'Name of the tool the assistant asked to run' }),
}).annotate({ identifier: 'AccountExportAiToolCallRef' })

/**
 * Account export — one message of one of the caller's AI conversations
 *
 * A `system.ai_messages` row, in the order it was written. The text is
 * exported verbatim, whoever wrote it: what the caller typed and what the
 * assistant answered them are both part of the conversation they had.
 */
export const accountExportAiMessageSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Message identifier' }),
  role: Schema.String.annotate({
    description: 'Who wrote the message: `user`, `assistant`, or `tool`',
  }),
  content: Schema.String.annotate({
    description: 'The message text, verbatim. Empty for a turn that only called tools',
  }),
  status: Schema.String.annotate({
    description:
      '`complete`, or `incomplete` for an answer whose stream was interrupted before it finished',
  }),
  model: Schema.NullOr(
    Schema.String.annotate({ description: 'The model that wrote an assistant message' })
  ),
  toolCalls: Schema.NullOr(
    Schema.Array(accountExportAiToolCallRefSchema).annotate({
      description:
        'The tools an assistant turn asked to run, by name, with arguments and results left out',
    })
  ),
  sentAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the message was recorded' }),
}).annotate({ identifier: 'AccountExportAiMessage' })

/**
 * Account export — one AI conversation the caller held
 *
 * A `system.ai_conversations` row whose `user_id` is the caller, with every
 * message in it, oldest first. The files sent in it are listed by id in
 * `attachmentIds`; each one is described in the export's `aiChatAttachments`.
 * The row's `metadata` is the store's own bookkeeping and is left out.
 */
export const accountExportAiConversationSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Conversation identifier' }),
  sessionId: Schema.NullOr(
    Schema.String.annotate({ description: 'The session key the chat used for this conversation' })
  ),
  agentName: Schema.NullOr(
    Schema.String.annotate({
      description: 'The agent the caller talked to, when one drove the chat',
    })
  ),
  title: Schema.NullOr(Schema.String.annotate({ description: 'The conversation title' })),
  startedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the conversation was opened' }),
  lastActivityAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp of the last message in the conversation',
  }),
  attachmentIds: Schema.Array(Schema.String).annotate({
    description: 'Ids of the files sent in this conversation, as listed in `aiChatAttachments`',
  }),
  messages: Schema.Array(accountExportAiMessageSchema).annotate({
    description: 'Every message of the conversation, oldest first',
  }),
}).annotate({ identifier: 'AccountExportAiConversation' })

/**
 * Account export — one entry of the AI activity feed that names the caller
 *
 * A `system.ai_activity_logs` row that names the caller — as its actor, by user
 * id or by address, or as the person an agent acted for (`user_email`): the
 * same rows erasure deletes. The caller's id and address are left out, since
 * every listed row names them; when an agent acted, its name is kept so the
 * caller can tell who did it. The projection is explicit: a column
 * the feed gains later reaches the export only when it is added here, so a new
 * column never breaks the export and never leaks into it unreviewed.
 */
export const accountExportAiActivityEntrySchema = Schema.Struct({
  action: Schema.String.annotate({
    description: 'What happened, as an activity action name (e.g. "ai.chat.message")',
  }),
  targetTable: Schema.NullOr(
    Schema.String.annotate({ description: 'The table the action touched, when it touched one' })
  ),
  agentName: Schema.NullOr(
    Schema.String.annotate({
      description:
        "The agent that acted on the caller's behalf, or null when the caller acted themselves",
    })
  ),
  surface: optionalField(
    Schema.NullOr(
      Schema.String.annotate({
        description:
          'Where the agent ran (a chat, an automation, a schedule), when the feed recorded it',
      })
    )
  ),
  occurredAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the entry was recorded' }),
}).annotate({ identifier: 'AccountExportAiActivityEntry' })

/**
 * Account export — one AI tool call the caller made
 *
 * A `system.ai_tool_calls` row recorded under the caller's user id. What ran,
 * when, through which door and how it ended — not what it carried. `input`,
 * `output` and the error text are left out: they hold the record payloads the
 * tool read or wrote, which belong to the people those records describe, and
 * a copy frozen at call time would hand the caller rows their role may no
 * longer let them read. The records themselves stay reachable, under today's
 * permissions, through the records API.
 */
export const accountExportAiToolCallSchema = Schema.Struct({
  id: Schema.String.annotate({ description: 'Tool-call identifier' }),
  toolName: Schema.String.annotate({ description: 'Name of the tool that ran' }),
  callerRole: Schema.String.annotate({ description: 'The role the caller held when it ran' }),
  transport: Schema.String.annotate({ description: 'How the call arrived (e.g. "http")' }),
  sessionId: Schema.NullOr(
    Schema.String.annotate({ description: 'The client session the call belonged to' })
  ),
  outcome: Schema.Literals(['success', 'error']).annotate({
    description: '`error` when the tool answered with an error, `success` otherwise',
  }),
  errorCode: Schema.NullOr(
    Schema.Int.annotate({ description: 'The error code of a failed call, or null' })
  ),
  latencyMs: Schema.Int.annotate({ description: 'How long the call took, in milliseconds' }),
  calledAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the call was recorded' }),
}).annotate({ identifier: 'AccountExportAiToolCall' })

/**
 * Account export — one entity the caller keeps among her favorites
 *
 * A `system.user_favorites` row of the caller that she has not removed: what
 * she starred, as she starred it. `entityType` and `entityId` are the values
 * her own request sent, and `tableName` the table she named for a record (null
 * for a page). Nothing about the entity itself is copied: a starred record is
 * read, under today's permissions, through the records API.
 */
export const accountExportFavoriteSchema = Schema.Struct({
  entityType: Schema.Literals(['record', 'page']).annotate({
    description: 'What the favorite points at: a `record` of a table, or a `page`',
  }),
  tableName: Schema.NullOr(
    Schema.String.annotate({
      description: 'The table the record belongs to, or null for a page',
    })
  ),
  entityId: Schema.String.annotate({
    description: 'Identifier of the record, or path of the page',
  }),
  createdAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp the entity was added to the favorites',
  }),
}).annotate({ identifier: 'AccountExportFavorite' })

/**
 * Account export — one entity the caller opened recently
 *
 * A `system.user_recent_items` row of the caller: the same three values as a
 * favorite, with the moment she last opened it.
 */
export const accountExportRecentItemSchema = Schema.Struct({
  entityType: Schema.Literals(['record', 'page']).annotate({
    description: 'What was opened: a `record` of a table, or a `page`',
  }),
  tableName: Schema.NullOr(
    Schema.String.annotate({
      description: 'The table the record belongs to, or null for a page',
    })
  ),
  entityId: Schema.String.annotate({
    description: 'Identifier of the record, or path of the page',
  }),
  viewedAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp the entity was last opened',
  }),
}).annotate({ identifier: 'AccountExportRecentItem' })

/** Account export — one grid arrangement the caller keeps (a `system.user_view_state` row). */
export const accountExportViewStateSchema = Schema.Struct({
  key: Schema.String.annotate({
    description: 'The grid: its page path and id, `<page path>#<grid id>`',
  }),
  state: viewStateSchema,
  updatedAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp the arrangement was last stored',
  }),
}).annotate({ identifier: 'AccountExportViewState' })

/**
 * Account export — one mailing list the caller's address is suppressed from
 *
 * A `system.email_suppressions` row keyed by the caller's address (compared
 * without case): which category she left, or `null` when the address is
 * suppressed from every category, and why. The address itself is the
 * profile's, so it is not repeated.
 */
export const accountExportEmailSuppressionSchema = Schema.Struct({
  category: Schema.NullOr(
    Schema.String.annotate({
      description: 'The mailing-list category left, or null when every category is suppressed',
    })
  ),
  reason: Schema.Literals(['unsubscribe', 'bounce', 'complaint']).annotate({
    description:
      'Why the address is suppressed: she unsubscribed, a message to it bounced, or she reported one as spam',
  }),
  createdAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp the address was suppressed',
  }),
}).annotate({ identifier: 'AccountExportEmailSuppression' })

/**
 * Account export — one signature the caller gave
 *
 * Every signature given from her account: as a signer of a signing flow whose
 * invitation reached her account, or on a record she signed while signed in.
 * What she signed and how, and the contact details the evidence keeps of her,
 * in clear: they are hers. Nothing of another signer of the same request.
 */
export const accountExportSignatureSchema = Schema.Struct({
  requestId: Schema.String.annotate({
    description: 'The signing request the signature belongs to',
  }),
  flow: optionalField(
    Schema.String.annotate({
      description: 'The signing flow, absent for a signature given on a record outside any flow',
    })
  ),
  signer: optionalField(
    Schema.String.annotate({
      description: 'Her role in the flow (the signer name), absent outside any flow',
    })
  ),
  table: Schema.String.annotate({ description: 'The table of the signed record' }),
  recordId: Schema.String.annotate({ description: 'The signed record' }),
  field: optionalField(
    Schema.String.annotate({ description: 'The signature field her signature filled' })
  ),
  signedAt: looseIsoDateTime({
    description: 'ISO 8601 instant she signed, as the server stamped it',
  }),
  method: Schema.String.annotate({ description: 'How she signed: drawn or typed' }),
  statement: Schema.String.annotate({
    description: 'The statement she agreed to, as it was frozen',
  }),
  identity: signatureIdentitySchema,
  contact: Schema.Struct({
    name: optionalField(Schema.String.annotate({ description: 'Her name as she signed' })),
    email: optionalField(
      Schema.String.annotate({ description: 'Her address as the evidence keeps it' })
    ),
    phone: optionalField(
      Schema.String.annotate({ description: 'Her phone as the evidence keeps it' })
    ),
  }).annotate({
    description: 'The contact details the evidence keeps of her; empty once she was erased',
  }),
}).annotate({ identifier: 'AccountExportSignature' })

/**
 * Account export response schema
 *
 * The complete personal-data footprint of the authenticated caller, returned by
 * `GET /api/account/export`. A single machine-readable JSON document covering
 * GDPR Art. 15 (right of access) and Art. 20 (right to data portability).
 */
export const accountExportResponseSchema = Schema.Struct({
  exportedAt: looseIsoDateTime({ description: 'ISO 8601 timestamp the export was generated' }),
  format: Schema.Literal('json').annotate({
    description: 'Export payload format (future-proofs other formats)',
  }),
  schemaVersion: Schema.Literal('1.0').annotate({ description: 'Export payload contract version' }),
  profile: accountExportProfileSchema.annotate({
    description: "The caller's profile (auth.user row)",
  }),
  sessions: Schema.Array(accountExportSessionSchema).annotate({
    description: "The caller's authentication sessions",
  }),
  accounts: Schema.Array(accountExportLinkedAccountSchema).annotate({
    description: "The caller's linked accounts, with all secret material omitted",
  }),
  authoredRecords: Schema.Array(accountExportRecordSchema).annotate({
    description:
      "Every table record that is the caller's: one she created, or one a person field she cannot be removed from names her in",
  }),
  formSubmissions: Schema.Array(accountExportFormSubmissionSchema).annotate({
    description: 'Every form submission the caller made (submitter_user_id = caller)',
  }),
  auditTrail: Schema.Array(accountExportAuditEntrySchema).annotate({
    description:
      'Every admin audit-log entry the caller made, newest first: the acts only, without their metadata. Empty for an account that never performed an audited act.',
  }),
  aiChatAttachments: Schema.Array(accountExportChatAttachmentSchema).annotate({
    description: 'Every file the caller attached to a chat, oldest first',
  }),
  inboundEmails: accountExportInboundEmailsField,
  aiConversations: Schema.Array(accountExportAiConversationSchema).annotate({
    description: 'Every AI conversation the caller held, with its messages, newest first',
  }),
  aiFacts: Schema.Array(accountExportAiFactSchema).annotate({
    description: 'Every fact an agent remembers about the caller, newest first',
  }),
  aiMemberUsage: Schema.Array(accountExportAiMemberUsageSchema).annotate({
    description: 'What the caller spent with each agent in each allowance period, newest first',
  }),
  aiActivity: Schema.Array(accountExportAiActivityEntrySchema).annotate({
    description:
      'Every AI activity-feed entry naming the caller, as its actor or as the person an agent acted for, newest first',
  }),
  aiToolCalls: Schema.Array(accountExportAiToolCallSchema).annotate({
    description: 'Every AI tool call the caller made, newest first, without what it read or wrote',
  }),
  // REQUIRED, like every section above. They were declared optional while the
  // export did not write them, so the published contract would not promise a
  // section the binary did not return; the reads that fill them and this
  // tightening landed together.
  favorites: Schema.Array(accountExportFavoriteSchema).annotate({
    description: 'Every record or page the caller keeps among her favorites, newest first',
  }),
  recentItems: Schema.Array(accountExportRecentItemSchema).annotate({
    description: 'Every record or page the caller opened recently, most recent first',
  }),
  viewStates: Schema.Array(accountExportViewStateSchema).annotate({
    description: 'Every grid arrangement the caller keeps, one per grid',
  }),
  readState: Schema.Array(accountExportReadStateSchema).annotate({
    description: 'How far the caller has read each parent record that keeps read state',
  }),
  formClocks: Schema.Array(accountExportFormClockSchema).annotate({
    description: 'When the caller first opened each timed form she has not sent yet',
  }),
  presence: Schema.Struct({
    lastSeen: Schema.NullOr(
      looseIsoDateTime({ description: 'When her last realtime connection closed' })
    ).annotate({ description: 'When she was last seen, or null' }),
  }).annotate({ description: 'The presence the app keeps about the caller' }),
  notifications: Schema.Array(accountExportNotificationSchema).annotate({
    description: 'Every notification the caller received and still has, newest first',
  }),
  notificationPreferences: Schema.Array(accountExportNotificationPreferenceSchema).annotate({
    description: 'The notification channels the caller chose, per kind she changed',
  }),
  emailSuppressions: Schema.Array(accountExportEmailSuppressionSchema).annotate({
    description:
      "The mailing-list categories the caller's address is suppressed from, and why, newest first",
  }),
  signatures: Schema.Array(accountExportSignatureSchema).annotate({
    description: 'Every signature the caller gave from her account, oldest first',
  }),
  accessRequests: accountExportAccessRequestsField,
  approvalAnswers: accountExportApprovalAnswersField,
  heldElsewhere: accountExportHeldElsewhereField,
  recordShares: accountExportRecordSharesField,
  connectedApps: accountExportConnectedAppsField,
  // Her organisation, groups, invitations, OAuth clients, changes, comments, files and grants.
  ...accountExportEngineSectionFields,
  availableWithPasskey: Schema.optional(
    Schema.Array(Schema.Literals(['aiConversations', 'aiFacts'])).annotate({
      description:
        'The sections this export may leave something out of, which an export from a session opened with a passkey carries whole. Absent from a complete export.',
    })
  ),
}).annotate({ identifier: 'AccountExportResponse' })

// ============================================================================
// TypeScript Types
// ============================================================================

export type AccountExportProfile = typeof accountExportProfileSchema.Type
export type AccountExportSession = typeof accountExportSessionSchema.Type
export type AccountExportLinkedAccount = typeof accountExportLinkedAccountSchema.Type
export type AccountExportRecord = typeof accountExportRecordSchema.Type
export type AccountExportFormSubmission = typeof accountExportFormSubmissionSchema.Type
export type AccountExportResponse = typeof accountExportResponseSchema.Type
/**
 * `POST /api/account/avatar` (HTTP 201): the caller's profile image, set.
 */
export const accountAvatarResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'The image was stored and set' }),
  image: Schema.String.annotate({ description: "The address of the caller's new profile image" }),
})

/** @public */
export type AccountAvatarResponse = typeof accountAvatarResponseSchema.Type

/**
 * `POST /api/account/retention-due`: the activity-log rows the sweep deleted.
 */
export const activityRetentionResponseSchema = Schema.Struct({
  status: Schema.Literal('ok').annotate({ description: 'The sweep finished' }),
  deletedCount: Schema.Int.annotate({ description: 'How many rows the sweep deleted' }).pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0))
  ),
})

export * from './deletion'
export * from './lists'

export type AccountExportSignature = typeof accountExportSignatureSchema.Type
