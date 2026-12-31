/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time refusals of a page's AI buttons (`openAiSummary`,
 * `openAiDrafts`), each naming the page: an agent the app does not declare, a
 * table the agent's `tools.tables` does not list (listing it is the operator's
 * consent that this agent's provider receives the table's rows), an app
 * without sign-in, a view or a field the table does not have, a view written
 * as a query (never served as records), a summary whose
 * fields name none of the fields its view shows, and, for drafts, a field the
 * AI cannot draft. An unknown TABLE is `table-name-references.ts`'s
 * verdict and is skipped here.
 *
 * Reads the config as written (`raw`), as the other page rules do. Pure.
 */

import { queryViewReadRefusal } from '@/domain/models/app/tables/views/query-view-validation'

/** The field types a draft may fill: text, number, date, checkbox and single-select. */
export const AI_DRAFTABLE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'date',
  'datetime',
  'checkbox',
  'single-select',
])

type Kind = 'openAiSummary' | 'openAiDrafts'

type Rec = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const arrayOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const stringsOf = (value: unknown): readonly string[] =>
  arrayOf(value).filter((item): item is string => typeof item === 'string')

/** Every action of an AI kind held anywhere in `value`. */
const aiActionsIn = (value: unknown): readonly Rec[] => {
  if (Array.isArray(value)) return value.flatMap(aiActionsIn)
  if (!isRecord(value)) return []
  const kind = value['action']
  const own = kind === 'openAiSummary' || kind === 'openAiDrafts' ? [value] : []
  return [...own, ...Object.values(value).flatMap(aiActionsIn)]
}

/** A table as written: its name, its id, its views and its fields. */
const findTable = (config: Rec, key: string): Rec | undefined =>
  arrayOf(config['tables'])
    .filter(isRecord)
    .find((table) => table['name'] === key || String(table['id']) === key)

const viewOf = (table: Rec, view: string): Rec | undefined =>
  arrayOf(table['views'])
    .filter(isRecord)
    .find((candidate) => String(candidate['id']) === view || candidate['name'] === view)

/**
 * A summary button whose `fields` share none with the fields its view shows
 * would send no column. A view naming no fields shows every field, and a
 * button naming none sends the view's.
 */
const disjointFieldsRefusal = (
  lead: string,
  action: Rec,
  view: string,
  shown: Rec
): readonly string[] => {
  const viewFields = stringsOf(shown['fields'])
  const buttonFields = stringsOf(action['fields'])
  return action['action'] !== 'openAiSummary' ||
    viewFields.length === 0 ||
    buttonFields.length === 0 ||
    buttonFields.some((name) => viewFields.includes(name))
    ? []
    : [
        `${lead}'s fields name none of the fields view '${view}' shows, so it would send no column. Name a field the view shows.`,
      ]
}

const fieldOf = (table: Rec, name: string): Rec | undefined =>
  arrayOf(table['fields'])
    .filter(isRecord)
    .find((field) => field['name'] === name)

/** The agent's refusals: undeclared, or its `tools.tables` does not list the table. */
const agentRefusalsOf = (
  config: Rec,
  lead: string,
  action: Rec,
  tableName: string
): readonly string[] => {
  const agentName = typeof action['agent'] === 'string' ? action['agent'] : ''
  const agent = arrayOf(config['agents'])
    .filter(isRecord)
    .find((candidate) => candidate['name'] === agentName)
  if (agent === undefined) {
    return [`${lead} names agent '${agentName}', which the app does not declare.`]
  }
  const tools = isRecord(agent['tools']) ? agent['tools'] : {}
  const listed = stringsOf(tools['tables'])
  return listed.includes(tableName) || listed.includes(String(action['table']))
    ? []
    : [
        `${lead} sends table '${tableName}' to agent '${agentName}', whose tools.tables does not list it.`,
      ]
}

/** The refusals of the fields an action names, against its table. */
const fieldRefusalsOf = (
  lead: string,
  action: Rec,
  table: Rec,
  tableName: string
): readonly string[] =>
  stringsOf(action['fields']).flatMap((name) => {
    const field = fieldOf(table, name)
    if (field === undefined) {
      return [`${lead} names field '${name}', which table '${tableName}' does not have.`]
    }
    return action['action'] === 'openAiDrafts' &&
      !AI_DRAFTABLE_FIELD_TYPES.has(String(field['type']))
      ? [
          `${lead} names field '${name}', which the AI cannot draft. Name text, number, date, checkbox or single-select fields.`,
        ]
      : []
  })

/**
 * The refusals of the view an action names: one its table does not have, one
 * written as a query (never served as records), or a summary sending none of
 * the fields it shows.
 */
const viewRefusalsOf = (input: {
  readonly page: string
  readonly kind: string
  readonly lead: string
  readonly action: Rec
  readonly table: Rec
  readonly tableName: string
}): readonly string[] => {
  const { page, kind, lead, action, table, tableName } = input
  const view = typeof action['view'] === 'string' ? action['view'] : undefined
  if (view === undefined) return []
  const shown = viewOf(table, view)
  if (shown === undefined) {
    return [`${lead} names view '${view}', which table '${tableName}' does not have.`]
  }
  return typeof shown['query'] === 'string'
    ? [queryViewReadRefusal(`Page '${page}': ${kind}.view`, String(shown['id']), tableName)]
    : disjointFieldsRefusal(lead, action, view, shown)
}

/** What one AI action of one page is refused with. */
const refusalsOf = (config: Rec, page: string, action: Rec): readonly string[] => {
  const kind = String(action['action'] as Kind)
  const lead = `Page '${page}': the ${kind} button`
  const tableKey = typeof action['table'] === 'string' ? action['table'] : ''
  const table = findTable(config, tableKey)
  const tableName = typeof table?.['name'] === 'string' ? table['name'] : tableKey
  const agentRefusals = agentRefusalsOf(config, lead, action, tableName)
  const authRefusals = isRecord(config['auth'])
    ? []
    : [`${lead} needs sign-in. Declare auth in the app.`]
  if (table === undefined) return [...agentRefusals, ...authRefusals]
  const viewRefusals = viewRefusalsOf({ page, kind, lead, action, table, tableName })
  return [
    ...fieldRefusalsOf(lead, action, table, tableName),
    ...viewRefusals,
    ...agentRefusals,
    ...authRefusals,
  ]
}

/** Every refusal of every page AI button, in page order. */
export const validatePageAiActions = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  return arrayOf(config['pages'])
    .filter(isRecord)
    .flatMap((page) => {
      const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
      return aiActionsIn(page).flatMap((action) => refusalsOf(config, name, action))
    })
}

/**
 * The first page AI button of an app without sign-in, refused with its page's
 * sentence, or `true`. Run inside the decode, before the rule that refuses
 * agents without `auth`, so the author reads what the button needs.
 */
export const pageAiActionsNeedAuth = (config: {
  readonly auth?: unknown
  readonly pages?: unknown
}): string | true => {
  if (!isRecord(config) || isRecord(config['auth'])) return true
  const refusal = validatePageAiActions(config).find((message) =>
    message.endsWith('needs sign-in. Declare auth in the app.')
  )
  return refusal ?? true
}
