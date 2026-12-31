/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import {
  CLIENT_RUNTIME_OUT_FILE,
  CLIENT_RUNTIME_SOURCE_PATH,
  escapeForTemplateLiteral,
  findDependencyLines,
  renderClientRuntimeModule,
} from './generate-embedded-client-runtime'

describe('findDependencyLines', () => {
  test.each([
    "import { x } from './x'",
    "import type { X } from './x'",
    "import './side-effect'",
    "import * as ns from 'ns'",
    "export { x } from './x'",
    "export * from './x'",
    "export type { X } from './x'",
    "} from './multi-line'",
    "const fs = require('node:fs')",
    "const mod = await import('./lazy')",
  ])('flags %s', (line) => {
    expect(findDependencyLines(`const a = 1\n${line}\n`)).toEqual([{ line: 2, text: line }])
  })

  test('ignores comments and ordinary exports', () => {
    const source = [
      '// import { x } from "./x"',
      ' * it must import nothing; require(nothing)',
      '/* import(x) */',
      'export const createClient = () => 1',
      'export type Options = { readonly baseUrl: string }',
      'export {}',
      "const label = 'imports'",
    ].join('\n')
    expect(findDependencyLines(source)).toEqual([])
  })
})

describe('renderClientRuntimeModule', () => {
  test('is deterministic and exports CLIENT_RUNTIME_SOURCE', () => {
    const source = 'export const a = `x${1}` // \\n\n'
    const rendered = renderClientRuntimeModule(source)
    expect(renderClientRuntimeModule(source)).toBe(rendered)
    expect(rendered).toContain('export const CLIENT_RUNTIME_SOURCE: string = `')
    expect(rendered).toContain('AUTO-GENERATED')
  })

  test('round-trips the source text through the escaped template literal', () => {
    const source = 'const s = `a ${b} \\ c`\nexport {}\n'
    const decoded = new Function(`return \`${escapeForTemplateLiteral(source)}\``)() as string
    expect(decoded).toBe(source)
  })

  test('refuses a runtime with a dependency, naming the line', () => {
    expect(() => renderClientRuntimeModule("export {}\nimport { x } from './x'\n")).toThrow(
      "line 2: import { x } from './x'"
    )
  })
})

describe('the committed payload', () => {
  test('is current with client/runtime.ts', () => {
    const source = readFileSync(CLIENT_RUNTIME_SOURCE_PATH, 'utf8')
    expect(readFileSync(CLIENT_RUNTIME_OUT_FILE, 'utf8')).toBe(renderClientRuntimeModule(source))
  })
})
