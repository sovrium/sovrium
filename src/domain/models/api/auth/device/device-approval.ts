/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { apiKeyScopeAnswerSchema } from '../api-keys'
import { organizationMembershipSchema } from '../organizations'

/**
 * What a sign-in from the binary carries in an app serving several
 * organisations: the approval page shows the limits the program asked for and
 * the organisations the person may choose from; her decision names one, and
 * the key works in that one alone.
 */

/** One organisation the person may approve the sign-in for, with her role there. */
export const approvableOrganizationSchema = organizationMembershipSchema

/**
 * Longest `key_name` a code request may carry: the longest name a key takes.
 *
 * @public
 */
export const DEVICE_KEY_NAME_MAX_LENGTH = 32

/** Whether a key's name reads on one line and shows something. */
const readsOnOneLine = (value: string): boolean =>
  value.trim().length > 0 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)

/** The name a program asks for its key, before anyone has approved it. */
export const requestedKeyNameSchema = Schema.String.annotate({
  description: `Name of the key asked for, shown on the approval page and kept in the lists of keys: one line of 1 to ${DEVICE_KEY_NAME_MAX_LENGTH} characters, not only spaces. Left out, the key is named after the CLI and the moment`,
}).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(DEVICE_KEY_NAME_MAX_LENGTH),
  Schema.makeFilter((value: string) =>
    readsOnOneLine(value) ? undefined : 'key_name must be one line of text, not only spaces'
  )
)

/** The members `GET /api/auth/device?user_code=` adds for the approval page. */
export const deviceApprovalContextFields = {
  key_name: optionalField(
    Schema.String.annotate({
      description:
        'The name the program asked for its key, as it wrote it; absent when it asked for none',
    })
  ),
  scope: optionalField(apiKeyScopeAnswerSchema),
  organizations: optionalField(
    Schema.Array(approvableOrganizationSchema).annotate({
      description:
        'The open organisations of the person deciding, by name; absent in an app serving none. One of them is named in the decision',
    })
  ),
}

/** The organisation a decision names. */
export const approvedOrganizationIdSchema = Schema.String.annotate({
  description:
    'Id of the organisation the key works in. Required to approve when the person belongs to several; left out, her only one is taken. One she does not belong to answers 404',
}).check(Schema.isMinLength(1))

/**
 * Body of `POST /api/auth/device/approve`, the approval of a request whose
 * program is polling.
 *
 * @public
 */
export const deviceApprovalRequestSchema = Schema.Struct({
  userCode: Schema.String.annotate({ description: 'The user code being approved' }).check(
    Schema.isMinLength(1)
  ),
  organization: optionalField(approvedOrganizationIdSchema),
}).annotate(strictKeysAnnotation('DeviceApprovalRequest'))
