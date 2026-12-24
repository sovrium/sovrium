/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The edit operations: the interface every AI uses to change a Sovrium app.
 *
 * One change is one call. The caller says what the person wants in business
 * words; the engine resolves the names, assigns ids, writes the configuration
 * through the guarded writer, waits for a running app to take it, checks it, and
 * answers an `EditOperationResult` whose summary fits in 500 bytes.
 *
 * This table is the single list: the stdio MCP server serves each row as the
 * tool `{app}_{name}`, `sovrium op <name> --json '<arguments>'` runs it, and
 * `sovrium op --list` prints it. A description here is what a model reads before
 * calling, so each one says when to use the operation in one or two sentences.
 *
 * The six core operations come first, then the ones added after them. The rest of
 * the planned set (`set_field`, `add_rule`) join this table with their own argument struct and the same result; an
 * operation that can lose data answers `needs-consent` instead of writing.
 *
 * `set_brand` has its row in {@link BY_HAND_EDIT_OPERATIONS}: the person runs
 * it from the desktop window's Rename, through the same program and guarded
 * writer, and no AI is served it yet.
 */

import {
  AddAutomationArgumentsSchema,
  AddEntitiesArgumentsSchema,
  AddFieldArgumentsSchema,
  AddPageArgumentsSchema,
  AddSummaryArgumentsSchema,
  ChangeArgumentsSchema,
  RememberArgumentsSchema,
  RemoveArgumentsSchema,
  RenameLabelArgumentsSchema,
  SetAccessArgumentsSchema,
  SetBrandArgumentsSchema,
  WhereIsArgumentsSchema,
} from './edit-operation-arguments'

/** The core operation names, in the order they are listed. */
export const CORE_EDIT_OPERATION_NAMES = [
  'add_entities',
  'add_field',
  'set_access',
  'add_page',
  'rename_label',
  'where_is',
  'add_automation',
  'add_summary',
  'remember',
  'change',
  'remove',
] as const

export type CoreEditOperationName = (typeof CORE_EDIT_OPERATION_NAMES)[number]

/** The operations the person runs by hand, served to no AI. */
export const BY_HAND_EDIT_OPERATION_NAMES = ['set_brand'] as const

export type ByHandEditOperationName = (typeof BY_HAND_EDIT_OPERATION_NAMES)[number]

/** One row of the table. */
export interface EditOperationDefinition {
  readonly name: CoreEditOperationName | ByHandEditOperationName
  /** What a model reads to choose the operation. */
  readonly description: string
  /** The one source of the argument shape. */
  readonly arguments:
    | typeof AddEntitiesArgumentsSchema
    | typeof AddFieldArgumentsSchema
    | typeof SetAccessArgumentsSchema
    | typeof AddPageArgumentsSchema
    | typeof RenameLabelArgumentsSchema
    | typeof WhereIsArgumentsSchema
    | typeof AddAutomationArgumentsSchema
    | typeof AddSummaryArgumentsSchema
    | typeof RememberArgumentsSchema
    | typeof ChangeArgumentsSchema
    | typeof RemoveArgumentsSchema
    | typeof SetBrandArgumentsSchema
  /** true for an operation that never writes. */
  readonly readOnly: boolean
}

export const CORE_EDIT_OPERATIONS: ReadonlyArray<EditOperationDefinition> = [
  {
    name: 'add_entities',
    description:
      'Add the kinds of thing the business keeps track of (clients, invoices…), with details and links. A detail of one it has: add_field.',
    arguments: AddEntitiesArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'add_field',
    description:
      'Add one detail to a kind of thing the app has: a due date on invoices, the name of who handles each one (text).',
    arguments: AddFieldArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'set_access',
    description:
      'Say who may see, add, change or delete a kind of thing or one of its details. Only their own: if a person detail is "me".',
    arguments: SetAccessArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'add_page',
    description:
      'Show a kind of thing the app has (entity) as a list, board, calendar or form; if keeps only some. No login page: who "signed-in" turns sign-in on.',
    arguments: AddPageArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'rename_label',
    description:
      'Change what the app calls something. Only the wording changes; no data is touched.',
    arguments: RenameLabelArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'where_is',
    description: 'Find where something is in the app, and the page that shows it. Changes nothing.',
    arguments: WhereIsArgumentsSchema,
    readOnly: true,
  },
  {
    name: 'add_automation',
    description:
      "On an entity's add, change, schedule or by hand: email or set a detail, nothing else.",
    arguments: AddAutomationArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'add_summary',
    description:
      'Show a figure (a count, total or average) or a chart of the records of one kind of thing, on a page.',
    arguments: AddSummaryArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'remember',
    description:
      'Keep a word of the business, or a rule no other operation applies, for every assistant.',
    arguments: RememberArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'change',
    description:
      'Change one setting of a detail (required, unique, default: where new ones start), page, automation, or the app (colour). where_is lists them.',
    arguments: ChangeArgumentsSchema,
    readOnly: false,
  },
  {
    name: 'remove',
    description:
      'Remove a detail, kind of thing, page or automation. Asks first if records would lose values.',
    arguments: RemoveArgumentsSchema,
    readOnly: false,
  },
]

/**
 * The operations the person runs by hand from the desktop window, through the
 * same program, decode and guarded writer as the table above. Not served as a
 * tool, not listed by `sovrium op --list`.
 */
export const BY_HAND_EDIT_OPERATIONS: ReadonlyArray<EditOperationDefinition> = [
  {
    name: 'set_brand',
    description:
      'Change the name people read for the app. Only the display name changes; its identifier, address and data stay.',
    arguments: SetBrandArgumentsSchema,
    readOnly: false,
  },
]
