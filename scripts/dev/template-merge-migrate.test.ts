/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { joinedText, joinMigrate } from './template-merge-migrate'

const join = (target: string, folded: string) =>
  joinMigrate({ path: 'target.yaml', text: target }, { path: 'folded.yaml', text: folded })

const joined = (target: string, folded: string) => {
  const result = join(target, folded)
  if ('error' in result) throw new Error(result.error)
  return { ...result, text: joinedText(result.lines) }
}

const BREW = 'title: Shop\nmigrate:\n  tool: Brew\n  steps:\n    - Export it.\n'
const TOOLO =
  'title: Stock\nmigrate:\n  # The key comes first.\n  tool: Toolo\n  steps:\n' +
  "    - 'Copy the key' # shown once\n  notes: |\n    The form stays.\n\n    # not a comment\n      indented\n"

/** `TOOLO` as an item with its dash in column 2. */
const TOOLO_ITEM =
  '  # The key comes first.\n  - tool: Toolo\n    steps:\n' +
  "      - 'Copy the key' # shown once\n    notes: |\n      The form stays.\n\n      # not a comment\n        indented\n"

describe('joinMigrate', () => {
  test('two single forms become a list, comments and block text as written', () => {
    const { text, added, kept } = joined(BREW, TOOLO)
    expect(text).toBe(
      'title: Shop\nmigrate:\n  - tool: Brew\n    steps:\n      - Export it.\n' + TOOLO_ITEM
    )
    expect({ added, kept }).toEqual({ added: ['Toolo'], kept: [] })
  })

  test('a list takes the new entry at its own indentation, before the keys that follow', () => {
    const target =
      'migrate:\n- tool: Brew\n  steps: []\n- tool: Other\n  steps: []\n\n# The rest.\nenv: []\n'
    const folded = 'migrate:\n    - tool: Toolo\n      steps: [Go.]\n'
    expect(joined(target, folded).text).toBe(
      'migrate:\n- tool: Brew\n  steps: []\n- tool: Other\n  steps: []\n' +
        '- tool: Toolo\n  steps: [Go.]\n\n# The rest.\nenv: []\n'
    )
  })

  test('of a list, only the tools the target does not explain come, with their comments', () => {
    const folded =
      'migrate:\n  # One.\n  - tool: " brew"\n    steps: [no]\n  # Two.\n  - tool: Toolo\n    steps: [Go.]\n'
    const { text, added, kept } = joined(BREW, folded)
    expect(text).toBe(
      'title: Shop\nmigrate:\n  - tool: Brew\n    steps:\n      - Export it.\n' +
        '  # Two.\n  - tool: Toolo\n    steps: [Go.]\n'
    )
    expect({ added, kept }).toEqual({ added: ['Toolo'], kept: [' brew'] })
  })

  test('nothing new leaves the target byte for byte', () => {
    expect(joined(BREW, BREW).text).toBe(BREW)
    expect(joined(BREW, 'title: Stock\n')).toMatchObject({ text: BREW, added: [], kept: [] })
  })

  test('a target that explains no tool gains the key', () => {
    expect(joined('title: Shop\n', TOOLO).text).toBe(`title: Shop\nmigrate:\n${TOOLO_ITEM}`)
  })

  test('each line says where it is today', () => {
    const { lines } = joined(BREW, TOOLO)
    expect(lines[2]).toEqual({ text: '  - tool: Brew', path: 'target.yaml', line: 3 })
    expect(lines[6]).toEqual({ text: '  - tool: Toolo', path: 'folded.yaml', line: 4 })
  })

  test('a shape it cannot move is an error that names the file', () => {
    expect(join('migrate: { tool: Brew }\n', TOOLO)).toEqual({
      error: 'target.yaml: its `migrate` is written in a shape this command cannot edit',
    })
    expect(join(BREW, 'migrate: [{ tool: Toolo }]\n')).toEqual({
      error: 'folded.yaml: its `migrate` is written in a shape this command cannot edit',
    })
  })
})
