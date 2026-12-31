/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { SUBVERB_HANDLERS, extractSubverbs } from './cli-dispatch-table'
import { REPO_ROOT } from './drift/walk'

describe('extractSubverbs', () => {
  test('reads comparisons against `subcommand` or `verb`, and nothing else', () => {
    const source = [
      "if (subcommand === 'adopt') run()",
      "if (subcommand !== 'generate') fail()",
      "if ('push' === verb) run()",
      "if (scope === 'all') run()",
      'if (verb === undefined) fail()',
    ].join('\n')
    expect(extractSubverbs('a.ts', source)).toEqual(['adopt', 'generate', 'push'])
  })

  test('reads a SUBCOMMANDS array and the keys of a VERBS map', () => {
    const source = [
      "const SUBCOMMANDS = ['list', 'show'] as const",
      'const VERBS = { push, unset, "list": list }',
      "const OTHER = ['ignored']",
    ].join('\n')
    expect(extractSubverbs('a.ts', source)).toEqual(['list', 'push', 'show', 'unset'])
  })

  test('a handler in another shape yields nothing, which the gate fails on', () => {
    expect(extractSubverbs('a.ts', "switch (word) { case 'x': break }")).toEqual([])
  })

  test('every listed handler yields at least one verb on the real tree', () => {
    for (const [command, file] of Object.entries(SUBVERB_HANDLERS)) {
      const verbs = extractSubverbs(file, readFileSync(join(REPO_ROOT, file), 'utf8'))
      expect(verbs.length, `${command} → ${file}`).toBeGreaterThan(0)
    }
  })
})
