/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refusalWithoutCheck, versionToCompare } from './update-check-flags'

const ABSENT = { given: false }

/** The headline refusing these flags without `--check`. */
const refusedFlags = (json: boolean, given: boolean) =>
  refusalWithoutCheck({ json, latest: { given } })?.headline

/** The headline refusing this `--latest` value, or undefined when it is a version. */
const refusedValue = (value?: string) => {
  const compared = versionToCompare({ given: true, ...(value === undefined ? {} : { value }) })
  return 'refusal' in compared ? compared.refusal.headline : undefined
}

describe('the flags of the check, given without it', () => {
  test('neither flag is no refusal', () => {
    expect(refusalWithoutCheck({ json: false, latest: ABSENT })).toBeUndefined()
  })

  test('each flag is named, alone or together', () => {
    expect(refusedFlags(true, false)).toBe('--json only goes with --check, so nothing was changed.')
    expect(refusedFlags(false, true)).toBe(
      '--latest only goes with --check, so nothing was changed.'
    )
    expect(refusedFlags(true, true)).toBe(
      '--json and --latest only go with --check, so nothing was changed.'
    )
  })
})

describe('the version given to compare with', () => {
  test('no flag names no version; a version is read without its v', () => {
    expect(versionToCompare(ABSENT)).toEqual({ version: undefined })
    expect(versionToCompare({ given: true, value: '0.51.0' })).toEqual({ version: '0.51.0' })
    expect(versionToCompare({ given: true, value: 'v0.51.0-rc.1' })).toEqual({
      version: '0.51.0-rc.1',
    })
  })

  test('a value that is no version, or none, is refused', () => {
    expect(refusedValue('newest')).toBe('"newest" is not a version, so nothing was checked.')
    expect(refusedValue('0.51')).toBe('"0.51" is not a version, so nothing was checked.')
    expect(refusedValue()).toBe('--latest is given no version, so nothing was checked.')
  })

  test('the value is quoted printable and short', () => {
    expect(refusedValue('0.51.0\u001b[2J')).toBe(
      '"0.51.0\\x1b[2J" is not a version, so nothing was checked.'
    )
    expect([...(refusedValue('9'.repeat(5000)) ?? '')].length).toBeLessThan(150)
  })
})
