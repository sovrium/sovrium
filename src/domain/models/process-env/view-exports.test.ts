/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_EMAIL_EXPORT_MAX_BYTES,
  DEFAULT_FEED_MAX_ROWS,
  parseSovriumEmailExportMaxBytes,
  parseSovriumFeedMaxRows,
} from './view-exports'

describe('SOVRIUM_FEED_MAX_ROWS', () => {
  test('defaults to 50000 when unset or blank', () => {
    expect(parseSovriumFeedMaxRows({})).toBe(DEFAULT_FEED_MAX_ROWS)
    expect(parseSovriumFeedMaxRows({ SOVRIUM_FEED_MAX_ROWS: '  ' })).toBe(50_000)
  })

  test('accepts 1 to 200000', () => {
    expect(parseSovriumFeedMaxRows({ SOVRIUM_FEED_MAX_ROWS: '1' })).toBe(1)
    expect(parseSovriumFeedMaxRows({ SOVRIUM_FEED_MAX_ROWS: '200000' })).toBe(200_000)
  })

  test('refuses a value out of range or not whole, naming the variable', () => {
    for (const raw of ['0', '200001', '1000000', '1.5', '-3', 'many']) {
      expect(() => parseSovriumFeedMaxRows({ SOVRIUM_FEED_MAX_ROWS: raw })).toThrow(
        /SOVRIUM_FEED_MAX_ROWS/
      )
    }
  })
})

describe('SOVRIUM_EMAIL_EXPORT_MAX_BYTES', () => {
  test('defaults to 10 MiB when unset', () => {
    expect(parseSovriumEmailExportMaxBytes({})).toBe(DEFAULT_EMAIL_EXPORT_MAX_BYTES)
    expect(DEFAULT_EMAIL_EXPORT_MAX_BYTES).toBe(10_485_760)
  })

  test('accepts 64 KiB to 25 MiB', () => {
    expect(parseSovriumEmailExportMaxBytes({ SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '65536' })).toBe(
      65_536
    )
    expect(parseSovriumEmailExportMaxBytes({ SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '26214400' })).toBe(
      26_214_400
    )
  })

  test('refuses a value outside the range, naming the variable', () => {
    for (const raw of ['1000', '65535', '26214401']) {
      expect(() =>
        parseSovriumEmailExportMaxBytes({ SOVRIUM_EMAIL_EXPORT_MAX_BYTES: raw })
      ).toThrow(/SOVRIUM_EMAIL_EXPORT_MAX_BYTES/)
    }
  })
})
