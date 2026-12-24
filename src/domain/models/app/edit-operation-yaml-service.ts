/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where each edit operation's change lands in a YAML configuration, as text.
 *
 * Every function takes the file's bytes and answers the new bytes, or
 * `undefined` when the place cannot be found with certainty (the part lives in
 * another file, or is written in a style the line reader does not follow); the
 * caller refuses then, so a change is never guessed into the wrong place. Only
 * the lines a change needs are inserted or rewritten: comments, ordering and
 * quoting of everything else keep their bytes.
 */

import {
  appendPoint,
  findKey,
  inlineScalar,
  insertLines,
  readFlowItem,
  renderBlockEntry,
  renderFlowValue,
  renderSequenceItem,
  replaceLine,
  rootBlock,
  sequenceItems,
  setInlineKey,
  type YamlBlock,
} from '@/domain/kernel/config-parsing/yaml-line-edit'

type Lines = readonly string[]

const linesOf = (text: string): Lines => text.split('\n')
const textOf = (lines: Lines): string => lines.join('\n')

/** A sequence item of `body` whose `key` holds `value`. */
const itemWhere = (
  lines: Lines,
  body: YamlBlock,
  key: string,
  value: string
): YamlBlock | undefined =>
  sequenceItems(lines, body).find((item) => {
    const flow = item.end - item.start === 1 ? readFlowItem(lines[item.start] ?? '') : undefined
    if (flow !== undefined) return flow.value[key] === value
    const found = findKey(lines, item, key)
    return found !== undefined && inlineScalar(found.inline) === value
  })

/** The block of the table stored as `table`, when it is written in the root file. */
const locateTable = (lines: Lines, table: string): YamlBlock | undefined => {
  const tables = findKey(lines, rootBlock(lines), 'tables')
  return tables === undefined || tables.inline !== ''
    ? undefined
    : itemWhere(lines, tables.body, 'name', table)
}

/** A sequence item, one line when it is flat, else one key per line. */
const itemLines = (
  value: Readonly<Record<string, unknown>>,
  indent: number,
  style: 'flow' | 'block'
): Lines => {
  if (style === 'flow') return [`${' '.repeat(indent)}- ${renderFlowValue(value)}`]
  const [first = '', ...rest] = Object.entries(value).flatMap(([key, entry]) =>
    renderBlockEntry(key, entry, indent + 2)
  )
  return [`${' '.repeat(indent)}- ${first.trimStart()}`, ...rest]
}

/** The style the items of a list are written in: flow when every one is a one-line mapping. */
const styleOf = (lines: Lines, body: YamlBlock): 'flow' | 'block' => {
  const items = sequenceItems(lines, body)
  return items.length > 0 &&
    items.every(
      (item) => item.end - item.start === 1 && readFlowItem(lines[item.start] ?? '') !== undefined
    )
    ? 'flow'
    : 'block'
}

/** A list to append to: the block holding it, its key, and the style forced on its items. */
interface ListAt {
  readonly block: YamlBlock
  readonly key: string
  readonly style?: 'flow' | 'block'
}

