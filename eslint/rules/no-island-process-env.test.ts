/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-island-process-env'

/**
 * Behavioural contract for `sovrium/no-island-process-env`. Fixtures are linted
 * as `.tsx` with JSX enabled, because most islands are `.tsx` and that is
 * where a `no-restricted-syntax` selector would have been dead.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-island-process-env': rule } } },
    rules: { 'sovrium/no-island-process-env': 'error' },
    languageOptions: {
      parser,
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/probe-island.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('reports a read of the server environment', () => {
  test.each([
    ['process.env.X', `const k = process.env.API_KEY`],
    ['process["env"]', `const k = process['env'].API_KEY`],
    ['globalThis.process.env', `const k = globalThis.process.env.API_KEY`],
    ['Bun.env', `const k = Bun.env.API_KEY`],
    ['import.meta.env', `const k = import.meta.env.API_KEY`],
    ['destructured from process', `const { env } = process`],
    ['inside JSX', `export const A = () => <div data-x={process.env.X} />`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['envInIsland'])
  })
})

describe('SILENT', () => {
  test.each([
    ['an env member on another object', `const e = config.env`],
    ['a process member other than env', `const p = process.platform`],
    ['destructuring something else', `const { platform } = process`],
    ['island props', `const k = props.apiBase`],
    ['a declaration with no initializer', `declare const css: string`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })
})
