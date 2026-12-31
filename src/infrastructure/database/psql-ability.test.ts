/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readPsqlAbility } from './psql-ability'

const RECENT = 'General\n  \\copyright             show terms\n  \\restrict RESTRICT_KEY\n'
const OLD = 'General\n  \\copyright             show terms\n  \\r                     reset\n'

/** What is made of a `psql` that gives these two answers, and the questions it was asked. */
const abilityOf = async (commands: string | undefined, version?: string) => {
  const asked: string[] = []
  const ability = await readPsqlAbility(
    '/srv/desk',
    new AbortController().signal,
    async ({ argv }) => {
      asked.push(argv.join(' '))
      return argv.includes('--version') ? version : commands
    }
  )
  return { ability, asked }
}

describe('readPsqlAbility', () => {
  test.each(['15.14', '16.10 (Debian 16.10-1.pgdg130+1)', '17.6', '18beta2'])(
    'a psql %s that lists the mode can replay',
    async (version) => {
      expect(await abilityOf(RECENT, `psql (PostgreSQL) ${version}\n`)).toEqual({
        ability: { kind: 'replays-sql-only' },
        asked: ['psql --help=commands', 'psql --version'],
      })
    }
  )

  test.each(['13.22', '14.19'])(
    'a psql %s is too old, though it lists the mode',
    async (version) => {
      expect((await abilityOf(RECENT, `psql (PostgreSQL) ${version}\n`)).ability).toEqual({
        kind: 'too-old',
        version,
      })
    }
  )

  test.each([undefined, 'something else 17.6\n'])(
    'one that lists the mode and says %p of its version gives no answer',
    async (printed) => {
      expect((await abilityOf(RECENT, printed)).ability).toEqual({ kind: 'no-answer' })
    }
  )

  test.each([
    ['psql (PostgreSQL) 16.9\n', '16.9'],
    ['psql (PostgreSQL) 16.9 (Debian 16.9-1.pgdg130+1)\n', '16.9'],
    ['psql (PostgreSQL) 14.18 (Homebrew)\n', '14.18'],
    ['psql (PostgreSQL) 18beta2\n', '18beta2'],
    ['something else 16.9\n', undefined],
    [undefined, undefined],
  ])('one that does not is too old: %p is version %p', async (printed, version) => {
    expect((await abilityOf(OLD, printed)).ability).toEqual({ kind: 'too-old', version })
  })

  test.each([undefined, '', 'psql: could not load its library\n'])(
    'one whose list is %p gives no answer',
    async (commands) => {
      expect((await abilityOf(commands, 'psql (PostgreSQL) 17.6\n')).ability).toEqual({
        kind: 'no-answer',
      })
    }
  )

  test('a failure to ask is no answer', async () => {
    const failing = readPsqlAbility('/srv/desk', new AbortController().signal, () =>
      Promise.reject(new Error('no temporary folder'))
    )
    expect(await failing).toEqual({ kind: 'no-answer' })
  })
})
