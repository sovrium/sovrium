/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findLoopbackPairings,
  loopbackPairing,
  publishedPortSpecs,
  publishesBeyondLoopback,
  runLoopbackPairingCanaries,
} from './loopback-base-url'

describe('publishesBeyondLoopback', () => {
  test.each([
    ['3000', true],
    ['3000:3000', true],
    ['0.0.0.0:3000:3000', true],
    ['3000:3000/tcp', true],
    ['127.0.0.1:3000:3000', false],
    ['localhost:3000:3000', false],
    ['[::1]:3000:3000', false],
  ])('%s → %p', (spec, expected) => {
    expect(publishesBeyondLoopback(spec)).toBe(expected)
  })
})

describe('publishedPortSpecs', () => {
  test('reads shell flags and both compose spellings', () => {
    expect(publishedPortSpecs('docker run -p 8080:3000 --publish=9000:9000 img')).toEqual([
      '8080:3000',
      '9000:9000',
    ])
    expect(publishedPortSpecs("    ports: ['127.0.0.1:3000:3000']")).toEqual([
      '127.0.0.1:3000:3000',
    ])
    expect(publishedPortSpecs('    ports:\n      - "3000:3000"\n    environment:\n')).toEqual([
      '3000:3000',
    ])
  })
})

describe('loopbackPairing', () => {
  test('a local run with no published port is fine', () => {
    expect(loopbackPairing('BASE_URL=http://localhost:3000 sovrium start app.yaml')).toBeUndefined()
  })

  test('the pair is reported with both halves named', () => {
    expect(loopbackPairing('docker run -p 3000:3000 -e BASE_URL=http://127.0.0.1:3000 img')).toBe(
      'publishes 3000:3000 beyond loopback with BASE_URL=http://127.0.0.1:3000'
    )
  })
})

describe('findLoopbackPairings', () => {
  test('judges each fence on its own and reports the fence line', () => {
    const markdown = [
      '# Guide',
      '```bash',
      'docker run -p 3000:3000 -e BASE_URL=https://app.example.com img',
      '```',
      '',
      '```bash',
      'BASE_URL=http://localhost:3000 sovrium start',
      '```',
      '',
      '```yaml',
      'ports: ["3000:3000"]',
      'environment:',
      '  BASE_URL: http://localhost:3000',
      '```',
    ].join('\n')
    expect(findLoopbackPairings('guide.md', markdown).map((f) => f.line)).toEqual([10])
  })
})

test('the canaries hold in both directions', () => {
  expect(() => runLoopbackPairingCanaries()).not.toThrow()
})
