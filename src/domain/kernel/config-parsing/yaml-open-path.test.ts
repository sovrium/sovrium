/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appendPoint, insertLines } from './yaml-line-edit'
import { blockAt, editInAnyLayout, itemSteps, placeName, readYaml } from './yaml-open-path'

/** `text` with `item` added to the list at `steps`. */
const added = (text: string, steps: readonly (string | number)[], item: string) =>
  editInAnyLayout(
    text,
    () => [{ steps, last: 'open' }],
    (lines) => {
      const block = blockAt(lines, steps)
      return block === undefined
        ? undefined
        : insertLines(lines, appendPoint(lines, block), [`${' '.repeat(block.indent)}- ${item}`])
    }
  )

const textOf = (edit: ReturnType<typeof editInAnyLayout>): string => {
  if (!edit.ok) throw new Error(`refused: ${JSON.stringify(edit.problem)}`)
  return edit.text
}

describe('editInAnyLayout', () => {
  test('opens only the collections on the way, each entry as it was written', () => {
    const text = `name: a # who\ntables: [{ id: 1, name: 'x, y' }, {id: 2}] # all\npages: [{ name: "p" }]\n`
    expect(textOf(added(text, ['tables'], '{ id: 3 }'))).toBe(
      `name: a # who\ntables: # all\n  - { id: 1, name: 'x, y' }\n  - {id: 2}\n  - { id: 3 }\npages: [{ name: "p" }]\n`
    )
  })

  test('opens a whole document written in braces, and one written as JSON', () => {
    expect(textOf(added(`{ name: a, tables: [1] }\n`, ['tables'], '2'))).toBe(
      'name: a\ntables:\n  - 1\n  - 2\n'
    )
    const json = JSON.stringify({ name: 'a: b', tables: [{ id: '1' }] }, undefined, 2)
    expect(textOf(added(json, ['tables'], '2'))).toBe(
      '"name": "a: b"\n"tables":\n  - {\n      "id": "1"\n    }\n  - 2'
    )
  })

  test('keeps the comments of a list in brackets over several lines', () => {
    const text = 'a: [\n  # first\n  1, # one\n  2, # two\n  # last\n]\n'
    expect(textOf(added(text, ['a'], '3'))).toBe(
      'a:\n  # first\n  - 1 # one\n  - 2 # two\n  - 3\n  # last\n'
    )
  })

  test('keeps the ending of each line, and the byte order mark', () => {
    expect(textOf(added('\uFEFFa:\r\n  - 1\r\nb: 2\r\n', ['a'], '2'))).toBe(
      '\uFEFFa:\r\n  - 1\r\n  - 2\r\nb: 2\r\n'
    )
  })

  test('refuses a key written twice, with the lines of the file', () => {
    expect(added('a:\n  - 1\nb: 2\n"a":\n  - 3\n', ['a'], '2')).toEqual({
      ok: false,
      problem: { kind: 'twice', at: 'a', lines: [1, 4] },
    })
    expect(added('{ a: [1], a: [3] }', ['a'], '2')).toEqual({
      ok: false,
      problem: { kind: 'twice', at: 'a', lines: [] },
    })
  })

  test('refuses a place kept in another file, and one no line reads as', () => {
    const elsewhere = added('t:\n  - { $ref: ./t.yaml }\n', ['t', 0, 'fields'], '2')
    expect(elsewhere).toMatchObject({ problem: { kind: 'elsewhere', at: 't[0]', lines: [2] } })
    expect(added('? a\n: - 1\n', ['a'], '2')).toMatchObject({
      problem: { kind: 'unreadable', at: 'a' },
    })
    expect(added('a: [1\n', ['a'], '2')).toMatchObject({ problem: { kind: 'unreadable', at: '' } })
  })
})

describe('places', () => {
  test('are named, found by the name of an item, and read', () => {
    const doc = readYaml('tables: [{ name: a }, { name: b }]')
    expect(itemSteps(doc, 'tables', 'name', 'b')).toEqual(['tables', 1])
    expect(itemSteps(doc, 'tables', 'name', 'c')).toBeUndefined()
    expect(placeName(['tables', 1, 'fields'])).toBe('tables[1].fields')
    expect(readYaml('a: [')).toBeUndefined()
  })
})
