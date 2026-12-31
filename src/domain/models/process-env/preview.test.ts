/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formEmbedOriginsOf,
  frameAncestorRefusal,
  parseFormEmbedOrigins,
  parseFrameAncestors,
  parsePreviewEnvConfig,
  previewTokenRefusal,
} from './preview'

describe('parsePreviewEnvConfig', () => {
  test('reads both variables, and leaves them undefined when unset', () => {
    expect(
      parsePreviewEnvConfig({
        SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com',
        SOVRIUM_PREVIEW_TOKEN: 'a'.repeat(40),
      })
    ).toEqual({ frameAncestors: 'https://editor.example.com', previewToken: 'a'.repeat(40) })
    expect(parsePreviewEnvConfig({})).toEqual({})
  })
})

describe('parseFrameAncestors', () => {
  test('unset is no list and no refusal', () => {
    expect(parseFrameAncestors(undefined)).toEqual({ _tag: 'Unset' })
  })

  test('keeps https origins, with ports, and localhost over http', () => {
    expect(
      parseFrameAncestors(
        'https://editor.example.com  https://other.example:8443 http://localhost:5173 http://127.0.0.1'
      )
    ).toEqual({
      _tag: 'Origins',
      origins: [
        'https://editor.example.com',
        'https://other.example:8443',
        'http://localhost:5173',
        'http://127.0.0.1',
      ],
    })
  })

  test('a blank value refuses as naming no origin', () => {
    expect(parseFrameAncestors('   ')).toEqual({
      _tag: 'Refused',
      message: 'SOVRIUM_FRAME_ANCESTORS is set but names no origin',
    })
  })

  test('one bad entry refuses the whole list, naming it', () => {
    expect(parseFrameAncestors('https://editor.example.com https://x.example/app')).toEqual({
      _tag: 'Refused',
      message:
        'SOVRIUM_FRAME_ANCESTORS: "https://x.example/app" is not an origin (no path allowed)',
    })
  })
})

describe('frameAncestorRefusal', () => {
  test('refuses every shape the grammar excludes, naming the rule', () => {
    expect(frameAncestorRefusal('*')).toContain('is not allowed (name each origin)')
    expect(frameAncestorRefusal("'self'")).toContain('is not allowed (name each origin)')
    expect(frameAncestorRefusal("'none'")).toContain('is not allowed (name each origin)')
    expect(frameAncestorRefusal('https://*.example.com')).toContain('(no wildcard host)')
    expect(frameAncestorRefusal('https://editor.example.com/')).toContain('(no path allowed)')
    expect(frameAncestorRefusal('https://editor.example.com?x=1')).toContain('(no path allowed)')
    expect(frameAncestorRefusal('http://editor.example.com')).toContain('use https')
    expect(frameAncestorRefusal('editor.example.com')).toContain('is not an origin')
  })

  test('accepts the shapes it allows', () => {
    expect(frameAncestorRefusal('https://editor.example.com')).toBeUndefined()
    expect(frameAncestorRefusal('http://localhost')).toBeUndefined()
  })
})

describe('previewTokenRefusal', () => {
  test('refuses 31 characters without echoing the value or its length', () => {
    const token = 'x'.repeat(31)
    const message = previewTokenRefusal(token)
    expect(message).toBe('SOVRIUM_PREVIEW_TOKEN must be at least 32 characters')
    expect(message).not.toContain(token)
    expect(message).not.toContain('31')
  })

  test('accepts 32 characters and an unset token', () => {
    expect(previewTokenRefusal('y'.repeat(32))).toBeUndefined()
    expect(previewTokenRefusal(undefined)).toBeUndefined()
  })
})

describe('parseFormEmbedOrigins', () => {
  test('names the origins in the grammar of the framing list', () => {
    expect(parseFormEmbedOrigins('https://shop.example.com http://127.0.0.1:4799')).toEqual({
      _tag: 'Origins',
      origins: ['https://shop.example.com', 'http://127.0.0.1:4799'],
    })
    expect(parseFormEmbedOrigins(undefined)).toEqual({ _tag: 'Unset' })
  })

  test('refuses a path, a wildcard or a keyword, naming the variable and the entry', () => {
    for (const entry of ['https://shop.example.com/survey', 'https://*.example.com', "'self'"]) {
      const parsed = parseFormEmbedOrigins(`https://ok.example ${entry}`)
      expect(parsed._tag).toBe('Refused')
      const message = parsed._tag === 'Refused' ? parsed.message : ''
      expect(message).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
      expect(message).toContain(entry)
    }
  })

  test('formEmbedOriginsOf answers none for an unset or refused value', () => {
    expect(formEmbedOriginsOf({})).toEqual([])
    expect(formEmbedOriginsOf({ SOVRIUM_FORM_EMBED_ORIGINS: '*' })).toEqual([])
    expect(formEmbedOriginsOf({ SOVRIUM_FORM_EMBED_ORIGINS: 'https://a.example' })).toEqual([
      'https://a.example',
    ])
  })
})
