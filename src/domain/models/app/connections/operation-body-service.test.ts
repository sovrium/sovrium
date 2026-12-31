/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assembleMultipartRelated,
  fillBodyPlaceholders,
  isJsonMediaType,
  mediaTypeOf,
  placeholderNames,
} from './operation-body-service'

describe('placeholderNames', () => {
  test('should list the parameters a template reads, in order', () => {
    expect(placeholderNames('{"a": {{params.name}}, "b": {{ params.parents }}}')).toEqual([
      'name',
      'parents',
    ])
  })
})

describe('isJsonMediaType', () => {
  test('should recognise JSON with or without parameters and a +json suffix', () => {
    expect(isJsonMediaType('application/json; charset=UTF-8')).toBe(true)
    expect(isJsonMediaType('application/vnd.api+json')).toBe(true)
    expect(isJsonMediaType('text/csv')).toBe(false)
  })
  test('should strip the parameters of a media type', () => {
    expect(mediaTypeOf('application/json; charset=UTF-8')).toBe('application/json')
  })
})

describe('fillBodyPlaceholders', () => {
  const values = { name: 'Devis "Marceau"', parents: ['root'], amount: 2340 }

  test('should insert JSON encodings in a JSON body, escaping strings', () => {
    const filled = fillBodyPlaceholders(
      '{"name": {{params.name}}, "parents": {{params.parents}}, "x": {{params.missing}}}',
      values,
      true
    )
    expect(JSON.parse(filled)).toEqual({ name: 'Devis "Marceau"', parents: ['root'], x: null })
  })

  test('should insert values as text elsewhere, an absent one as nothing', () => {
    expect(fillBodyPlaceholders('{{params.amount}};{{params.missing}}', values, false)).toBe(
      '2340;'
    )
  })
})

describe('assembleMultipartRelated', () => {
  test('should frame each part under the boundary and name the first part type', () => {
    const encoder = new TextEncoder()
    const { body, contentType } = assembleMultipartRelated(
      [
        { contentType: 'application/json; charset=UTF-8', bytes: encoder.encode('{}') },
        { contentType: 'text/plain', bytes: encoder.encode('hello') },
      ],
      'B'
    )
    expect(contentType).toBe('multipart/related; boundary=B; type="application/json"')
    expect(new TextDecoder().decode(body)).toBe(
      '--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n' +
        '--B\r\nContent-Type: text/plain\r\n\r\nhello\r\n--B--\r\n'
    )
  })
})
