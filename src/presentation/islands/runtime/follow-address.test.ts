/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { followAddress } from './follow-address'

/**
 * A stand-in `window` on `https://app.example/campaigns`, recording the browser
 * effects `followAddress` uses. `navigation` says whether a page navigation
 * takes the in-place request.
 */
const installRecordingWindow = (navigation = false): string[] => {
  const calls: string[] = []
  ;(globalThis as { window?: unknown }).window = {
    location: {
      href: 'https://app.example/campaigns',
      origin: 'https://app.example',
      pathname: '/campaigns',
      search: '',
      assign: (href: string) => {
        calls.push(`assign ${href}`)
      },
    },
    dispatchEvent: (event: CustomEvent<{ readonly url: string }>) => {
      calls.push(`${event.type} ${event.detail.url}`)
      return !navigation
    },
    open: (href: string, target: string, features: string) => {
      calls.push(`open ${href} ${target} ${features}`)
    },
  }
  return calls
}

describe('followAddress', () => {
  let calls: string[] = []
  beforeEach(() => {
    calls = installRecordingWindow()
  })
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
  })

  test('follows a same-origin path in the current tab when no navigation takes it', () => {
    expect(followAddress('/campaigns/2')).toBe(true)
    expect(calls).toEqual(['sovrium:admin-navigate /campaigns/2', 'assign /campaigns/2'])
  })

  test('moves to a page of the app in place when the navigation takes it', () => {
    calls = installRecordingWindow(true)
    expect(followAddress('/campaigns/2')).toBe(true)
    expect(calls).toEqual(['sovrium:admin-navigate /campaigns/2'])
  })

  test('hands every safe address to the navigation, which judges what it serves', () => {
    followAddress('/api/tables/campaigns/records/export')
    expect(calls).toEqual([
      'sovrium:admin-navigate /api/tables/campaigns/records/export',
      'assign /api/tables/campaigns/records/export',
    ])
  })

  test('opens an https address in a new tab without an opener or referrer', () => {
    expect(followAddress('https://docs.google.com/spreadsheets/d/1', { openInNewTab: true })).toBe(
      true
    )
    expect(calls).toEqual([
      'open https://docs.google.com/spreadsheets/d/1 _blank noopener,noreferrer',
    ])
  })

  test.each([
    "javascript:document.title='pwned'",
    'data:text/html,<script>1</script>',
    'vbscript:msgbox(1)',
    'blob:https://app.example/1',
    'file:///etc/hosts',
    ' javascript:void(0)',
    '//evil.example/path',
    'campaigns/2',
    '',
  ])('refuses %p and sends the browser nowhere', (address) => {
    expect(followAddress(address, { openInNewTab: true })).toBe(false)
    expect(followAddress(address)).toBe(false)
    expect(calls).toEqual([])
  })
})
