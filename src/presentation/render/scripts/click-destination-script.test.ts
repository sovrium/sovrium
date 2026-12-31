/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { toSafeClickDestination } from '@/domain/kernel/url/click-destination'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { CLICK_DESTINATION_SOURCE } from './click-destination-script'

type Follow = (address: string | null, here: string) => string

const follow = new Function(`return ${CLICK_DESTINATION_SOURCE}`)() as Follow
const HERE = 'https://app.example.com/pricing?plan=pro'

const SITE_PATHS = [
  '/',
  '/contact',
  '/a/b?c=d#e',
  '//evil.example',
  '/\\evil.example',
  '/.//evil.example',
  '/%2F%2Fevil.example',
  '/..//evil.example',
  '/\t/evil.example',
  '/\n/evil.example',
  '\\/evil.example',
  '/ok/../../x',
  '/café',
]

const WEB_ADDRESSES = [
  'https://example.org',
  'http://example.org/path?q=1#h',
  'https://user:pw@example.org',
  'https://user@example.org',
  'https://',
  'https:///x',
  'https://ex ample.org',
  'https://[::1]/',
]

describe('CLICK_DESTINATION_SOURCE', () => {
  test.each(SITE_PATHS)('follows the site path %p exactly when toSafeRedirectPath does', (path) => {
    expect(follow(path, HERE) !== '').toBe(toSafeRedirectPath(path) !== undefined)
  })

  test.each(WEB_ADDRESSES)(
    'follows the web address %p exactly when toSafeAssetUrl does',
    (address) => {
      expect(follow(address, HERE) !== '').toBe(toSafeAssetUrl(address) !== undefined)
    }
  )

  test.each(['mailto:team@example.org', 'tel:+33199001234', 'mailto:a%40b.c?subject=Hi'])(
    'follows the contact address %p',
    (address) => {
      expect(follow(address, HERE)).toBe(address)
    }
  )

  test.each(['#pricing-section', '?tab=2', 'next', './next'])(
    'follows the in-page reference %p',
    (address) => {
      expect(follow(address, HERE)).toBe(address)
    }
  )

  test.each([
    'about:blank#guide',
    'MAILTO:a@b.c',
    'mailto:?subject=Hi',
    'tel:+33 1 99 00 12 34',
    'mailto:a@b.c#frag',
    'javascript:void 0',
    ' javascript:void 0',
    'JAVASCRIPT:void 0',
    'data:text/html,hi',
    ' https://example.org',
    'java\tscript:void 0',
    'java\nscript:void 0',
    '\u0001javascript:void 0',
    'https\t://elsewhere.example',
    'https:elsewhere.example',
    'vbscript:msgbox',
    'filesystem:https://app.example.com/temporary/x',
    '\\\\evil.example',
    'blob:https://app.example.com/1',
    '',
  ])('does not follow %p', (address) => {
    expect(follow(address, HERE)).toBe('')
  })

  test.each(['HTTPS://example.org', 'Http://example.org/x'])(
    'follows the web address %p written with an upper-case scheme',
    (address) => {
      expect(follow(address, HERE)).toBe(address)
      expect(toSafeAssetUrl(address.replace(/^[a-z]+/i, (scheme) => scheme.toLowerCase()))).toBe(
        new URL(address).href
      )
    }
  )

  test.each(['HTTPS://user:pw@example.org', 'HTTPS://'])(
    'does not follow the upper-case web address %p the lower-case rule refuses',
    (address) => {
      expect(follow(address, HERE)).toBe('')
    }
  )

  test.each([
    ...SITE_PATHS,
    ...WEB_ADDRESSES,
    'mailto:team@example.org',
    'MAILTO:a@b.c',
    'mailto:?subject=Hi',
    'tel:+33 1 99 00 12 34',
    'mailto:a%40b.c?subject=Hi',
    'tel:+33199001234',
    '#pricing-section',
    '?tab=2',
    'next',
    './next',
    'about:blank#guide',
    'javascript:void 0',
    ' javascript:void 0',
    'java\tscript:void 0',
    'data:text/html,hi',
    ' https://example.org',
    'https\t://elsewhere.example',
    'https:elsewhere.example',
    '\\evil.example',
    'HTTPS://example.org',
    'HTTPS://user:pw@example.org',
    '',
  ])('follows %p exactly where the server links it (toSafeClickDestination)', (address) => {
    expect(follow(address, HERE)).toBe(toSafeClickDestination(address) ?? '')
  })

  test('answers nothing for a missing attribute', () => {
    expect(follow(null, HERE)).toBe('')
  })
})
