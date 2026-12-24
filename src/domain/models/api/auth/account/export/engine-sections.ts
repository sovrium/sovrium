/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * The sections of the account export drawn from the engine's own tables: her
 * place in the organisation and its groups, the invitations she sent or that
 * were addressed to her, the OAuth clients she registered, the changes she
 * made to records, the comments she wrote and read, the files she uploaded and
 * the access grants she holds. Each lists only her rows, and none names
 * another person: not who invited her, not who granted her access, not the
 * other members of a group. Erasing her account deletes every row they list.
 */

const at = (description: string) => looseIsoDateTime({ description })
const nullableAt = (description: string) =>
  Schema.NullOr(looseIsoDateTime({ description })).annotate({ description })

/** Her membership of the app's organisation. */
export const accountExportOrganisationSchema = Schema.Struct({
  role: Schema.String.annotate({ description: 'Her role in the organisation' }),
  joinedAt: at('ISO 8601 timestamp she joined the organisation'),
}).annotate({ identifier: 'AccountExportOrganisation' })

/** One group she belongs to, by name. */
export const accountExportGroupSchema = Schema.Struct({
  name: Schema.String.annotate({ description: 'The name of the group' }),
  joinedAt: nullableAt('ISO 8601 timestamp she joined the group, or null when not recorded'),
}).annotate({ identifier: 'AccountExportGroup' })

/**
 * One invitation: one she sent, with the address she invited, or one
 * addressed to her, without who sent it. Never its token.
 */
export const accountExportInvitationSchema = Schema.Union([
  Schema.Struct({
    direction: Schema.Literal('sent'),
    email: Schema.String.annotate({ description: 'The address she invited' }),
    role: Schema.String.annotate({ description: 'The role the invitation offers' }),
    status: Schema.String.annotate({ description: 'Where the invitation stands' }),
    sentAt: at('ISO 8601 timestamp the invitation was sent'),
    expiresAt: nullableAt('ISO 8601 timestamp the invitation expires, or null'),
  }),
  Schema.Struct({
    direction: Schema.Literal('received'),
    role: Schema.String.annotate({ description: 'The role the invitation offers' }),
    status: Schema.String.annotate({ description: 'Where the invitation stands' }),
    sentAt: at('ISO 8601 timestamp the invitation was sent'),
    expiresAt: nullableAt('ISO 8601 timestamp the invitation expires, or null'),
  }),
]).annotate({ identifier: 'AccountExportInvitation' })

/** One OAuth client she registered. Never its secret. */
export const accountExportOAuthClientSchema = Schema.Struct({
  name: Schema.NullOr(Schema.String).annotate({
    description: 'The name she gave the client, or null',
  }),
  redirectUris: Schema.Array(Schema.String).annotate({
    description: 'The redirect addresses she registered',
  }),
  registeredAt: at('ISO 8601 timestamp she registered the client'),
}).annotate({ identifier: 'AccountExportOAuthClient' })

/** One change she made to a record: what, where and when, never the values written. */
export const accountExportActivitySchema = Schema.Struct({
  action: Schema.String.annotate({ description: 'What she did: create, update, delete, …' }),
  table: Schema.String.annotate({ description: 'The table of the record' }),
  recordId: Schema.String.annotate({ description: 'The id of the record' }),
  fields: Schema.Array(Schema.String).annotate({
    description: 'The names of the fields the change wrote, without their values',
  }),
  at: at('ISO 8601 timestamp of the change'),
}).annotate({ identifier: 'AccountExportActivity' })

/** One comment thread she read. */
export const accountExportCommentReadSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table of the record' }),
  recordId: Schema.String.annotate({ description: 'The record whose comments she read' }),
  readAt: at('ISO 8601 timestamp she last read them'),
}).annotate({ identifier: 'AccountExportCommentRead' })

/** One file she uploaded, described; the download route serves the bytes. */
export const accountExportFileSchema = Schema.Struct({
  bucket: Schema.NullOr(Schema.String).annotate({ description: 'The bucket, or null' }),
  name: Schema.String.annotate({ description: 'The file name' }),
  type: Schema.String.annotate({ description: 'The media type' }),
  size: Schema.Finite.annotate({ description: 'The size in bytes' }),
  uploadedAt: at('ISO 8601 timestamp she uploaded it'),
}).annotate({ identifier: 'AccountExportFile' })

