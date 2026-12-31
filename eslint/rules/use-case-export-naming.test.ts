/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './use-case-export-naming'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'use-case-export-naming': rule } } },
    rules: { 'sovrium/use-case-export-naming': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const messagesOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/application/use-cases/tables/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.message)
}

describe('reports a PascalCase function or program export', () => {
  test.each([
    ['a function declaration', 'export function ListFavorites() { return 1 }'],
    ['an arrow', 'export const AddFavorite = (id: string) => id'],
    ['a function expression', 'export const RemoveFavorite = function () { return 1 }'],
    [
      'an Effect.gen program',
      'export const GetActivityById = Effect.gen(function* () { return 1 })',
    ],
    [
      'a named Effect.fn',
      "export const BuildFormsList = Effect.fn('forms.list')(function* () { return 1 })",
    ],
    [
      'an Effect value annotated Effect.Effect',
      'export const LoadConfig: Effect.Effect<number> = Effect.succeed(1).pipe(Effect.map((n) => n))',
    ],
    [
      'an Effect value annotated with a bare Effect',
      'export const LoadConfig: Effect<number> = pipe(source, map(f))',
    ],
  ])('%s', (_label, source) => {
    expect(messagesOf(source)).toHaveLength(1)
  })

  test('the message suggests the camelCase spelling', () => {
    expect(messagesOf('export const ListFavorites = () => 1')[0]).toContain('`listFavorites`')
  })
})

describe('SILENT', () => {
  test.each([
    ['a camelCase verb', 'export const listFavorites = () => 1'],
    ['a class', 'export class FooError extends Error {}'],
    ['a schema', 'export const FooSchema = Schema.Struct({})'],
    ['a plain constant', 'export const MAX_ROWS = 100'],
    [
      'a camelCase Effect value',
      'export const loadConfig: Effect.Effect<number> = Effect.succeed(1)',
    ],
    ['a PascalCase Layer', 'export const RepoLive: Layer.Layer<Repo> = Layer.succeed(Repo, impl)'],
    ['a Context tag built by a call', "export const Repo = Context.GenericTag('Repo')"],
    ['a type', 'export type Foo = { readonly a: string }'],
    ['an unexported PascalCase function', 'function Helper() { return 1 }'],
  ])('%s', (_label, source) => {
    expect(messagesOf(source)).toEqual([])
  })
})
