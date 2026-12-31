/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-ambient-env'

/**
 * Behavioural contract for `sovrium/no-ambient-env`. The config carries an
 * explicit `files` glob and the TypeScript parser: without them nothing is
 * linted and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-ambient-env': rule } } },
    rules: { 'sovrium/no-ambient-env': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/application/use-cases/x/y.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages
}

describe('an ambient read is reported', () => {
  test('a read, a computed read, Bun.env, globalThis and import.meta, one report each', () => {
    const messages = lint(
      "const a = process.env.PORT\nconst b = process.env['HOST']\nconst c = Bun.env.X\n" +
        'const d = globalThis.process.env.Y\nconst e = import.meta.env.Z'
    )
    expect(messages.map((m) => m.messageId)).toEqual([
      'ambientEnv',
      'ambientEnv',
      'ambientEnv',
      'ambientEnv',
      'ambientEnv',
    ])
  })

  test('a default parameter value and a pass-through argument', () => {
    const messages = lint(
      'export const f = (env: Readonly<Record<string, string | undefined>> = process.env) => env.X\n' +
        'export const g = () => parseServerEnv(process.env)'
    )
    expect(messages).toHaveLength(2)
  })

  test('destructuring env out of process or Bun', () => {
    expect(lint('const { env } = process\nconst { env: e2 } = Bun')).toHaveLength(2)
  })

  test('the message names the services, the parameter fix and the doc', () => {
    const [message] = lint('const a = process.env.PORT')
    expect(message?.message).toContain('yield* ProcessEnv')
    expect(message?.message).toContain('ServerEnv')
    expect(message?.message).toContain('docs/architecture/claude-md/how-to-change.md §8')
  })
})

describe('silent', () => {
  test('a parser given the record, a yielded service, a type position, other members', () => {
    expect(
      lint(
        'export const parse = (env: Readonly<Record<string, string | undefined>>) => env.PORT\n' +
          'const program = Effect.gen(function* () { const env = yield* ProcessEnv; return env.X })\n' +
          'type Env = typeof process.env\n' +
          'const a = process.argv\nconst b = config.env\nconst c = "process.env.X"'
      )
    ).toEqual([])
  })
})
