/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { boolean, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { systemSchema } from './migration-audit'

/**
 * Form openings — what the engine saw of each form an `event: opened` trigger
 * watches, so an opening runs its automations once whatever happens to the
 * server.
 *
 * Three kinds of row, one per `(form_name, opening_key)`:
 * - the `seen` row: whether the form was open (`is_open`) when last looked at,
 *   and since when (`at`). A form first seen already open runs nothing.
 * - one row per opening (`opensAt:<instant>` or `published:<instant>`),
 *   inserted only if absent, in the same transaction as the opening's runs
 *   (written `queued`), so a restart, a second server or a sweep beside a boot
 *   cannot queue them twice.
 * - one row per run an opening queued that no sweep has started yet
 *   (`run:<run id>`): it tells an opening's queued run apart from any other,
 *   and is removed when a sweep claims the run.
 *
 * Names forms only, never a person: nothing here is exported or erased with an
 * account.
 */
export const formOpenings = systemSchema.table(
  'form_openings',
  {
    formName: text('form_name').notNull(),
    openingKey: text('opening_key').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    isOpen: boolean('is_open').notNull().default(false),
  },
  (table) => [uniqueIndex('form_openings_form_key_unique').on(table.formName, table.openingKey)]
)