/** Append items to the list under `key` in `block`, adding the key when it is absent. */
const appendToList = (
  lines: Lines,
  { block, key, style }: ListAt,
  items: readonly Readonly<Record<string, unknown>>[]
): Lines | undefined => {
  const found = findKey(lines, block, key)
  if (found === undefined) {
    const { indent } = block
    return insertLines(lines, appendPoint(lines, block), [
      `${' '.repeat(indent)}${key}:`,
      ...items.flatMap((item) => renderSequenceItem(item, indent + 2)),
    ])
  }
  if (found.inline !== '' && !/^\[\]\s*(?:#.*)?$/.test(found.inline)) return undefined
  if (found.inline !== '') {
    const comment = /\s#.*$/.exec(found.inline)?.[0] ?? ''
    const head = (lines[found.line] ?? '').slice(0, block.indent)
    const emptied = replaceLine(lines, found.line, `${head}${key}:${comment}`)
    return insertLines(
      emptied,
      found.line + 1,
      items.flatMap((item) => renderSequenceItem(item, block.indent + 2))
    )
  }
  const chosen = style ?? styleOf(lines, found.body)
  return insertLines(
    lines,
    appendPoint(lines, found.body),
    items.flatMap((item) => itemLines(item, found.body.indent, chosen))
  )
}

/** Append items to a list at the root of the document: `tables`, `pages`, `forms`, `automations`. */
export const appendRootItems = (
  text: string,
  key: 'tables' | 'pages' | 'forms' | 'automations' | 'buckets',
  items: readonly Readonly<Record<string, unknown>>[]
): string | undefined => {
  const lines = linesOf(text)
  const edited = appendToList(lines, { block: rootBlock(lines), key, style: 'block' }, items)
  return edited === undefined ? undefined : textOf(edited)
}

/** The root keys an added entry is placed before, when the file has one: what the app tracks and shows. */
const PLACED_BEFORE = ['tables', 'pages', 'forms', 'automations'] as const

/**
 * Add `key` with `value` at the root of the document, before what the app
 * tracks and shows (above the comment lines that open it), else at the end.
 * `undefined` when the key is already there: an operation never rewrites one.
 */
export const addRootEntry = (text: string, key: string, value: unknown): string | undefined => {
  const lines = linesOf(text)
  const root = rootBlock(lines)
  if (findKey(lines, root, key) !== undefined) return undefined
  const first = PLACED_BEFORE.flatMap((name) => findKey(lines, root, name)?.line ?? []).toSorted(
    (a, b) => a - b
  )[0]
  const commentsAbove = (line: number): number =>
    line > 0 && /^\s*#/.test(lines[line - 1] ?? '') ? commentsAbove(line - 1) : line
  const at = first === undefined ? appendPoint(lines, root) : commentsAbove(first)
  return textOf(insertLines(lines, at, renderBlockEntry(key, value, 0)))
}

/** Append one component to the page named `page`, when the page is written in the root file. */
export const appendPageComponent = (
  text: string,
  page: string,
  component: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const pages = findKey(lines, rootBlock(lines), 'pages')
  const located =
    pages === undefined || pages.inline !== ''
      ? undefined
      : itemWhere(lines, pages.body, 'name', page)
  if (located === undefined) return undefined
  const edited = appendToList(lines, { block: located, key: 'components', style: 'block' }, [
    component,
  ])
  return edited === undefined ? undefined : textOf(edited)
}

/** Append one field to a table, in the style its other fields are written in. */
export const appendField = (
  text: string,
  table: string,
  field: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const located = locateTable(lines, table)
  if (located === undefined) return undefined
  const edited = appendToList(lines, { block: located, key: 'fields' }, [field])
  return edited === undefined ? undefined : textOf(edited)
}

/** Set one key of a table, or of a mapping under it (`['permissions', 'read']`). */
export const setTableValue = (
  text: string,
  table: string,
  path: readonly [string, ...string[]],
  value: unknown
): string | undefined => {
  const lines = linesOf(text)
  const located = locateTable(lines, table)
  return located === undefined ? undefined : setIn(lines, located, path, value)
}

/** Set `path` under `block`, opening each missing mapping on the way. */
const setIn = (
  lines: Lines,
  block: YamlBlock,
  path: readonly [string, ...string[]],
  value: unknown
): string | undefined => {
  const [head, ...rest] = path
  if (rest.length === 0) {
    const edited = setInlineKey(lines, block, head, value)
    return edited === undefined ? undefined : textOf(edited)
  }
  const found = findKey(lines, block, head)
  if (found === undefined) {
    const nested = rest.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value)
    return textOf(
      insertLines(lines, appendPoint(lines, block), renderBlockEntry(head, nested, block.indent))
    )
  }
  if (found.inline !== '') return undefined
  return setIn(lines, found.body, rest as [string, ...string[]], value)
}

/** The item of a list picked by one of its keys: `{ list: 'fields', match: 'name', matched: 'email' }`. */
interface ListItemAt {
  readonly parent: YamlBlock
  readonly list: string
  readonly match: string
  readonly matched: string
}

/** Set `entries` on the item `at` names, or add the item. */
const upsertListItem = (
  lines: Lines,
  at: ListItemAt,
  entries: Readonly<Record<string, unknown>>
): string | undefined => {
  const { parent, list, match, matched } = at
  const found = findKey(lines, parent, list)
  const item =
    found === undefined || found.inline !== ''
      ? undefined
      : itemWhere(lines, found.body, match, matched)
  if (item === undefined) {
    const edited = appendToList(lines, { block: parent, key: list }, [
      { [match]: matched, ...entries },
    ])
    return edited === undefined ? undefined : textOf(edited)
  }
  const flow = item.end - item.start === 1 ? readFlowItem(lines[item.start] ?? '') : undefined
  if (flow !== undefined)
    return textOf(
      replaceLine(
        lines,
        item.start,
        `${flow.prefix}${renderFlowValue({ ...flow.value, ...entries })}${flow.suffix}`
      )
    )
  return Object.entries(entries).reduce<string | undefined>((current, [key, value]) => {
    if (current === undefined) return undefined
    const next = linesOf(current)
    const again = itemWhere(next, findKey(next, parent, list)?.body ?? item, match, matched)
    const edited = again === undefined ? undefined : setInlineKey(next, again, key, value)
    return edited === undefined ? undefined : textOf(edited)
  }, textOf(lines))
}

/** Set a key of one field of a table (its `label`, say), the line rewritten in its own style. */
export const setFieldValue = (
  text: string,
  table: string,
  field: string,
  entries: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const located = locateTable(lines, table)
  if (located === undefined) return undefined
  const fields = findKey(lines, located, 'fields')
  if (fields === undefined || fields.inline !== '') return undefined
  if (itemWhere(lines, fields.body, 'name', field) === undefined) return undefined
  return upsertListItem(
    lines,
    { parent: located, list: 'fields', match: 'name', matched: field },
    entries
  )
}

/** Set who may read or write one field of a table, adding the rule when it has none. */
export const setFieldRule = (
  text: string,
  table: string,
  field: string,
  rule: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const located = locateTable(lines, table)
  if (located === undefined) return undefined
  const permissions = findKey(lines, located, 'permissions')
  if (permissions === undefined)
    return textOf(
      insertLines(
        lines,
        appendPoint(lines, located),
        renderBlockEntry('permissions', { fields: [{ field, ...rule }] }, located.indent)
      )
    )
  if (permissions.inline !== '') return undefined
  return upsertListItem(
    lines,
    { parent: permissions.body, list: 'fields', match: 'field', matched: field },
    rule
  )
}

/** The items of the block list under `key` in `block`; none when it is absent or inline. */
const listUnder = (lines: Lines, block: YamlBlock, key: string): readonly YamlBlock[] => {
  const found = findKey(lines, block, key)
  return found === undefined || found.inline !== '' ? [] : sequenceItems(lines, found.body)
}

/** A page's components, and the components nested in each, at any depth. */
const componentsOf = (lines: Lines, block: YamlBlock): readonly YamlBlock[] =>
  ['components', 'children'].flatMap((key) =>
    listUnder(lines, block, key).flatMap((item) => [item, ...componentsOf(lines, item)])
  )

/** The table a component reads, `dataSource: { table }` written flow or block. */
const sourceTableOf = (lines: Lines, component: YamlBlock): unknown => {
  const source = findKey(lines, component, 'dataSource')
  if (source === undefined) return undefined
  if (source.inline !== '') {
    const value = inlineScalar(source.inline)
    return typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)['table']
      : undefined
  }
  const table = findKey(lines, source.body, 'table')
  return table === undefined ? undefined : inlineScalar(table.inline)
}

