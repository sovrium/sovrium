/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  decodePrintQuery,
  isPrintAddressAdmitted,
  PRINT_MAX_BYTES,
  PRINT_MAX_ROWS,
  PrintQuerySchema,
} from './print'

const setupOf = (query: Readonly<Record<string, string>>) => decodePrintQuery((key) => query[key])

describe('PRINT_MAX_ROWS', () => {
  test('is two thousand rows', () => {
    expect(PRINT_MAX_ROWS).toBe(2000)
  })

  test('and the rows hold at most 8 MiB', () => {
    expect(PRINT_MAX_BYTES).toBe(8_388_608)
  })
})

describe('PrintQuerySchema', () => {
  test('accepts every literal of every key', () => {
    const decode = Schema.decodeUnknownExit(PrintQuerySchema)
    expect(
      decode({
        view: 'open_orders',
        layout: 'records',
        paper: 'legal',
        orientation: 'portrait',
        margins: 'wide',
        scale: '70',
        gridlines: 'false',
        pageNumbers: 'true',
        onePerPage: 'true',
        lang: 'fr',
      })._tag
    ).toBe('Success')
  })

  test('refuses a value outside its list and a view key holding markup', () => {
    const decode = Schema.decodeUnknownExit(PrintQuerySchema)
    expect(decode({ paper: 'b5' })._tag).toBe('Failure')
    expect(decode({ scale: '50' })._tag).toBe('Failure')
    expect(decode({ view: 'x'.repeat(121) })._tag).toBe('Failure')
    expect(decode({ view: 'a\u0000b' })._tag).toBe('Failure')
    expect(decode({ lang: 'fr"><x' })._tag).toBe('Failure')
  })
})

describe('decodePrintQuery', () => {
  test('gives every key its default when the query is empty', () => {
    expect(setupOf({})).toEqual({
      layout: 'table',
      paper: 'a4',
      orientation: 'landscape',
      margins: 'normal',
      scale: 100,
      gridlines: true,
      pageNumbers: true,
      onePerPage: false,
    })
  })

  test('opens the records layout in portrait, and keeps onePerPage for it alone', () => {
    expect(setupOf({ layout: 'records', onePerPage: 'true' })).toMatchObject({
      orientation: 'portrait',
      onePerPage: true,
    })
    expect(setupOf({ layout: 'table', onePerPage: 'true' }).onePerPage).toBe(false)
  })

  test('reads each chosen value', () => {
    expect(
      setupOf({
        view: 'open_orders',
        paper: 'letter',
        orientation: 'portrait',
        margins: 'narrow',
        scale: '85',
        gridlines: 'false',
        pageNumbers: 'false',
        lang: 'fr',
      })
    ).toEqual({
      view: 'open_orders',
      lang: 'fr',
      layout: 'table',
      paper: 'letter',
      orientation: 'portrait',
      margins: 'narrow',
      scale: 85,
      gridlines: false,
      pageNumbers: false,
      onePerPage: false,
    })
  })

  test('falls back to the default for an unknown value, without failing the other keys', () => {
    const setup = setupOf({
      paper: '</style><script>alert(1)</script>',
      orientation: 'sideways',
      scale: '999',
      gridlines: 'yes',
      margins: 'wide',
    })
    expect(setup).toEqual({
      layout: 'table',
      paper: 'a4',
      orientation: 'landscape',
      margins: 'wide',
      scale: 100,
      gridlines: true,
      pageNumbers: true,
      onePerPage: false,
    })
  })
})

describe('isPrintAddressAdmitted', () => {
  test('admits a view named in any script, with spaces, accents and brackets', () => {
    expect(isPrintAddressAdmitted(['view'], ['Vue été (ouvertes)'])).toBe(true)
    expect(isPrintAddressAdmitted(['view'], ['注文 [開いている]'])).toBe(true)
    expect(isPrintAddressAdmitted(['view'], ['x'.repeat(120)])).toBe(true)
    expect(isPrintAddressAdmitted(['paper', 'lang'], [])).toBe(true)
  })

  test('refuses the seven shapes no button writes', () => {
    expect(isPrintAddressAdmitted(['view'], ['x'.repeat(500)])).toBe(false)
    expect(isPrintAddressAdmitted(['view'], ['open\u0000orders'])).toBe(false)
    expect(isPrintAddressAdmitted(['view[]'], [])).toBe(false)
    expect(isPrintAddressAdmitted(['view'], [''])).toBe(false)
    expect(isPrintAddressAdmitted(['view', 'view'], ['open_orders', 'open_orders'])).toBe(false)
    expect(isPrintAddressAdmitted(['views'], [])).toBe(false)
    expect(isPrintAddressAdmitted(['view', 'filterField'], ['open_orders'])).toBe(false)
  })

  test('keeps the set-up keys, sent twice by a ticked checkbox', () => {
    expect(isPrintAddressAdmitted(['gridlines', 'gridlines', 'title'], [])).toBe(true)
  })
})

describe('the tracking keys', () => {
  test('are ignored, each of the ten', () => {
    const tracking = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'msclkid',
      'mc_cid',
      'mc_eid',
    ]
    expect(isPrintAddressAdmitted(['view', ...tracking], ['open_orders'])).toBe(true)
  })

  test('are exactly those: a key that only looks like one still refuses the address', () => {
    expect(isPrintAddressAdmitted(['utm_x'], [])).toBe(false)
    expect(isPrintAddressAdmitted(['utm_banner'], [])).toBe(false)
    expect(isPrintAddressAdmitted(['UTM_SOURCE'], [])).toBe(false)
  })
})
