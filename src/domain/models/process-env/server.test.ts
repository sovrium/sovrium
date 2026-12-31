/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  declaredBaseUrl,
  declaredPreviewToken,
  declaresPublicBaseUrl,
  parseServerEnv,
  preBindOrigin,
  publishedBaseUrl,
  ServerEnvSchema,
} from './server'

describe('ServerEnvSchema', () => {
  test('should accept valid port number as string', () => {
    const config = { port: '3000' }
    const result = Schema.decodeSync(ServerEnvSchema)(config)
    expect(result.port).toBe(3000)
  })

  test('should accept valid base URL', () => {
    const config = { baseUrl: 'http://localhost:3000' }
    const result = Schema.decodeSync(ServerEnvSchema)(config)
    expect(result.baseUrl).toBe('http://localhost:3000')
  })

  test('should accept HTTPS base URL', () => {
    const config = { baseUrl: 'https://myapp.example' }
    const result = Schema.decodeSync(ServerEnvSchema)(config)
    expect(result.baseUrl).toBe('https://myapp.example')
  })

  test('should accept empty config (all optional)', () => {
    const result = Schema.decodeSync(ServerEnvSchema)({})
    expect(result.port).toBeUndefined()
    expect(result.baseUrl).toBeUndefined()
  })

  test('should reject port 0', () => {
    expect(() => Schema.decodeSync(ServerEnvSchema)({ port: '0' })).toThrow()
  })

  test('should reject port above 65535', () => {
    expect(() => Schema.decodeSync(ServerEnvSchema)({ port: '70000' })).toThrow()
  })

  test('should reject base URL without protocol', () => {
    expect(() => Schema.decodeSync(ServerEnvSchema)({ baseUrl: 'myapp.example' })).toThrow()
  })
})

describe('declaredBaseUrl', () => {
  test('is undefined when BASE_URL is unset or empty', () => {
    expect(declaredBaseUrl({})).toBeUndefined()
    expect(declaredBaseUrl({ BASE_URL: '' })).toBeUndefined()
  })

  test('drops every trailing slash', () => {
    expect(declaredBaseUrl({ BASE_URL: 'https://app.example.com//' })).toBe(
      'https://app.example.com'
    )
  })

  test('keeps a path the operator declared', () => {
    expect(declaredBaseUrl({ BASE_URL: 'https://example.com/app/' })).toBe(
      'https://example.com/app'
    )
  })
})

describe('preBindOrigin', () => {
  test('is the declared base URL when there is one, whatever PORT says', () => {
    expect(preBindOrigin({ BASE_URL: 'https://app.example.com/', PORT: '8080' })).toBe(
      'https://app.example.com'
    )
  })

  test('falls back to localhost on PORT, then on 3000', () => {
    expect(preBindOrigin({ PORT: '8080' })).toBe('http://localhost:8080')
    expect(preBindOrigin({ BASE_URL: '', PORT: '' })).toBe('http://localhost:3000')
    expect(preBindOrigin({})).toBe('http://localhost:3000')
  })
})

describe('declaredPreviewToken', () => {
  test('is undefined when unset or empty, the value otherwise', () => {
    expect(declaredPreviewToken({})).toBeUndefined()
    expect(declaredPreviewToken({ SOVRIUM_PREVIEW_TOKEN: '' })).toBeUndefined()
    expect(declaredPreviewToken({ SOVRIUM_PREVIEW_TOKEN: 'x'.repeat(32) })).toBe('x'.repeat(32))
  })
})

describe('parseServerEnv', () => {
  test('decodes every value through the rules above', () => {
    expect(
      parseServerEnv({
        BASE_URL: 'https://app.example.com/',
        PORT: '8080',
        SOVRIUM_PREVIEW_TOKEN: 'secret',
        SOVRIUM_IDLE_EXIT_SECONDS: '60',
      })
    ).toEqual({
      baseUrl: 'https://app.example.com',
      preBindOrigin: 'https://app.example.com',
      port: '8080',
      previewToken: 'secret',
      metricsToken: undefined,
      serverTiming: 'phases',
      idleExitSeconds: 60,
      draftLanguagesServed: false,
    })
  })

  test('holds the scrape token, reading a blank or refused one as off', () => {
    const token = 'atelier-books-prometheus-scrape-token-2026'
    expect(parseServerEnv({ SOVRIUM_METRICS_TOKEN: token }).metricsToken).toBe(token)
    expect(parseServerEnv({ SOVRIUM_METRICS_TOKEN: '  ' }).metricsToken).toBeUndefined()
    expect(parseServerEnv({ SOVRIUM_METRICS_TOKEN: 'short' }).metricsToken).toBeUndefined()
  })

  test('holds who sees the page timing header, reading a refused value as the default', () => {
    expect(parseServerEnv({ SOVRIUM_SERVER_TIMING: 'detail' }).serverTiming).toBe('detail')
    expect(parseServerEnv({ SOVRIUM_SERVER_TIMING: 'verbose' }).serverTiming).toBe('phases')
  })

  test('never throws on an idle window the boot gate refuses', () => {
    expect(parseServerEnv({ SOVRIUM_IDLE_EXIT_SECONDS: 'soon' }).idleExitSeconds).toBeUndefined()
    expect(parseServerEnv({ PORT: '' }).port).toBeUndefined()
  })

  test('serves draft languages only when PAGES_PREVIEW_DRAFT_LANGUAGES is true', () => {
    expect(parseServerEnv({ PAGES_PREVIEW_DRAFT_LANGUAGES: 'true' }).draftLanguagesServed).toBe(
      true
    )
    expect(parseServerEnv({}).draftLanguagesServed).toBe(false)
  })
})

describe('declaresPublicBaseUrl', () => {
  test('is false while BASE_URL is unset, empty or not a URL', () => {
    expect(declaresPublicBaseUrl({})).toBe(false)
    expect(declaresPublicBaseUrl({ BASE_URL: '' })).toBe(false)
    expect(declaresPublicBaseUrl({ BASE_URL: 'not a url' })).toBe(false)
  })

  test('is false for a loopback host', () => {
    expect(declaresPublicBaseUrl({ BASE_URL: 'http://localhost:3000' })).toBe(false)
    expect(declaresPublicBaseUrl({ BASE_URL: 'http://127.0.0.1:3000/' })).toBe(false)
    expect(declaresPublicBaseUrl({ BASE_URL: 'http://[::1]:3000' })).toBe(false)
  })

  test('is true for a host a client on the internet can reach', () => {
    expect(declaresPublicBaseUrl({ BASE_URL: 'https://crm.example.com/' })).toBe(true)
  })
})

describe('publishedBaseUrl', () => {
  test('is BASE_URL, kept whole, when it is set', () => {
    expect(
      publishedBaseUrl({ BASE_URL: 'https://a.example/', SOVRIUM_BASE_URL: 'https://b.example' })
    ).toBe('https://a.example/')
  })

  test('falls back to SOVRIUM_BASE_URL when BASE_URL is unset or empty', () => {
    expect(publishedBaseUrl({ SOVRIUM_BASE_URL: 'https://b.example' })).toBe('https://b.example')
    expect(publishedBaseUrl({ BASE_URL: '', SOVRIUM_BASE_URL: 'https://b.example' })).toBe(
      'https://b.example'
    )
  })

  test('is undefined when neither is set or both are empty', () => {
    expect(publishedBaseUrl({})).toBeUndefined()
    expect(publishedBaseUrl({ BASE_URL: '', SOVRIUM_BASE_URL: '' })).toBeUndefined()
  })
})
