/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-raw-argv-read'

/** Behavioural contract for `sovrium/no-raw-argv-read`. */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-raw-argv-read': rule } } },
    rules: { 'sovrium/no-raw-argv-read': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/cli/commands/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('reports a raw flag read', () => {
  test.each([
    ['argv.includes', `const f = argv.includes('--force')`],
    ['argv.indexOf', `const v = argv[argv.indexOf('--out') + 1]`],
    ['args.includes', `const h = args.includes('--help')`],
    ['rawArgs.lastIndexOf', `const i = rawArgs.lastIndexOf('--config')`],
    ['argv.findIndex', `const i = argv.findIndex((a) => a.startsWith('--out='))`],
    ['process.argv.includes', `const w = process.argv.includes('--watch')`],
    ['Bun.argv.indexOf', `const i = Bun.argv.indexOf('--port')`],
    ['a flag held in a variable', `const i = argv.indexOf(flag)`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['rawArgvRead'])
  })
})

describe('SILENT', () => {
  test.each([
    ['indexing a positional', `const verb = argv[0]`],
    ['slicing', `const rest = Bun.argv.slice(2)`],
    ['iterating', `for (const a of argv) use(a)`],
    ['find over the vector', `const p = argv.find((a) => !a.startsWith('-'))`],
    ['includes on another array', `const ok = names.includes('--force')`],
    ['a computed member', `const i = argv['indexOf']('--x')`],
    ['process.argv[1]', `const entry = process.argv[1]`],
    ['parseFlags', `const flags = parseFlags(schema, argv)`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })
})
