/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveButtonUrl } from './button-url-service'

describe('resolveButtonUrl', () => {
  test('fills a value placed inside the address as one value', () => {
    expect(
      resolveButtonUrl('/cases/$record.id?ref=$record.reference', {
        id: 7,
        reference: 'Dossier Martin & fils',
      })
    ).toEqual({ url: '/cases/7?ref=Dossier%20Martin%20%26%20fils' })
  })

  test('opens nothing when a value cannot be one segment of the path', () => {
    expect(resolveButtonUrl('/cases/$record.ref', { ref: 'a/b' })).toEqual({ url: '' })
    expect(resolveButtonUrl('/cases/$record.ref', { ref: '..' })).toEqual({ url: '' })
  })

  test('a token that is the whole url is the address its record holds', () => {
    expect(resolveButtonUrl('$record.portal', { portal: '/portal/cases?open=1' })).toEqual({
      url: '/portal/cases?open=1',
    })
  })

  test('an address its record holds on another site opens apart from the app', () => {
    expect(
      resolveButtonUrl('$record.portal', { portal: 'https://portal.example.com/a b' })
    ).toEqual({ url: 'https://portal.example.com/a%20b', opensApart: true })
  })

  test('a site the url writes itself is followed in place', () => {
    expect(resolveButtonUrl('https://portal.example.com/c/$record.id', { id: 7 })).toEqual({
      url: 'https://portal.example.com/c/7',
    })
  })

  test('opens nothing for an address its record holds that is no destination', () => {
    expect(resolveButtonUrl('$record.portal', { portal: 'javascript:alert(1)' })).toEqual({
      url: '',
    })
    expect(resolveButtonUrl('$record.portal', { portal: '/api/tables/x/records' })).toEqual({
      url: '',
    })
    expect(resolveButtonUrl('$record.portal', { id: 1 })).toEqual({ url: '' })
  })

  test('resolves a field absent from the record to nothing', () => {
    expect(resolveButtonUrl('/c?owner=$record.owner_email', { id: 1 })).toEqual({
      url: '/c?owner=',
    })
  })

  test('writes to the address its record holds when the url writes the scheme', () => {
    expect(resolveButtonUrl('mailto:$record.email', { email: 'a@example.com?cc=b' })).toEqual({
      url: 'mailto:a%40example.com%3Fcc%3Db',
    })
  })

  test('leaves a url without tokens unchanged, and finishing it twice changes nothing', () => {
    expect(resolveButtonUrl('https://example.com/x', {})).toEqual({ url: 'https://example.com/x' })
    const once = resolveButtonUrl('/cases/$record.id', { id: 'a b' })
    expect(resolveButtonUrl(once.url, {})).toEqual(once)
  })
})
