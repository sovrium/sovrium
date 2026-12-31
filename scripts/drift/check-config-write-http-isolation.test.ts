/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  isForbidden,
  reachForbidden,
  runConfigWriteHttpIsolation,
  runtimeImports,
} from './check-config-write-http-isolation'

describe('reachForbidden', () => {
  test('every canary reaches its verdict', () => {
    for (const canary of CANARIES) {
      expect(reachForbidden(canary.input).violations.length > 0, canary.name).toBe(
        canary.expect === 'flag'
      )
    }
  })

  test('a violation prints the whole chain from the route', () => {
    const files = new Map([
      ['src/presentation/api/x/routes.ts', "import '@/application/use-cases/x/a'\n"],
      ['src/application/use-cases/x/a.ts', "export * from '@/cli/commands/op'\n"],
      ['src/cli/commands/op.ts', 'export const op = 1\n'],
    ])
    expect(
      reachForbidden({ files, roots: ['src/presentation/api/x/routes.ts'] }).violations
    ).toEqual([
      [
        'src/presentation/api/x/routes.ts',
        'src/application/use-cases/x/a.ts',
        'src/cli/commands/op.ts',
      ],
    ])
  })
})

const HAS_ABC = new Set(['src/a.ts', 'src/b.ts', 'src/c.ts'])
const hasAbc = (path: string): boolean => HAS_ABC.has(path)

describe('runtimeImports', () => {
  test('an export type and an import type are not edges; a side-effect import is', () => {
    const text = "import type { A } from './a'\nexport type { B } from './b'\nimport './c'\n"
    expect(runtimeImports('src/x.ts', text, hasAbc)).toEqual(['src/c.ts'])
  })
})

describe('isForbidden', () => {
  test.each([
    ['src/cli/commands/mcp-config-write.ts', true],
    ['src/cli/commands/mcp-config-write-atomic.ts', true],
    ['src/cli/commands/op.ts', true],
    ['src/cli/commands/op/run-operation.ts', true],
    ['src/cli/commands/config-parts-write.ts', true],
    ['src/cli/commands/config-parts-write.test.ts', false],
    ['src/cli/commands/mcp.ts', false],
    ['src/cli/commands/option-parsing.ts', false],
  ])('%s -> %p', (path, expected) => {
    expect(isForbidden(path)).toBe(expected)
  })
})

describe('runConfigWriteHttpIsolation on this tree', () => {
  test('no route reaches the write pipeline today', () => {
    expect(runConfigWriteHttpIsolation()).toEqual({ ok: true, report: '' })
  }, 60_000)
})