/** The value of `key` in a column, one line `{ … }` or one key per line. */
const columnValue = (lines: Lines, column: YamlBlock, key: string): unknown => {
  const flow = column.end - column.start === 1 ? readFlowItem(lines[column.start] ?? '') : undefined
  if (flow !== undefined) return flow.value[key]
  const found = findKey(lines, column, key)
  return found === undefined ? undefined : inlineScalar(found.inline)
}

/** `lines` with the column's `label` set to `label`, in the column's own style. */
const relabelColumn = (lines: Lines, column: YamlBlock, label: string): Lines => {
  const flow = column.end - column.start === 1 ? readFlowItem(lines[column.start] ?? '') : undefined
  if (flow !== undefined)
    return replaceLine(
      lines,
      column.start,
      `${flow.prefix}${renderFlowValue({ ...flow.value, label })}${flow.suffix}`
    )
  return setInlineKey(lines, column, 'label', label) ?? lines
}

/**
 * Rename every column heading of a page that shows `field` of `table` under
 * `from`, letter case ignored, to `to`. A heading worded otherwise is the
 * owner's and stays; a column with no heading already follows the field.
 */
export const renameColumnHeadings = (
  text: string,
  rename: {
    readonly table: string
    readonly field: string
    readonly from: string
    readonly to: string
  }
): string => {
  const { table, field, from, to } = rename
  const lines = linesOf(text)
  const said = from.trim().toLowerCase()
  const repeating = listUnder(lines, rootBlock(lines), 'pages')
    .flatMap((page) => componentsOf(lines, page))
    .filter((component) => sourceTableOf(lines, component) === table)
    .flatMap((component) => listUnder(lines, component, 'columns'))
    .filter((column) => {
      const label = columnValue(lines, column, 'label')
      return (
        columnValue(lines, column, 'field') === field &&
        typeof label === 'string' &&
        label.trim().toLowerCase() === said
      )
    })
  // Each relabel rewrites one line in place, so the blocks found above stay true.
  return textOf(
    repeating.reduce<Lines>((current, column) => relabelColumn(current, column, to), lines)
  )
}

