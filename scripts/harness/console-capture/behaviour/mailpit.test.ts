/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractMailLinks, mailpitPorts, rebaseLink } from './mailpit'

describe('mailpitPorts', () => {
  test('the E2E fixture defaults, and the web port derived from SMTP', () => {
    expect(mailpitPorts({})).toEqual({ smtp: 1125, web: 8025 })
    expect(mailpitPorts({ MAILPIT_SMTP_PORT: '1525' })).toEqual({ smtp: 1525, web: 8425 })
    expect(mailpitPorts({ MAILPIT_SMTP_PORT: '1525', MAILPIT_WEB_PORT: '9000' })).toEqual({
      smtp: 1525,
      web: 9000,
    })
  })
})

describe('extractMailLinks', () => {
  test('hrefs first, then bare text URLs, filtered by a literal substring', () => {
    const message = {
      HTML: '<a href="http://localhost:5000/_admin/reset-password?token=a&amp;x=1">Reset</a> <a href="https://sovrium.com">x</a>',
      Text: 'Or open http://localhost:5000/_admin/reset-password?token=a&x=1 directly.',
    }
    expect(extractMailLinks(message, '/reset-password')).toEqual([
      'http://localhost:5000/_admin/reset-password?token=a&x=1',
    ])
    expect(extractMailLinks(message, 'nothing')).toEqual([])
    expect(extractMailLinks({}, '/')).toEqual([])
  })
})

describe('rebaseLink', () => {
  test('moves a link onto the host under capture, keeping path, query and hash', () => {
    expect(
      rebaseLink('http://example.test:1/accept-invitation?id=9#x', 'http://localhost:6000')
    ).toBe('http://localhost:6000/accept-invitation?id=9#x')
    expect(rebaseLink('/reset-password?token=t', 'http://localhost:6000')).toBe(
      'http://localhost:6000/reset-password?token=t'
    )
  })
})
