/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CANARIES,
  OPERATIONS_MODULE,
  OP_COMMAND_FILE,
  parityFindings,
  runAgentToolParity,
  type ParityInput,
} from './check-agent-tool-parity'

const roots: string[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/**
 * A throwaway tree holding only the files the check reads. Under the
 * repository's ignored `.cache/`, so the table it imports resolves `effect`.
 */
const tree = (files: Readonly<Record<string, string>>): string => {
  mkdirSync(join(REPO_ROOT, '.cache'), { recursive: true })
  const root = mkdtempSync(join(REPO_ROOT, '.cache', 'agent-tool-parity-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

/**
 * The served list is the REAL `compileConfigTools`, which serves the real
 * operations, so the fixture's names must be ones it can never serve: a name
 * the real table also holds would be compared on its real keys and stop
 * proving the "not served" finding.
 */
const TABLE = `import * as Schema from 'effect/Schema'
export const CORE_EDIT_OPERATIONS = [
  { name: 'fixture_add_widget', arguments: Schema.Struct({ entity: Schema.String, name: Schema.String }) },
  { name: 'fixture_find_widget', arguments: Schema.Struct({ query: Schema.String }) },
]
`

describe('parityFindings', () => {
  test('every canary reaches its verdict', () => {
    for (const canary of CANARIES) {
      expect(parityFindings(canary.input).length > 0, canary.name).toBe(canary.expect === 'flag')
    }
  })

  test('names a duplicate, a non-snake name and a non-struct argument', () => {
    const input: ParityInput = {
      operations: [
        { name: 'addField', argumentKeys: undefined },
        { name: 'addField', argumentKeys: undefined },
      ],
      tools: [],
      configToolNames: new Set(),
      appName: 'app',
      opCommandImportsTable: true,
    }
    const findings = parityFindings(input)
    expect(findings).toContain('operation "addField" is listed twice in the table')
    expect(findings).toContain('operation "addField" is not snake_case')
    expect(findings).toContain(
      'operation "addField": its arguments are not an Effect Schema struct'
    )
  })
})

describe('runAgentToolParity on a tree', () => {
  test('the real tree is in parity, so the enforcing run passes', async () => {
    const outcome = await runAgentToolParity()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })

  test('a tree with no table FAILS, naming the missing table', async () => {
    const outcome = await runAgentToolParity({ root: tree({}) })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      `no operations table: expected EDIT_OPERATIONS or CORE_EDIT_OPERATIONS in ${OPERATIONS_MODULE}`
    )
  })

  test('a real table is imported: each unserved operation and the missing verb are named', async () => {
    const outcome = await runAgentToolParity({ root: tree({ [OPERATIONS_MODULE]: TABLE }) })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'operation "fixture_add_widget" is not served as the MCP tool app_fixture_add_widget'
    )
    expect(outcome.report).toContain(
      'operation "fixture_find_widget" is not served as the MCP tool app_fixture_find_widget'
    )
    expect(outcome.report).not.toContain('not an Effect Schema struct')
    expect(outcome.report).toContain('no `sovrium op` verb')
  })

  test('a verb that imports the table is accepted; one that does not is named', async () => {
    const importing = await runAgentToolParity({
      root: tree({
        [OPERATIONS_MODULE]: TABLE,
        [OP_COMMAND_FILE]:
          "import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config/edit-operations'\nexport const x = CORE_EDIT_OPERATIONS\n",
      }),
    })
    expect(importing.report).not.toContain('sovrium op')
    const separate = await runAgentToolParity({
      root: tree({
        [OPERATIONS_MODULE]: TABLE,
        [OP_COMMAND_FILE]: "export const VERBS = ['fixture_add_widget']\n",
      }),
    })
    expect(separate.ok).toBe(false)
    expect(separate.report).toContain('does not import')
  })
})
