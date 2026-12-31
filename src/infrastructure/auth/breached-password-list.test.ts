/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  breachFileRefusal,
  breachedPasswordCheckOf,
  fileHolds,
  rangeAddressOf,
} from './breached-password-list'

describe('rangeAddressOf', () => {
  test('reads the service address with a trailing slash whether or not one was written', () => {
    expect(rangeAddressOf('https://pwned.example/range/', 'ABCDE')).toBe(
      'https://pwned.example/range/ABCDE'
    )
    expect(rangeAddressOf('https://pwned.example/range', 'ABCDE')).toBe(
      'https://pwned.example/range/ABCDE'
    )
  })
})

const sha1 = (value: string): string =>
  createHash('sha1').update(value, 'utf8').digest('hex').toUpperCase()

/** Two thousand passwords, so the file is far larger than one scan window. */
const PASSWORDS = Array.from({ length: 2000 }, (_, index) => `mot-de-passe-${index}`)

const state: { dir?: string; ordered?: string; reversed?: string; lower?: string } = {}

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-breach-unit-'))
  const lines = [
    ...PASSWORDS.map((password, index) => `${sha1(password)}:${index + 1}`),
    `${sha1('compte-a-zero')}:0`,
  ].toSorted()
  state.dir = dir
  state.ordered = join(dir, 'ordered.txt')
  state.reversed = join(dir, 'reversed.txt')
  state.lower = join(dir, 'lower.txt')
  await writeFile(state.ordered, `${lines.join('\r\n')}\r\n`)
  await writeFile(state.reversed, `${lines.toReversed().join('\n')}\n`)
  await writeFile(state.lower, `${lines.map((line) => line.toLowerCase()).join('\n')}\n`)
})

afterAll(async () => {
  if (state.dir !== undefined) await rm(state.dir, { recursive: true, force: true })
})

describe('fileHolds', () => {
  test('finds every listed password by bisection, the first and the last included', async () => {
    for (const password of [
      PASSWORDS[0]!,
      PASSWORDS[999]!,
      PASSWORDS[1999]!,
      'mot-de-passe-1234',
    ]) {
      expect(await fileHolds(state.ordered!, sha1(password)), password).toBe(true)
    }
  })

  test('does not find a password the list does not hold, nor one counted zero', async () => {
    expect(await fileHolds(state.ordered!, sha1('Fraise-Lavande-Corniche-77'))).toBe(false)
    expect(await fileHolds(state.ordered!, sha1('compte-a-zero'))).toBe(false)
  })

  test('reads a list written in lower case', async () => {
    expect(await fileHolds(state.lower!, sha1(PASSWORDS[42]!))).toBe(true)
  })
})

describe('breachedPasswordCheckOf', () => {
  test('a listed password is breached, another is clear', async () => {
    const check = breachedPasswordCheckOf({ SOVRIUM_BREACHED_PASSWORDS_FILE: state.ordered })
    expect(await check(PASSWORDS[7]!)).toBe('breached')
    expect(await check('Fraise-Lavande-Corniche-77')).toBe('clear')
  })

  test('a list that cannot be read refuses as unavailable, never clear', async () => {
    const check = breachedPasswordCheckOf({
      SOVRIUM_BREACHED_PASSWORDS_FILE: join(tmpdir(), 'no-such-breach-list.txt'),
    })
    expect(await check('Fraise-Lavande-Corniche-77')).toBe('unavailable')
    expect(await breachedPasswordCheckOf({})('anything')).toBe('unavailable')
  })
})

describe('breachFileRefusal', () => {
  test('an ordered file serves', async () => {
    expect(
      await breachFileRefusal({ SOVRIUM_BREACHED_PASSWORDS_FILE: state.ordered })
    ).toBeUndefined()
  })

  test('a missing or unordered file is refused, naming the variable', async () => {
    for (const path of [state.reversed!, join(tmpdir(), 'no-such-breach-list.txt')]) {
      expect(await breachFileRefusal({ SOVRIUM_BREACHED_PASSWORDS_FILE: path })).toContain(
        'SOVRIUM_BREACHED_PASSWORDS_FILE'
      )
    }
  })

  test('a range service is not probed here', async () => {
    expect(
      await breachFileRefusal({
        SOVRIUM_BREACHED_PASSWORDS_RANGE_URL: 'https://example.com/range/',
      })
    ).toBeUndefined()
  })
})
