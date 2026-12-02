/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The texted codes of the phone sign-in and of the texted second factor
// (`plugins/phone-number.ts`, `phone-code-store.ts`). The tables always exist:
// migrations are not conditional on an app's config.
//
// `phone_code` is one pending code: the KEYED HASH of the number it was texted
// to and of the code itself (never either in clear), the keyed hash of the
// client address that asked, the tries spent, and when it dies. A row is deleted
// when its code is used, when it dies, and at the latest 24 hours after it was
// made. `phone_code_send` is one text sent, kept an hour for the limits: a
// sign-in code counted per number and client address, per client address and
// per instance, a second-step code per account; it holds hashes only.
// Instants are epoch milliseconds.

import { bigint, index, integer, text } from 'drizzle-orm/pg-core'
import { authSchema } from './schema-tables'

export const phoneCodes = authSchema.table(
  'phone_code',
  {
    id: text('id').primaryKey(),
    numberHash: text('number_hash').notNull(),
    codeHash: text('code_hash').notNull(),
    clientHash: text('client_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('phoneCode_numberHash_idx').on(table.numberHash),
    index('phoneCode_createdAt_idx').on(table.createdAt),
  ]
)

export const phoneCodeSends = authSchema.table(
  'phone_code_send',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    subjectHash: text('subject_hash').notNull(),
    clientHash: text('client_hash'),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  },
  (table) => [
    index('phoneCodeSend_kind_createdAt_idx').on(table.kind, table.createdAt),
    index('phoneCodeSend_subjectHash_idx').on(table.subjectHash),
    index('phoneCodeSend_clientHash_idx').on(table.clientHash),
  ]
)
