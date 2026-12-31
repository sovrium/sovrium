/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/** The specifiers a file loads at run time: type-only imports are not loaded. */
const runtimeImportsOf = (file: string): readonly string[] =>
  new Bun.Transpiler({ loader: 'tsx' })
    .scanImports(readFileSync(file, 'utf8'))
    .map(({ path }) => path)

describe('the proposal controls chunk', () => {
  const entry = join(import.meta.dir, 'proposal-controls.tsx')

  test('is a leaf: it loads no data-table module and not the shared toast', () => {
    const imports = runtimeImportsOf(entry)
    expect(imports.filter((path) => path.startsWith('./island/'))).toEqual([])
    expect(imports.filter((path) => path.endsWith('runtime/client-toast'))).toEqual([])
    expect(
      imports.filter((path) => path.startsWith('./') && path !== './proposal-controls')
    ).toEqual([])
  })

  test('loads react and, of its own app, only the module that sends its two requests', () => {
    const imports = [...new Set(runtimeImportsOf(entry))]
    expect(imports.filter((path) => path.startsWith('.') || path.startsWith('@/'))).toEqual([
      '../runtime/ai-proposal-review',
    ])
    expect(
      imports.filter((path) => !path.startsWith('.')).every((path) => path.startsWith('react'))
    ).toBe(true)
  })
})
