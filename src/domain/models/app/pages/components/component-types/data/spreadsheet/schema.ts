/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The record whose sheet field the component edits: a record id, or a route
 * parameter of the page (`$param.id` on a page at `/budgets/:id`). The page
 * validation already refuses a `$param.<name>` the page's path does not declare.
 */
export const SheetRecordReferenceSchema = Schema.String.annotate({
  description:
    'The record whose sheet the component shows: a record id, or `$param.<name>` for a parameter of the page path',
  examples: ['$param.id', '12'],
}).pipe(Schema.check(Schema.isPattern(/^(\$param\.[A-Za-z_][A-Za-z0-9_]*|[A-Za-z0-9_-]+)$/)))

/** The table holding the record, named as in `tables[].name`. */
export const SheetTableNameSchema = Schema.String.annotate({
  description: 'The table holding the record, by its name',
  examples: ['budgets'],
}).pipe(Schema.check(Schema.isMinLength(1)))

/** The record's `sheet` field, by its name. */
export const SheetFieldNameSchema = Schema.String.annotate({
  description: 'The `sheet` field of that table the component edits, by its name',
  examples: ['workbook'],
}).pipe(Schema.check(Schema.isMinLength(1)))
