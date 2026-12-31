/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { showsRecord } from './deleted-record-exit'

const held = globalThis.document

/** A page whose main region reads `reads` and shows the record `record`. */
const show = (reads: string, record: string): void => {
  const main = {
    getAttribute: (name: string) => (name === 'data-reads' ? reads : record),
  }
  globalThis.document = { getElementById: () => main } as unknown as Document
}

afterEach(() => {
  globalThis.document = held
})

describe('whether a page shows the record just deleted', () => {
  test('its own record, whatever tables its values are computed from', () => {
    show('Invoices,payments', '1')
    expect(showsRecord('invoices', '1')).toBe(true)
    expect(showsRecord('invoices', '2')).toBe(false)
  })

  test('a record of a table behind its values is not the one it shows', () => {
    show('invoices,payments', '1')
    expect(showsRecord('payments', '1')).toBe(false)
  })
})