/** The display name the root of the file declares, when it is one line of text. */
export const rootDisplayName = (text: string): string | undefined => {
  const lines = linesOf(text)
  const found = findKey(lines, rootBlock(lines), 'displayName')
  const value = found === undefined ? undefined : inlineScalar(found.inline)
  return typeof value === 'string' ? value : undefined
}

/**
 * Set the app's display name at the root of the file: its line rewritten in
 * place, or added right after a one-line `name` (else after the root's last
 * line). `undefined` when `displayName` holds a block one line cannot replace.
 */
export const setRootDisplayName = (text: string, value: string): string | undefined => {
  const lines = linesOf(text)
  const root = rootBlock(lines)
  const name = findKey(lines, root, 'name')
  const afterName =
    findKey(lines, root, 'displayName') === undefined &&
    name !== undefined &&
    name.inline !== '' &&
    name.body.end <= name.body.start
  if (afterName)
    return textOf(insertLines(lines, name.line + 1, [`displayName: ${renderFlowValue(value)}`]))
  const edited = setInlineKey(lines, root, 'displayName', value)
  return edited === undefined ? undefined : textOf(edited)
}

/** `lines` without the lines of `item`. */
const withoutItem = (lines: Lines, item: YamlBlock): Lines => [
  ...lines.slice(0, item.start),
  ...lines.slice(item.end),
]

/** `lines` with `item` replaced by `value`, written in the item's own style. */
const replacedItem = (
  lines: Lines,
  item: YamlBlock,
  indent: number,
  value: Readonly<Record<string, unknown>>
): Lines => {
  const flat = item.end - item.start === 1 && readFlowItem(lines[item.start] ?? '') !== undefined
  return [
    ...lines.slice(0, item.start),
    ...itemLines(value, indent, flat ? 'flow' : 'block'),
    ...lines.slice(item.end),
  ]
}

/** The lists at the root of a document an operation takes an item out of. */
type RootList = 'tables' | 'pages' | 'forms' | 'automations'

/** An item of a root list, by its `name`, with the list's body. */
const rootItem = (
  lines: Lines,
  key: RootList,
  name: string
): { readonly body: YamlBlock; readonly item: YamlBlock } | undefined => {
  const found = findKey(lines, rootBlock(lines), key)
  if (found === undefined || found.inline !== '') return undefined
  const item = itemWhere(lines, found.body, 'name', name)
  return item === undefined ? undefined : { body: found.body, item }
}

/**
 * Take the item named `name` out of a root list. A list left empty goes with
 * its key and the comments under it: an app with no pages has no `pages`.
 */
