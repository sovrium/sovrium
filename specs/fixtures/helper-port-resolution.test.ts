/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MockServer } from './mock-server'
import { WebhookTestHelper } from './webhook'

/**
 * `playwright test --list` loads every spec file without running the global
 * setup, so no port is exported. A helper built at module scope must survive
 * that, and a test that then asks for an address must still fail loudly.
 */
const KEYS = ['CI', 'WEBHOOK_TEST_PORT', 'MOCK_SERVER_PORT'] as const

/** Runs `body` under CI with no port exported, then puts the environment back. */
function underCiWithoutSetup(body: () => void): void {
  const saved = KEYS.map((key) => [key, process.env[key]] as const)
  for (const key of KEYS) delete process.env[key]
  process.env.CI = 'true'
  try {
    body()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const HELPERS = [
  {
    variable: 'WEBHOOK_TEST_PORT',
    build: (port?: number) => {
      const helper = new WebhookTestHelper({ port, testId: 't1' })
      return () => helper.getEndpointUrl()
    },
  },
  {
    variable: 'MOCK_SERVER_PORT',
    build: (port?: number) => {
      const helper = new MockServer({ port, testId: 't1' })
      return () => helper.getTokenUrl()
    },
  },
] as const

describe.each(HELPERS)('the helper reading $variable, under CI', ({ variable, build }) => {
  test('is built without the port, and refuses to give an address', () => {
    underCiWithoutSetup(() => {
      const address = build()
      expect(address).toThrow(`${variable} is not set`)
    })
  })

  test('uses the port exported after it was built', () => {
    underCiWithoutSetup(() => {
      const address = build()
      process.env[variable] = '45678'
      expect(address()).toStartWith('http://127.0.0.1:45678/')
    })
  })

  test('prefers the port it was given', () => {
    underCiWithoutSetup(() => {
      process.env[variable] = '45678'
      expect(build(45_679)()).toStartWith('http://127.0.0.1:45679/')
    })
  })
})
