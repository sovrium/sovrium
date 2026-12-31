/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-repository-in-route'

/**
 * Behavioural contract for `sovrium/no-repository-in-route`. The config
 * carries an explicit `files` glob and the TypeScript parser: without them
 * nothing is linted and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-repository-in-route': rule } } },
    rules: { 'sovrium/no-repository-in-route': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/presentation/api/tables/x-routes.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages
}

const IMPORT =
  "import { AuthRepository, TeamRepository } from '@/application/ports/repositories/auth'\n"

describe('a repository put to work in a route is reported', () => {
  test('yield*, yield* .pipe, .use, Effect.service and Effect.flatMap, one report each', () => {
    const messages = lint(
      IMPORT +
        'const a = Effect.gen(function* () { const repo = yield* AuthRepository; return repo })\n' +
        'const b = Effect.gen(function* () { return yield* TeamRepository.pipe(Effect.orDie) })\n' +
        'const c = TeamRepository.use((r) => r.findTeamById(id))\n' +
        'const d = Effect.service(AuthRepository)\n' +
        'const e = Effect.flatMap(AuthRepository, (r) => r.findUser(id))'
    )
    expect(messages.map((m) => m.messageId)).toEqual([
      'repositoryInRoute',
      'repositoryInRoute',
      'repositoryInRoute',
      'repositoryInRoute',
      'repositoryInRoute',
    ])
  })

  test('the message names the tag, the use-case shape and the doc', () => {
    const [message] = lint(IMPORT + 'const d = Effect.service(AuthRepository)')
    expect(message?.message).toContain('`AuthRepository`')
    expect(message?.message).toContain('runHandlerEffect(c, respondWith(')
    expect(message?.message).toContain('use-case-conventions.md § Thin routes')
  })
})

describe('silent', () => {
  test('provideService, a type import, an instance method, a local name, a use-case', () => {
    expect(
      lint(
        IMPORT +
          "import type { RecordRepository } from '@/application/ports/repositories/tables'\n" +
          "import { type FileRepository, readFile } from '@/application/use-cases/buckets'\n" +
          'const a = program.pipe(Effect.provideService(AuthRepository, live))\n' +
          'const b = (repo: RecordRepository) => repo.findById(id)\n' +
          'const c = Effect.gen(function* () { return yield* readFile(id) })\n' +
          'const d = (authRepository: Repo) => authRepository.findUserRole(subject)\n' +
          'type F = FileRepository'
      )
    ).toEqual([])
  })

  test('a tag-shaped name that is not imported is not a tag', () => {
    expect(
      lint(
        'const LocalRepository = make()\nconst a = Effect.gen(function* () { return yield* LocalRepository })'
      )
    ).toEqual([])
  })
})
