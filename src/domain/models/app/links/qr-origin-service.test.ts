/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { printableQrOrigin } from './qr-origin-service'

describe('printableQrOrigin', () => {
  test('a configured or bound address is printable', () => {
    expect(printableQrOrigin('https://go.bakery.example')).toBe('https://go.bakery.example')
    expect(printableQrOrigin('http://localhost:3000')).toBe('http://localhost:3000')
    expect(printableQrOrigin('http://192.168.1.20:3000')).toBe('http://192.168.1.20:3000')
  })

  test('a server listening on every address, or no address at all, prints no code', () => {
    expect(printableQrOrigin('http://0.0.0.0:3000')).toBeUndefined()
    expect(printableQrOrigin('http://[::]:3000')).toBeUndefined()
    expect(printableQrOrigin('http://:::3000')).toBeUndefined()
    expect(printableQrOrigin('not an origin')).toBeUndefined()
  })
})