/**
 * One file she attached to a comment, described as the comment carries it.
 * The same file is also one of her uploads in `files`; neither entry carries
 * its bytes.
 */
export const accountExportCommentFileSchema = Schema.Struct({
  name: Schema.String.annotate({ description: 'The file name, as she sent it' }),
  type: Schema.String.annotate({
    description:
      'The media type the file was judged to be when it was stored, which it is served as; never the type its name or its sender claimed',
  }),
  size: Schema.Finite.annotate({ description: 'The size in bytes' }),
}).annotate({ identifier: 'AccountExportCommentFile' })

/** One comment she wrote. */
export const accountExportCommentSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table of the record' }),
  recordId: Schema.String.annotate({ description: 'The record she commented on' }),
  text: Schema.String.annotate({ description: 'What she wrote' }),
  writtenAt: at('ISO 8601 timestamp she wrote it'),
  editedAt: nullableAt('ISO 8601 timestamp she last edited it, or null when never edited'),
  attachments: Schema.Array(accountExportCommentFileSchema).annotate({
    description:
      'The files she attached to the comment, in the order attached, described; never their bytes. An empty list when it carries none',
  }),
}).annotate({ identifier: 'AccountExportComment' })

/** One record an access grant opens to her. Never who granted it. */
export const accountExportGrantSchema = Schema.Struct({
  table: Schema.String.annotate({ description: 'The table of the record' }),
  recordId: Schema.String.annotate({ description: 'The record the grant opens to her' }),
  role: Schema.String.annotate({ description: 'The role the grant gives her on it' }),
  grantedAt: at('ISO 8601 timestamp the grant was made'),
}).annotate({ identifier: 'AccountExportGrant' })

/** The export's sections drawn from the engine's own tables, as the export response composes them. */
export const accountExportEngineSectionFields = {
  organisation: Schema.NullOr(accountExportOrganisationSchema).annotate({
    description: 'Her role in the organisation and when she joined, or null when not a member',
  }),
  groups: Schema.Array(accountExportGroupSchema).annotate({
    description: 'Every group she belongs to, by name; never its other members',
  }),
  invitations: Schema.Array(accountExportInvitationSchema).annotate({
    description:
      'The invitations she sent and those addressed to her address, newest first; never who invited her',
  }),
  oauthClients: Schema.Array(accountExportOAuthClientSchema).annotate({
    description: 'The OAuth clients she registered, newest first; never a client secret',
  }),
  activity: Schema.Array(accountExportActivitySchema).annotate({
    description:
      'Every change she made to a record, newest first: table, record and field names, never the values',
  }),
  commentReadState: Schema.Array(accountExportCommentReadSchema).annotate({
    description: 'Every comment thread she read, and when',
  }),
  files: Schema.Array(accountExportFileSchema).annotate({
    description: 'Every file she uploaded, newest first, described; never its bytes',
  }),
  comments: Schema.Array(accountExportCommentSchema).annotate({
    description: 'Every comment she wrote, oldest first',
  }),
  grants: Schema.Array(accountExportGrantSchema).annotate({
    description: 'Every record an access grant opens to her; never who granted it',
  }),
}

export type AccountExportOrganisation = typeof accountExportOrganisationSchema.Type
export type AccountExportGroup = typeof accountExportGroupSchema.Type
export type AccountExportInvitation = typeof accountExportInvitationSchema.Type
export type AccountExportOAuthClient = typeof accountExportOAuthClientSchema.Type
export type AccountExportActivity = typeof accountExportActivitySchema.Type
export type AccountExportCommentRead = typeof accountExportCommentReadSchema.Type
export type AccountExportFile = typeof accountExportFileSchema.Type
export type AccountExportCommentFile = typeof accountExportCommentFileSchema.Type
export type AccountExportComment = typeof accountExportCommentSchema.Type
export type AccountExportGrant = typeof accountExportGrantSchema.Type
