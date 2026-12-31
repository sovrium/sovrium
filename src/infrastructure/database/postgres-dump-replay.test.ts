/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dumpReplay, withoutItsOwnPair } from './postgres-dump-replay'
import { REPLACE_APP_OBJECTS_SQL } from './postgres-restore-target'

const KEY = 'fjUEevZ91hgSqREGLgx0Q2'

/** A dump as `pg_dump` lays one out, with the pair of lines a recent one puts around it. */
const dumpOf = (
  body: string,
  { opening = `\\restrict ${KEY}`, closing = `\\unrestrict ${KEY}` } = {}
) =>
  `--\n-- PostgreSQL database dump\n--\n\n${opening}\n\n-- Dumped from database version 17.11\n\n${body}\n--\n-- PostgreSQL database dump complete\n--\n\n${closing}\n\n`

const without = (dump: string): string =>
  new TextDecoder().decode(withoutItsOwnPair(new TextEncoder().encode(dump)))

describe('withoutItsOwnPair', () => {
  test('takes out the first line that is no comment and the last one, and nothing else', () => {
    expect(without(dumpOf('SET x = 1;'))).toBe(
      dumpOf('SET x = 1;', { opening: '@', closing: '@' }).replaceAll('@\n', '')
    )
  })

  test('leaves the same words where they are a part of the dump', () => {
    const body = `CREATE FUNCTION f() RETURNS text AS $$\n\\restrict ${KEY}\n\\unrestrict ${KEY}\n$$;`
    expect(without(dumpOf(body))).toContain(body)
    const plain = `--\n\nSET x = 1;\n${body}\n`
    expect(without(plain)).toBe(plain)
  })

  test('takes the pair out of a dump of any size', () => {
    const rows = 'Boulangerie Marceau\n'.repeat(20_000)
    expect(without(dumpOf(rows))).not.toContain('restrict')
    expect(without(dumpOf(rows))).toContain(rows)
  })

  test.each([
    ['two keys', { closing: '\\unrestrict another' }],
    ['no closing line', { closing: '' }],
    ['no opening line', { opening: '' }],
    ['a line after the last', { closing: `\\unrestrict ${KEY}\n\\echo done` }],
    ['more on the opening line', { opening: `\\restrict ${KEY} \\echo done` }],
    ['a key of other characters', { opening: '\\restrict a-b', closing: '\\unrestrict a-b' }],
  ])('leaves a dump with %s as it is, for psql to refuse', (_, lines) => {
    const dump = dumpOf('SET x = 1;', lines)
    expect(without(dump)).toBe(dump)
  })
})

describe('dumpReplay', () => {
  const dump = new TextEncoder().encode(dumpOf('SET x = 1;'))
  const replay = (replace = false) => dumpReplay('postgres://db/atelier', dump, replace)
  const script = (replace: boolean): string => new TextDecoder().decode(replay(replace).script)

  test('opens the mode before the script and closes it after, in one transaction', () => {
    const { argv } = replay()
    const opening = argv.findIndex((arg) => /^--command=\\restrict [0-9a-f]{64}$/.test(arg))
    const file = argv.indexOf('--file=-')
    const closing = argv.findIndex((arg) => arg.startsWith('--command=\\unrestrict '))
    expect(opening).toBeGreaterThan(argv.indexOf('--set=ON_ERROR_STOP=1'))
    expect(file).toBe(opening + 1)
    expect(closing).toBe(file + 1)
    expect(argv[closing]?.split(' ')[1]).toBe(argv[opening]?.split(' ')[1] ?? '')
    expect(argv).toContain('--single-transaction')
    expect(argv).toContain('--dbname=postgres://db/atelier')
  })

  test('reads no settings file, and names its transaction before the script', () => {
    const { argv, lock } = replay()
    const naming = argv.findIndex((arg) =>
      arg.includes("'sovrium-replay ' || pg_catalog.txid_current()")
    )
    expect(argv).toContain('--no-psqlrc')
    expect(argv[naming]).toContain(`pg_advisory_xact_lock('${lock}'::bigint)`)
    expect(naming).toBeLessThan(argv.indexOf('--file=-'))
    expect(naming).toBeGreaterThan(-1)
  })

  test('refuses to go on after the script unless its last line ran', () => {
    const { argv, script: sent } = replay()
    const whole = /set_config\('sovrium\.whole', '([0-9a-f]{64})', true\);\n$/.exec(
      new TextDecoder().decode(sent)
    )?.[1]
    const check = argv.findIndex((arg) => arg.includes('the dump did not arrive whole'))
    expect(check).toBeGreaterThan(argv.indexOf('--file=-'))
    expect(argv[check]).toContain(`IS DISTINCT FROM '${whole ?? 'none'}'`)
    expect(new TextDecoder().decode(dump)).not.toContain(whole ?? 'none')
  })

  test('draws another key every time, and never one the dump could name', () => {
    expect(replay().argv).not.toEqual(replay().argv)
    expect(replay().argv.join(' ')).not.toContain(KEY)
  })

  test('drops the app’s objects first when it replaces, inside the same pair', () => {
    expect(script(false)).toStartWith('--\n-- PostgreSQL database dump')
    expect(script(true)).toStartWith(`${REPLACE_APP_OBJECTS_SQL}--\n-- PostgreSQL database dump`)
  })
})