export const removeRootItem = (text: string, key: RootList, name: string): string | undefined => {
  const lines = linesOf(text)
  const at = rootItem(lines, key, name)
  if (at === undefined) return undefined
  const rest = withoutItem(lines, at.item)
  const list = findKey(rest, rootBlock(rest), key)
  if (list === undefined || sequenceItems(rest, list.body).length > 0) return textOf(rest)
  return textOf([
    ...rest.slice(0, list.line),
    ...rest.slice(Math.max(list.body.end, list.line + 1)),
  ])
}

/** Rewrite the item named `name` of a root list whole, in its own style. */
export const replaceRootItem = (
  text: string,
  key: RootList,
  name: string,
  value: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const at = rootItem(lines, key, name)
  return at === undefined ? undefined : textOf(replacedItem(lines, at.item, at.body.indent, value))
}

/** The field item of a table, with the body of its `fields` list. */
const fieldItem = (
  lines: Lines,
  table: string,
  field: string
): { readonly body: YamlBlock; readonly item: YamlBlock } | undefined => {
  const located = locateTable(lines, table)
  const fields = located === undefined ? undefined : findKey(lines, located, 'fields')
  if (fields === undefined || fields.inline !== '') return undefined
  const item = itemWhere(lines, fields.body, 'name', field)
  return item === undefined ? undefined : { body: fields.body, item }
}

/** Rewrite one field of a table whole, in its own style. */
export const replaceField = (
  text: string,
  table: string,
  field: string,
  value: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const at = fieldItem(lines, table, field)
  return at === undefined ? undefined : textOf(replacedItem(lines, at.item, at.body.indent, value))
}

/**
 * Take one field out of a table, with what names it there: its rule among the
 * table's field permissions, and the columns showing it on the pages reading
 * the table.
 */
export const removeField = (text: string, table: string, field: string): string | undefined => {
  const lines = linesOf(text)
  const at = fieldItem(lines, table, field)
  if (at === undefined) return undefined
  const withoutRule = (current: Lines): Lines => {
    const located = locateTable(current, table)
    const permissions = located === undefined ? undefined : findKey(current, located, 'permissions')
    const rules =
      permissions === undefined || permissions.inline !== ''
        ? undefined
        : findKey(current, permissions.body, 'fields')
    if (rules === undefined || rules.inline !== '') return current
    const rule = itemWhere(current, rules.body, 'field', field)
    return rule === undefined ? current : withoutItem(current, rule)
  }
  return textOf(withoutColumns(withoutRule(withoutItem(lines, at.item)), table, field))
}

/** The pages' columns showing `field` of `table`, taken out, last first. */
const withoutColumns = (lines: Lines, table: string, field: string): Lines =>
  listUnder(lines, rootBlock(lines), 'pages')
    .flatMap((page) => componentsOf(lines, page))
    .filter((component) => sourceTableOf(lines, component) === table)
    .flatMap((component) => listUnder(lines, component, 'columns'))
    .filter((column) => columnValue(lines, column, 'field') === field)
    .toSorted((a, b) => b.start - a.start)
    .reduce<Lines>((current, column) => withoutItem(current, column), lines)

/** Set `path` from the root of the document, opening each missing mapping on the way. */
export const setRootValue = (
  text: string,
  path: readonly [string, ...string[]],
  value: unknown
): string | undefined => {
  const lines = linesOf(text)
  return setIn(lines, rootBlock(lines), path, value)
}

/**
 * Append one item to the list `key` of the mapping `path` names from the root
 * (`['auth']`, `'roles'`), adding the list when it is absent. `undefined` when
 * the mapping is missing or written on one line.
 */
export const appendNestedItem = (
  text: string,
  path: readonly string[],
  key: string,
  item: Readonly<Record<string, unknown>>
): string | undefined => {
  const lines = linesOf(text)
  const block = path.reduce<YamlBlock | undefined>((at, name) => {
    const found = at === undefined ? undefined : findKey(lines, at, name)
    return found === undefined || found.inline !== '' ? undefined : found.body
  }, rootBlock(lines))
  const edited = block === undefined ? undefined : appendToList(lines, { block, key }, [item])
  return edited === undefined ? undefined : textOf(edited)
}
