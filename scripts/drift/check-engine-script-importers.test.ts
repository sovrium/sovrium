/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  declaresEntryPoint,
  evaluateImporters,
  internalReferences,
  runEngineScriptImporters,
  ENGINE_SCRIPT_IMPORTERS,
  ENGINE_SCRIPT_MODULE,
  IMPORTER_CANARIES,
} from './check-engine-script-importers'

const DEFINING_MODULE = {
  path: ENGINE_SCRIPT_MODULE,
  text:
    '/** engine-written text only */\n' +
    'export const execEngineScript = async (): Promise<void> => {}\n',
}

describe('evaluateImporters', () => {
  test('passes with no importer and an empty list', () => {
    expect(evaluateImporters([DEFINING_MODULE], new Map()).ok).toBe(true)
  })

  test('fails on an importer the list does not admit, naming it', () => {
    const outcome = evaluateImporters(
      [
        DEFINING_MODULE,
        {
          path: 'src/infrastructure/database/schema/x.ts',
          text: "import { execEngineScript } from '../sql/dialect-ddl'\n",
        },
      ],
      new Map()
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/infrastructure/database/schema/x.ts')
  })

  test('passes an admitted importer', () => {
    const path = 'src/infrastructure/database/schema/x.ts'
    const outcome = evaluateImporters(
      [DEFINING_MODULE, { path, text: "import { execEngineScript } from '../sql/dialect-ddl'\n" }],
      new Map([[path, 'runs the engine-written FTS script whole']])
    )
    expect(outcome.ok).toBe(true)
  })

  test('fails on a stale entry', () => {
    const path = 'src/infrastructure/database/schema/gone.ts'
    const outcome = evaluateImporters([DEFINING_MODULE], new Map([[path, 'reason']]))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('stale')
    expect(outcome.report).toContain(path)
  })
})

describe('the defining module', () => {
  test('its own declaration is not a use', () => {
    expect(internalReferences(DEFINING_MODULE)).toEqual([])
    expect(declaresEntryPoint(DEFINING_MODULE)).toBe(true)
  })

  test('a non-exported or renamed entry point is not found', () => {
    expect(
      declaresEntryPoint({ path: ENGINE_SCRIPT_MODULE, text: 'const execEngineScript = 1\n' })
    ).toBe(false)
    expect(
      declaresEntryPoint({ path: ENGINE_SCRIPT_MODULE, text: 'export const runScript = 1\n' })
    ).toBe(false)
  })
})

describe('canaries', () => {
  test('every canary holds', () => {
    expect(() =>
      runCanaries('test', IMPORTER_CANARIES, (source) => !evaluateImporters([source], new Map()).ok)
    ).not.toThrow()
  })
})

describe('the real tree', () => {
  test(
    'is green with the committed list',
    () => {
      expect(ENGINE_SCRIPT_IMPORTERS).toBeInstanceOf(Map)
      const outcome = runEngineScriptImporters()
      expect(outcome.report).toContain('Engine Script Importers')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
