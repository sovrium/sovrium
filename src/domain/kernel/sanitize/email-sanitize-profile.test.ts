/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailOptionsFrom } from './email-sanitize-profile'

describe('emailOptionsFrom', () => {
  const options = emailOptionsFrom({ allowedTags: ['p'], allowProtocolRelative: false }, ['p', 'a'])

  test('keeps the rich-text profile and adds the sectioning elements of a letterhead', () => {
    expect(options.allowProtocolRelative).toBe(false)
    expect(options.allowedTags).toEqual(expect.arrayContaining(['p', 'a', 'center', 'section']))
  })

  test('keeps images over https or cid only, and opens every link without a reference back', () => {
    expect(options.allowedSchemesByTag).toEqual({ img: ['https', 'cid'] })
    const transform = (options.transformTags as Record<string, unknown>)['a'] as (
      tag: string,
      attribs: Readonly<Record<string, string>>
    ) => { readonly attribs: Readonly<Record<string, string>> }
    expect(transform('a', { href: 'https://x.y' }).attribs['rel']).toBe('noopener noreferrer')
  })
})

/** The inline styles the email profile keeps, as the profile hands them to the sanitizer. */
const styles = (emailOptionsFrom({}, []).allowedStyles?.['*'] ?? {}) as Readonly<
  Record<string, readonly RegExp[]>
>

/** Whether the email profile keeps `value` for the inline style `property`. */
const accepts = (property: string, value: string): boolean =>
  (styles[property] ?? []).some((pattern) => pattern.test(value))

describe('the inline styles an email keeps', () => {
  test('accepts the layout values email clients honour', () => {
    expect(accepts('color', '#1a2b3c')).toBe(true)
    expect(accepts('padding', '8px 16px')).toBe(true)
    expect(accepts('border', '1px solid #ddd')).toBe(true)
  })

  test('refuses a value that loads, computes or positions', () => {
    expect(accepts('background-color', 'url(x)')).toBe(false)
    expect(accepts('width', 'calc(100% - 1px)')).toBe(false)
    expect(accepts('position', 'absolute')).toBe(false)
  })
})
