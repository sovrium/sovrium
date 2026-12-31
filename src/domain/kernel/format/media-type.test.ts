/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isJsonMediaType, isMultipartFormData, mediaTypeOf } from './media-type'

describe('mediaTypeOf', () => {
  test.each([
    ['application/json', 'application/json'],
    ['Application/JSON; charset=utf-8', 'application/json'],
    ['  application/vnd.api+json ;charset=utf-8', 'application/vnd.api+json'],
    ['multipart/form-data; boundary=----x', 'multipart/form-data'],
    ['message/rfc822', 'message/rfc822'],
  ])('%p names %p', (value, expected) => {
    expect(mediaTypeOf(value)).toBe(expected)
  })

  test.each([
    [undefined],
    [''],
    ['json'],
    ['text/html, a/b+json'],
    ['application/json, text/plain'],
    ['application/json text/plain'],
    ['application/'],
    ['/json'],
    ['application/json/x'],
  ])('%p names no single media type', (value) => {
    expect(mediaTypeOf(value)).toBe('')
  })
})

describe('isMultipartFormData', () => {
  test.each([
    'multipart/form-data; boundary=x',
    'Multipart/Form-Data; boundary=x',
    '\u00A0multipart/form-data; boundary=x',
    'multipart/form-data ; boundary=x',
    'multipart/form-data',
  ])('%p labels a form post that may carry files', (label) => {
    expect(isMultipartFormData(label)).toBe(true)
  })

  test.each([
    undefined,
    '',
    'application/json',
    'application/json; boundary=multipart/form-data',
    'multipart/form-data-x; boundary=x',
    'multipart/mixed; boundary=x',
    'text/plain, multipart/form-data; boundary=x',
  ])('%p does not', (label) => {
    expect(isMultipartFormData(label)).toBe(false)
  })
})

describe('isJsonMediaType', () => {
  test('application/json and every +json type are JSON', () => {
    expect(isJsonMediaType('application/json')).toBe(true)
    expect(isJsonMediaType('application/merge-patch+json')).toBe(true)
  })

  test('no other type, and no type at all, is JSON', () => {
    expect(isJsonMediaType('text/plain')).toBe(false)
    expect(isJsonMediaType('')).toBe(false)
  })
})
