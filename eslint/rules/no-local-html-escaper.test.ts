/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { existsSync } from 'node:fs'
import { HTML_ESCAPER_ALLOWANCES } from '../security.config'
import rule from './no-local-html-escaper'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-local-html-escaper': rule } } },
    rules: { 'sovrium/no-local-html-escaper': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lines = (source: string): readonly number[] => {
  const messages = linter.verify(source, config, 'src/presentation/render/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.line)
}

describe('reports a local escaper', () => {
  test.each([
    [
      'a replace chain',
      `const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')`,
    ],
    [
      'one that omits `>`',
      `function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;') }`,
    ],
    ['an escape map at module level', `const MAP = { '&': '&amp;', '<': '&lt;' }`],
    [
      'template literals without interpolation',
      'const e = (s) => s.replace(/&/g, `&amp;`).replace(/</g, `&lt;`)',
    ],
  ])('%s', (_label, source) => {
    expect(lines(source)).toHaveLength(1)
  })

  test('attributes to the INNERMOST function, so the enclosing renderer is not reported', () => {
    const source = [
      'export function render(x) {',
      "  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')",
      '  return `<p>${esc(x)}</p>`',
      '}',
    ].join('\n')
    expect(lines(source)).toEqual([2])
  })
})

describe('SILENT', () => {
  test.each([
    ['one entity alone', `const amp = (s) => s.replace(/&/g, '&amp;')`],
    ['entities in two different functions', `const a = () => '&amp;'; const b = () => '&lt;'`],
    ['a longer string that contains an entity', `const t = () => 'Tom &amp; Jerry &lt;3'`],
    ['an interpolated template', 'const t = (x) => `&amp;${x}&lt;`'],
  ])('%s', (_label, source) => {
    expect(lines(source)).toEqual([])
  })
})

describe('the allow option', () => {
  const FILE = 'src/presentation/render/probe.ts'
  const ESCAPER = `const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')`
  const verify = (source: string, allow: readonly unknown[]) =>
    linter.verify(
      source,
      [
        {
          ...(config[0] as Linter.Config),
          rules: { 'sovrium/no-local-html-escaper': ['error', { allow }] },
        },
      ] as unknown as Linter.Config[],
      `${process.cwd()}/${FILE}`
    )
  const reason = 'XML, a different grammar from the HTML escaper'

  test('excuses the named owner in the named file', () => {
    expect(verify(ESCAPER, [{ file: FILE, name: 'escapeXml', reason }])).toEqual([])
  })

  test('a second escaper in an allowed file still reports', () => {
    const source = `${ESCAPER}\nconst esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')`
    const messages = verify(source, [{ file: FILE, name: 'escapeXml', reason }])
    expect(messages.map((m) => m.messageId)).toEqual(['localEscaper'])
  })

  test('the same name in another file is not excused', () => {
    const messages = verify(ESCAPER, [{ file: 'src/other.ts', name: 'escapeXml', reason }])
    expect(messages.map((m) => m.messageId)).toEqual(['localEscaper'])
  })

  test('an allowance that matches no escaper reports as stale', () => {
    const messages = verify('const x = 1', [{ file: FILE, name: 'escapeXml', reason }])
    expect(messages.map((m) => m.messageId)).toEqual(['staleAllowance'])
  })

  test('names a function declaration and a module-level map', () => {
    const source = [
      "function escapeXml(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;') }",
      "const XML_ESCAPES = { '&': '&amp;', '<': '&lt;' }",
    ].join('\n')
    const allow = [
      { file: FILE, name: 'escapeXml', reason },
      { file: FILE, name: 'XML_ESCAPES', reason },
    ]
    expect(verify(source, allow)).toEqual([])
  })
})

describe('the enforced allow-list (eslint/security.config.ts)', () => {
  test('every allowance names a file that exists, with a reason', () => {
    const bad = HTML_ESCAPER_ALLOWANCES.filter(
      (entry) => !existsSync(entry.file) || entry.reason.length < 20
    )
    expect(bad).toEqual([])
  })
})
