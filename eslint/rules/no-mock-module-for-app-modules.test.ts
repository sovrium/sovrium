/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-mock-module-for-app-modules'

/**
 * Behavioural contract for `sovrium/no-mock-module-for-app-modules`.
 *
 * The `@/infrastructure/database` barrel is CLAUDE.md's one exception, and it
 * holds ONLY inside `mockDatabaseBarrel`'s own file. Fixtures are linted as
 * `.ts` under an explicit `files` glob: without one a `.ts` filename lints
 * nothing, and every "no report" case would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-mock-module-for-app-modules': rule } } },
    rules: { 'sovrium/no-mock-module-for-app-modules': 'error' },
  },
] as unknown as Linter.Config[]

const HELPER = 'src/infrastructure/database/drizzle/mock-database-barrel.ts'
const ANY_TEST = 'src/infrastructure/auth/better-auth/org-team-seeder.test.ts'

const idsOf = (body: string, filename: string = ANY_TEST): readonly string[] => {
  const messages = linter.verify(`import { mock } from 'bun:test'\n${body}`, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(`Fixture failed to parse: ${fatal[0]?.message}`)
  return messages.map((m) => m.messageId ?? '?')
}

describe('no-mock-module-for-app-modules', () => {
  test('flags an alias, a relative and a src/ specifier', () => {
    expect(idsOf(`mock.module('@/infrastructure/email/email-service', () => ({}))`)).toEqual([
      'appModuleMock',
    ])
    expect(idsOf(`mock.module('./sibling', () => ({}))`)).toEqual(['appModuleMock'])
    expect(idsOf(`mock.module('../parent/x', () => ({}))`)).toEqual(['appModuleMock'])
    expect(idsOf(`mock.module('src/domain/x', () => ({}))`)).toEqual(['appModuleMock'])
  })

  test('flags a path BENEATH the database barrel, which bypasses the exception', () => {
    expect(idsOf(`mock.module('@/infrastructure/database/drizzle/db', () => ({}))`)).toEqual([
      'appModuleMock',
    ])
  })

  test('flags a non-literal specifier, whose exception cannot be verified', () => {
    expect(idsOf(`const p = '@/x'; mock.module(p, () => ({}))`)).toEqual(['appModuleMock'])
  })

  test('allows the database barrel inside the mockDatabaseBarrel helper file', () => {
    expect(idsOf(`mock.module('@/infrastructure/database', () => ({}))`, HELPER)).toEqual([])
  })

  test('flags the database barrel in any other file, the helper test included', () => {
    const barrel = `mock.module('@/infrastructure/database', () => ({}))`
    expect(idsOf(barrel)).toEqual(['barrelMockOutsideHelper'])
    expect(
      idsOf(barrel, 'src/infrastructure/database/drizzle/mock-database-barrel.test.ts')
    ).toEqual(['barrelMockOutsideHelper'])
    expect(idsOf(barrel, 'src/x/mock-database-barrel.ts')).toEqual(['barrelMockOutsideHelper'])
  })

  test('the helper file is exempt for the barrel only, never for other app modules', () => {
    expect(idsOf(`mock.module('@/infrastructure/email/x', () => ({}))`, HELPER)).toEqual([
      'appModuleMock',
    ])
    expect(
      idsOf(`mock.module('@/infrastructure/database/drizzle/db', () => ({}))`, HELPER)
    ).toEqual(['appModuleMock'])
  })

  test('allows a third-party package specifier', () => {
    expect(idsOf(`mock.module('nodemailer', () => ({}))`)).toEqual([])
  })

  test('ignores calls that are not mock.module', () => {
    expect(idsOf(`other.module('@/x', () => ({})); mock.fn('@/x')`)).toEqual([])
  })
})
