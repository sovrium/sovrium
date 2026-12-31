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
 * another file, or its key is written twice); the caller refuses then, so a
 * change is never guessed into the wrong place. The layout is free: what stands
 * in brackets on the way to the place is opened first, one entry per line
 * (`yaml-open-path.ts`), and only the lines a change needs are inserted or
 * rewritten: comments, ordering and quoting of everything else keep their bytes.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { valueAt, type Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'
import {
  appendToFlowList,
  flowValueStart,
  setFlowItem,
} from '@/domain/kernel/config-parsing/yaml-flow-edit'
import {
  appendPoint,
  dropEmptyFlow,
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
  type YamlKey,
} from '@/domain/kernel/config-parsing/yaml-line-edit'
import {
  blockAt,
  editInAnyLayout,
  itemSteps,
  readYaml,
  type LayoutPath,
  type LayoutProblem,
} from '@/domain/kernel/config-parsing/yaml-open-path'

type Lines = readonly string[]

/** `text` with `edit` made on its lines, the places it changes opened first. */
const editing = (
  text: string,
  pathsOf: (doc: unknown) => readonly LayoutPath[] | undefined,
  edit: (lines: Lines, doc: unknown) => Lines | undefined
): string | undefined => {
  const edited = editInAnyLayout(text, pathsOf, edit)
  return edited.ok ? edited.text : undefined
}

/** The steps to the table stored as `table`: in `tables`, or the whole document when it is that table. */
const tableSteps = (doc: unknown, table: string): Pointer | undefined => {
  if (!isRecord(doc)) return undefined
  if (doc['tables'] !== undefined) return itemSteps(doc, 'tables', 'name', table)
  return doc['name'] === table && doc['fields'] !== undefined ? [] : undefined
}

/** One place under a table, to open (`open`) or to change as it stands (`keep`). */
const inTable =
  (table: string, steps: Pointer, last: LayoutPath['last']) =>
  (doc: unknown): readonly LayoutPath[] | undefined => {
    const base = tableSteps(doc, table)
    return base === undefined ? undefined : [{ steps: [...base, ...steps], last }]
  }

/** The field of a table, kept on its line when it has one of its own. */
const atField =
  (table: string, field: string) =>
  (doc: unknown): readonly LayoutPath[] | undefined => {
    const base = tableSteps(doc, table)
    const item =
      base === undefined ? undefined : itemSteps(valueAt(doc, base), 'fields', 'name', field)
    return base === undefined || item === undefined
      ? undefined
      : [{ steps: [...base, ...item], last: 'keep' }]
  }

/** The item named `name` of a list at the root. */
const atRootItem =
  (key: string, name: string) =>
  (doc: unknown): readonly LayoutPath[] | undefined => {
    const steps = itemSteps(doc, key, 'name', name)
    return steps === undefined ? undefined : [{ steps, last: 'keep' }]
  }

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

/** The whole document, when it is one table written in a file of its own (`name` and `fields` at its root). */
const tableFile = (lines: Lines, table: string): YamlBlock | undefined => {
  const root = rootBlock(lines)
  const name = findKey(lines, root, 'name')
  return name !== undefined &&
    inlineScalar(name.inline) === table &&
    findKey(lines, root, 'fields') !== undefined
    ? root
    : undefined
}

/** The block of the table stored as `table`: in the root file's `tables`, or the file that holds it alone. */
const locateTable = (lines: Lines, table: string): YamlBlock | undefined => {
  const tables = findKey(lines, rootBlock(lines), 'tables')
  if (tables === undefined) return tableFile(lines, table)
  return tables.inline === '' ? itemWhere(lines, tables.body, 'name', table) : undefined
}

/** A sequence item, one line when it is flat, else one key per line. */
const itemLines = (
  value: Readonly<Record<string, unknown>>,
  indent: number,
  style: 'flow' | 'block'
): Lines => {
  if (style === 'flow') return [`${' '.repeat(indent)}- ${renderFlowValue(value)}`]
  const [first = '', ...rest] = Object.entries(value).flatMap(([key, entry]) =>
    entry === undefined ? [] : renderBlockEntry(key, entry, indent + 2)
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
  given: Lines,
  { block, key, style }: ListAt,
  items: readonly Readonly<Record<string, unknown>>[]
): Lines | undefined => {
  const lines = dropEmptyFlow(given, block, key)
  const found = findKey(lines, block, key)
  if (found === undefined) {
    const { indent } = block
    return insertLines(lines, appendPoint(lines, block), [
      `${' '.repeat(indent)}${key}:`,
      ...items.flatMap((item) => renderSequenceItem(item, indent + 2)),
    ])
  }
  if (found.inline !== '') return undefined
  if (lines !== given)
    return insertLines(
      lines,
      found.line + 1,
      items.flatMap((item) => renderSequenceItem(item, block.indent + 2))
    )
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
): string | undefined =>
  editing(
    text,
    () => [{ steps: [key], last: 'open' }],
    (lines) => appendToList(lines, { block: rootBlock(lines), key, style: 'block' }, items)
  )

/** The root keys an added entry is placed before, when the file has one: what the app tracks and shows. */
const PLACED_BEFORE = ['tables', 'pages', 'forms', 'automations'] as const

/**
 * Add `key` with `value` at the root of the document, before what the app
 * tracks and shows (above the comment lines that open it), else at the end.
 * `undefined` when the key is already there: an operation never rewrites one.
 */
export const addRootEntry = (text: string, key: string, value: unknown): string | undefined =>
  editing(
    text,
    () => [{ steps: [key], last: 'keep' }],
    (lines) => {
      const root = rootBlock(lines)
      if (findKey(lines, root, key) !== undefined) return undefined
      const first = PLACED_BEFORE.flatMap(
        (name) => findKey(lines, root, name)?.line ?? []
      ).toSorted((a, b) => a - b)[0]
      const commentsAbove = (line: number): number =>
        line > 0 && /^\s*#/.test(lines[line - 1] ?? '') ? commentsAbove(line - 1) : line
      const at = first === undefined ? appendPoint(lines, root) : commentsAbove(first)
      return insertLines(lines, at, renderBlockEntry(key, value, root.indent))
    }
  )

/** Append one component to the page named `page`, when the page is written in the root file. */
export const appendPageComponent = (
  text: string,
  page: string,
  component: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(
    text,
    (doc) => {
      const steps = itemSteps(doc, 'pages', 'name', page)
      return steps === undefined ? undefined : [{ steps: [...steps, 'components'], last: 'open' }]
    },
    (lines) => {
      const pages = findKey(lines, rootBlock(lines), 'pages')
      const located =
        pages === undefined || pages.inline !== ''
          ? undefined
          : itemWhere(lines, pages.body, 'name', page)
      return located === undefined
        ? undefined
        : appendToList(lines, { block: located, key: 'components', style: 'block' }, [component])
    }
  )

/** Append one field to a table, in the style its other fields are written in. */
export const appendField = (
  text: string,
  table: string,
  field: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(text, inTable(table, ['fields'], 'open'), (lines) => {
    const located = locateTable(lines, table)
    return located === undefined
      ? undefined
      : appendToList(lines, { block: located, key: 'fields' }, [field])
  })

/**
 * What stands in the way of a change to the fields of a table, when it is
 * written in this file: a key written twice, a list kept in another file.
 */
export const tableLayoutProblem = (text: string, table: string): LayoutProblem | undefined => {
  const read = editInAnyLayout(text, inTable(table, ['fields'], 'open'), (lines) => lines)
  return read.ok ? undefined : read.problem
}

/** Set one key of a table, or of a mapping under it (`['permissions', 'read']`). */
export const setTableValue = (
  text: string,
  table: string,
  path: readonly [string, ...string[]],
  value: unknown
): string | undefined =>
  editing(text, inTable(table, path, 'keep'), (lines) => {
    const located = locateTable(lines, table)
    return located === undefined ? undefined : setIn(lines, located, path, value)
  })

/** Set `path` under `block`, opening each missing mapping on the way. */
const setIn = (
  given: Lines,
  block: YamlBlock,
  path: readonly [string, ...string[]],
  value: unknown
): Lines | undefined => {
  const [head, ...rest] = path
  if (rest.length === 0) return setInlineKey(given, block, head, value)
  const lines = dropEmptyFlow(given, block, head)
  const found = findKey(lines, block, head)
  if (found === undefined) {
    const nested = rest.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value)
    return insertLines(
      lines,
      appendPoint(lines, block),
      renderBlockEntry(head, nested, block.indent)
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
): Lines | undefined => {
  const { parent, list, match, matched } = at
  const itemIn = (current: Lines): YamlBlock | undefined => {
    const found = findKey(current, parent, list)
    return found === undefined || found.inline !== ''
      ? undefined
      : itemWhere(current, found.body, match, matched)
  }
  const item = itemIn(lines)
  if (item === undefined)
    return appendToList(lines, { block: parent, key: list }, [{ [match]: matched, ...entries }])
  const flow =
    item.end - item.start === 1 ? setFlowItem(lines[item.start] ?? '', entries) : undefined
  if (flow !== undefined) return replaceLine(lines, item.start, flow)
  return Object.entries(entries).reduce<Lines | undefined>((current, [key, value]) => {
    const again = current === undefined ? undefined : itemIn(current)
    return current === undefined || again === undefined
      ? undefined
      : setInlineKey(current, again, key, value)
  }, lines)
}

/** Set a key of one field of a table (its `label`, say), the line rewritten in its own style. */
export const setFieldValue = (
  text: string,
  table: string,
  field: string,
  entries: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(text, atField(table, field), (lines) => {
    const located = locateTable(lines, table)
    return located === undefined
      ? undefined
      : upsertListItem(
          lines,
          { parent: located, list: 'fields', match: 'name', matched: field },
          entries
        )
  })

/** The rule of one field among a table's field permissions, or the list a new one joins. */
const fieldRulePath = (doc: unknown, table: string, field: string): LayoutPath | undefined => {
  const base = tableSteps(doc, table)
  if (base === undefined) return undefined
  const rules = [...base, 'permissions']
  const rule = itemSteps(valueAt(doc, rules), 'fields', 'field', field)
  return rule === undefined
    ? { steps: [...rules, 'fields'], last: 'open' }
    : { steps: [...rules, ...rule], last: 'keep' }
}

/** Set who may read or write one field of a table, adding the rule when it has none. */
export const setFieldRule = (
  text: string,
  table: string,
  field: string,
  rule: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(
    text,
    (doc) => {
      const path = fieldRulePath(doc, table, field)
      return path === undefined ? undefined : [path]
    },
    (lines) => {
      const located = locateTable(lines, table)
      if (located === undefined) return undefined
      const permissions = findKey(lines, located, 'permissions')
      if (permissions === undefined)
        return insertLines(
          lines,
          appendPoint(lines, located),
          renderBlockEntry('permissions', { fields: [{ field, ...rule }] }, located.indent)
        )
      if (permissions.inline !== '') return undefined
      return upsertListItem(
        lines,
        { parent: permissions.body, list: 'fields', match: 'field', matched: field },
        rule
      )
    }
  )

/** The steps to each component under `node`, and to the components nested in each, at any depth. */
const componentSteps = (node: unknown, base: Pointer): readonly Pointer[] =>
  isRecord(node)
    ? ['components', 'children'].flatMap((key) =>
        arrayOf(node[key]).flatMap((child, index) => {
          const steps = [...base, key, index]
          return [steps, ...componentSteps(child, steps)]
        })
      )
    : []

/** The steps to the pages' columns showing `field` of `table` that `isWanted` keeps. */
const columnSteps = (
  doc: unknown,
  { table, field }: { readonly table: string; readonly field: string },
  isWanted: (column: Readonly<Record<string, unknown>>) => boolean = () => true
): readonly Pointer[] =>
  arrayOf(valueAt(doc, ['pages']))
    .flatMap((page, index) => componentSteps(page, ['pages', index]))
    .filter((steps) => valueAt(doc, [...steps, 'dataSource', 'table']) === table)
    .flatMap((steps) =>
      arrayOf(valueAt(doc, [...steps, 'columns'])).flatMap((column, index) =>
        isRecord(column) && column['field'] === field && isWanted(column)
          ? [[...steps, 'columns', index]]
          : []
      )
    )

/** `lines` with the column's `label` set to `label`, in the column's own style. */
const relabelColumn = (lines: Lines, column: YamlBlock, label: string): Lines => {
  const flow =
    column.end - column.start === 1 ? setFlowItem(lines[column.start] ?? '', { label }) : undefined
  return flow === undefined
    ? (setInlineKey(lines, column, 'label', label) ?? lines)
    : replaceLine(lines, column.start, flow)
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
  const { from, to } = rename
  const said = from.trim().toLowerCase()
  const repeatingIn = (doc: unknown): readonly Pointer[] =>
    columnSteps(doc, rename, ({ label }) =>
      typeof label === 'string' ? label.trim().toLowerCase() === said : false
    )
  // Each relabel rewrites one line in place, so the places found stay true.
  const renamed = editing(
    text,
    (doc) => repeatingIn(doc).map((steps) => ({ steps, last: 'keep' as const })),
    (lines, doc) =>
      repeatingIn(doc).reduce<Lines>((current, steps) => {
        const column = blockAt(current, steps)
        return column === undefined ? current : relabelColumn(current, column, to)
      }, lines)
  )
  return renamed ?? text
}

/** The display name the root of the file declares. */
export const rootDisplayName = (text: string): string | undefined => {
  const value = valueAt(readYaml(text), ['displayName'])
  return typeof value === 'string' ? value : undefined
}

/**
 * Set the app's display name at the root of the file: its line rewritten in
 * place, or added right after a one-line `name` (else after the root's last
 * line). `undefined` when `displayName` holds a block one line cannot replace.
 */
export const setRootDisplayName = (text: string, value: string): string | undefined =>
  editing(
    text,
    () => [{ steps: ['displayName'], last: 'keep' }],
    (lines) => {
      const root = rootBlock(lines)
      const name = findKey(lines, root, 'name')
      const afterName =
        findKey(lines, root, 'displayName') === undefined &&
        name !== undefined &&
        name.inline !== '' &&
        name.body.end <= name.body.start
      return afterName
        ? insertLines(lines, name.line + 1, [
            `${' '.repeat(root.indent)}displayName: ${renderFlowValue(value)}`,
          ])
        : setInlineKey(lines, root, 'displayName', value)
    }
  )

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
export const removeRootItem = (text: string, key: RootList, name: string): string | undefined =>
  editing(text, atRootItem(key, name), (lines) => {
    const at = rootItem(lines, key, name)
    if (at === undefined) return undefined
    const rest = withoutItem(lines, at.item)
    const list = findKey(rest, rootBlock(rest), key)
    if (list === undefined || sequenceItems(rest, list.body).length > 0) return rest
    return [...rest.slice(0, list.line), ...rest.slice(Math.max(list.body.end, list.line + 1))]
  })

/** Rewrite the item named `name` of a root list whole, in its own style. */
export const replaceRootItem = (
  text: string,
  key: RootList,
  name: string,
  value: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(text, atRootItem(key, name), (lines) => {
    const at = rootItem(lines, key, name)
    return at === undefined ? undefined : replacedItem(lines, at.item, at.body.indent, value)
  })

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
): string | undefined =>
  editing(text, atField(table, field), (lines) => {
    const at = fieldItem(lines, table, field)
    return at === undefined ? undefined : replacedItem(lines, at.item, at.body.indent, value)
  })

/** The items of a list as lines at `indent`: a mapping in the list's own style, anything else as a scalar. */
const optionLines = (
  options: readonly unknown[],
  indent: number,
  style: 'flow' | 'block'
): readonly string[] =>
  options.flatMap((option) =>
    typeof option === 'object' && option !== null
      ? itemLines(option as Readonly<Record<string, unknown>>, indent, style)
      : [`${' '.repeat(indent)}- ${renderFlowValue(option)}`]
  )

/** `lines` with the list in brackets opening at a place of line `line` given `options` after its own. */
const withFlowOptions = (
  lines: Lines,
  line: number,
  startIn: (text: string) => number | undefined,
  options: readonly unknown[]
): Lines | undefined => {
  const text = lines.slice(line).join('\n')
  const start = startIn(text)
  const longer = start === undefined ? undefined : appendToFlowList(text, start, options)
  return longer === undefined ? undefined : [...lines.slice(0, line), ...longer.split('\n')]
}

/** Where the brackets holding a field's options open: on the line of the key, or on the one below. */
const optionBrackets = (
  lines: Lines,
  found: YamlKey
): { readonly line: number; readonly column: number } | undefined => {
  if (found.inline !== '') {
    const written = lines[found.line] ?? ''
    const column = written.indexOf(
      found.inline,
      written.indexOf(found.written) + found.written.length
    )
    return { line: found.line, column }
  }
  const offset = lines
    .slice(found.body.start, found.body.end)
    .findIndex((line) => /^\s*[^\s#]/.test(line))
  const line = found.body.start + offset
  const column = (lines[line] ?? '').search(/\S/)
  return offset !== -1 && lines[line]?.[column] === '[' ? { line, column } : undefined
}

/**
 * Append choices to the `options` of a field, after the ones it has, which keep
 * their lines, their order and their comments. `undefined` when the field, or a
 * list of options, is not there to append to.
 */
export const appendFieldOptions = (
  text: string,
  table: string,
  field: string,
  options: readonly unknown[]
): string | undefined =>
  editing(text, atField(table, field), (lines) => {
    const item = fieldItem(lines, table, field)?.item
    if (item === undefined) return undefined
    const flow = item.end - item.start === 1 ? readFlowItem(lines[item.start] ?? '') : undefined
    if (flow !== undefined) {
      const startIn = (line: string) => flowValueStart(line, flow.prefix.length, 'options')
      return withFlowOptions(lines, item.start, startIn, options)
    }
    const found = findKey(lines, item, 'options')
    if (found === undefined) return undefined
    const brackets = optionBrackets(lines, found)
    if (brackets !== undefined)
      return withFlowOptions(lines, brackets.line, () => brackets.column, options)
    const { body } = found
    const added = optionLines(options, body.indent, styleOf(lines, body))
    return insertLines(lines, appendPoint(lines, body), added)
  })

/** Set `path` from the root of the document, opening each missing mapping on the way. */
export const setRootValue = (
  text: string,
  path: readonly [string, ...string[]],
  value: unknown
): string | undefined =>
  editing(
    text,
    () => [{ steps: path, last: 'keep' }],
    (lines) => setIn(lines, rootBlock(lines), path, value)
  )

/**
 * Append one item to the list `key` of the mapping `path` names from the root
 * (`['auth']`, `'roles'`), adding the list when it is absent. `undefined` when
 * the mapping is missing.
 */
export const appendNestedItem = (
  text: string,
  path: readonly string[],
  key: string,
  item: Readonly<Record<string, unknown>>
): string | undefined =>
  editing(
    text,
    () => [{ steps: [...path, key], last: 'open' }],
    (lines) => {
      const block = blockAt(lines, path)
      return block === undefined ? undefined : appendToList(lines, { block, key }, [item])
    }
  )
