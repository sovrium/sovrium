/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appendPoint,
  dropEmptyFlow,
  findKey,
  indentOf,
  inlineScalar,
  insertLines,
  keyLines,
  readFlowItem,
  readKey,
  renderBlockEntry,
  renderDocument,
  renderFlowValue,
  renderKey,
  renderSequenceItem,
  rootBlock,
  sequenceItems,
  setInlineKey,
} from './yaml-line-edit'

const DOC = [
  '# Studio app',
  'name: atelier # the app',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - { id: 1, name: company, type: single-line-text }',
  '',
  '  - id: 2',
  '    name: invoices',
]

describe('findKey and sequenceItems', () => {
  test('find a root key with its inline value and comment', () => {
    const found = findKey(DOC, rootBlock(DOC), 'name')
    expect(found?.line).toBe(1)
    expect(found?.inline).toBe('atelier # the app')
    expect(inlineScalar(found?.inline ?? '')).toBe('atelier')
  })

  test('read the items of a sequence, the first key on the item line', () => {
    const tables = findKey(DOC, rootBlock(DOC), 'tables')
    const items = sequenceItems(DOC, tables?.body ?? rootBlock(DOC))
    expect(items.map((item) => item.start)).toEqual([3, 8])
    expect(findKey(DOC, items[1] ?? rootBlock(DOC), 'name')?.line).toBe(9)
    expect(findKey(DOC, items[0] ?? rootBlock(DOC), 'id')?.line).toBe(3)
  })

  test('answer undefined for a key that is not there', () => {
    expect(findKey(DOC, rootBlock(DOC), 'pages')).toBeUndefined()
  })
})

describe('flow items and rendering', () => {
  test('read a one-line flow item and keep the text around it', () => {
    const item = readFlowItem('      - { id: 1, name: company } # kept')
    expect(item?.value).toEqual({ id: 1, name: 'company' })
    expect(item?.prefix).toBe('      - ')
    expect(item?.suffix).toBe(' # kept')
    expect(readFlowItem('    name: clients')).toBeUndefined()
  })

  test('write plain words plain and quote anything YAML would read otherwise', () => {
    expect(renderFlowValue('Due date')).toBe('Due date')
    expect(renderFlowValue('/clients')).toBe('/clients')
    expect(renderFlowValue('yes: no')).toBe('"yes: no"')
    expect(renderFlowValue(['Draft', 'Paid'])).toBe('[Draft, Paid]')
    expect(renderFlowValue({ id: 3, name: 'phone' })).toBe('{ id: 3, name: phone }')
  })

  test('render nested values as blocks and flat items on one line', () => {
    expect(renderBlockEntry('access', { require: 'authenticated' }, 4)).toEqual([
      '    access:',
      '      require: authenticated',
    ])
    expect(renderSequenceItem({ id: 1, name: 'x' }, 2)).toEqual(['  - { id: 1, name: x }'])
    expect(renderSequenceItem({ name: 'p', access: { require: 'authenticated' } }, 2)).toEqual([
      '  - name: p',
      '    access:',
      '      require: authenticated',
    ])
  })
})

describe('renderDocument', () => {
  test('writes a mapping one key a line, and a list one item after another', () => {
    expect(renderDocument({ name: 'atelier', none: undefined })).toBe('name: atelier\n')
    expect(renderDocument([{ key: 'A' }, { name: 'b', deep: { c: 1 } }, 'word'])).toBe(
      '- { key: A }\n- name: b\n  deep:\n    c: 1\n- word\n'
    )
  })

  test.each([[{}], [[]]])(
    'keeps the brackets of %j, which a blank document would lose',
    (empty) => {
      expect(Bun.YAML.parse(renderDocument(empty))).toEqual(empty)
    }
  )
})

describe('setInlineKey', () => {
  test('rewrite an inline key in place, its comment kept', () => {
    const next = setInlineKey(DOC, rootBlock(DOC), 'name', 'lune')
    expect(next?.[1]).toBe('name: lune # the app')
    expect(next?.length).toBe(DOC.length)
  })

  test('add a missing key after the last content line of the block', () => {
    const tables = findKey(DOC, rootBlock(DOC), 'tables')
    const first = sequenceItems(DOC, tables?.body ?? rootBlock(DOC))[1] ?? rootBlock(DOC)
    const next = setInlineKey(DOC, first, 'label', 'Invoice')
    expect(next?.at(-1)).toBe('    label: Invoice')
  })

  test('refuse to flatten a key that holds a block', () => {
    expect(setInlineKey(DOC, rootBlock(DOC), 'tables', 'x')).toBeUndefined()
  })
})

describe('line helpers', () => {
  test('count indentation and insert lines', () => {
    expect(indentOf('    x')).toBe(4)
    expect(insertLines(['a', 'c'], 1, ['b'])).toEqual(['a', 'b', 'c'])
  })
})

describe('quoted keys and texts over several lines', () => {
  const QUOTED = [
    '"name": app',
    `'it''s': |`,
    '  name: not a key',
    '  # not a comment',
    'tables: # none yet',
    'name: again',
  ]

  test('a quoted key is found by the text it holds, each line declaring it named', () => {
    const root = rootBlock(QUOTED)
    expect(findKey(QUOTED, root, 'name')?.written).toBe('"name"')
    expect(findKey(QUOTED, root, "it's")?.line).toBe(1)
    expect(keyLines(QUOTED, root, 'name')).toEqual([0, 5])
    expect(readKey(`'it''s'`)).toBe("it's")
    expect(renderKey('a: b')).toBe('"a: b"')
  })

  test('a # line of a text is its content, so a new key goes after it', () => {
    const lines = ['a: |', '  one', '  # two', '', '# a comment']
    expect(appendPoint(lines, rootBlock(lines))).toBe(3)
  })

  test('a comment after the colon is no value', () => {
    expect(findKey(QUOTED, rootBlock(QUOTED), 'tables')?.inline).toBe('')
  })

  test('a value is rewritten with its key as it was quoted, a # inside its text no comment', () => {
    const lines = [`"label": 'Harbour: #1' # kept`]
    expect(setInlineKey(lines, rootBlock(lines), 'label', 'New')).toEqual([`"label": New # kept`])
  })

  test('empty brackets are dropped so entries can go below their key', () => {
    const lines = ['"pages": [ ] # none', 'forms: [a]']
    const root = rootBlock(lines)
    expect(dropEmptyFlow(lines, root, 'pages')).toEqual(['"pages": # none', 'forms: [a]'])
    expect(dropEmptyFlow(lines, root, 'forms')).toBe(lines)
  })
})

describe('sequenceItems', () => {
  test('read a marker followed by several spaces, and one alone on its line', () => {
    const lines = ['a:', '  -   id: 1', '      name: x', '  -', '    id: 2']
    const items = sequenceItems(
      lines,
      findKey(lines, rootBlock(lines), 'a')?.body ?? rootBlock(lines)
    )
    expect(items).toHaveLength(2)
    expect(items.map((item) => findKey(lines, item, 'id')?.inline)).toEqual(['1', '2'])
  })
})
