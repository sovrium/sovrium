/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// sqlite-core mirror of the pg texted-code tables (`schema-phone-tables.ts`):
// hashes only, instants as epoch milliseconds.

import { index, integer, text } from 'drizzle-orm/sqlite-core'
import { authTable } from './table-helpers'

export const phoneCodes = authTable(
  'phone_code',
  {
    id: text('id').primaryKey(),
    numberHash: text('number_hash').notNull(),
    codeHash: text('code_hash').notNull(),
    clientHash: text('client_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('phoneCode_numberHash_idx').on(table.numberHash),
    index('phoneCode_createdAt_idx').on(table.createdAt),
  ]
)

export const phoneCodeSends = authTable(
  'phone_code_send',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    subjectHash: text('subject_hash').notNull(),
    clientHash: text('client_hash'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('phoneCodeSend_kind_createdAt_idx').on(table.kind, table.createdAt),
    index('phoneCodeSend_subjectHash_idx').on(table.subjectHash),
    index('phoneCodeSend_clientHash_idx').on(table.clientHash),
  ]
)
