/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe, mock, afterEach, beforeEach } from 'bun:test'
import { fetchRemoteSchema } from './remote-loader'

const validSchema = {
  name: 'Test App',
  description: 'Test description',
  design: { colors: { primary: '#000' } },
  pages: [],
}

// Save and restore globalThis.fetch to prevent test pollution across files
const originalFetch = globalThis.fetch
const originalResolveHint = process.env['SOVRIUM_TEST_RESOLVE_HOST']

/**
 * The address the test resolver answers for `example.com`: the SSRF guard
 * resolves the host before it fetches and sends the request to the address it
 * checked, so without the hint these tests would ask the machine's DNS.
 */
const EXAMPLE_ADDRESS = '93.184.216.34'

describe('remote-loader', () => {
  describe('fetchRemoteSchema', () => {
    beforeEach(() => {
      process.env['SOVRIUM_TEST_RESOLVE_HOST'] = `example.com=${EXAMPLE_ADDRESS}`
    })
    afterEach(() => {
      globalThis.fetch = originalFetch
      if (originalResolveHint === undefined) delete process.env['SOVRIUM_TEST_RESOLVE_HOST']
      else process.env['SOVRIUM_TEST_RESOLVE_HOST'] = originalResolveHint
    })
    test('fetches and parses JSON from remote URL with application/json content type', async () => {
      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(validSchema),
      }))

      globalThis.fetch = mockFetch as any

      const schema = await fetchRemoteSchema('https://example.com/schema.json')

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(mockFetch).toHaveBeenCalledTimes(1)
      // The SSRF guard validates the URL, resolves its host, and sends the
      // request to the address it checked, the name kept as the TLS server name.
      // The second argument is `withFetchTimeout`'s: it always attaches the
      // `AbortSignal` that carries the boot-time deadline (standing rule E6),
      // and asserting the signal is present is what pins the bound existing.
      expect(mockFetch).toHaveBeenCalledWith(
        new URL(`https://${EXAMPLE_ADDRESS}/schema.json`),
        expect.objectContaining({
          signal: expect.any(AbortSignal),
          tls: { serverName: 'example.com' },
        })
      )
    })

    test('fetches and parses YAML from remote URL with text/yaml content type', async () => {
      const yamlContent = `name: Test App
description: Test description
design:
  colors:
    primary: '#000'
pages: []`

      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/yaml' }),
        text: async () => yamlContent,
      }))

      globalThis.fetch = mockFetch as any

      const schema = await fetchRemoteSchema('https://example.com/schema.yaml')

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    test('detects JSON format from URL extension when content type is missing', async () => {
      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({}), // No content-type header
        text: async () => JSON.stringify(validSchema),
      }))

      globalThis.fetch = mockFetch as any

      const schema = await fetchRemoteSchema('https://example.com/schema.json')

      expect(schema.name).toBe('Test App')
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    test('detects YAML format from URL extension when content type is missing', async () => {
      const yamlContent = `name: Test App
description: Test description
design:
  colors:
    primary: '#000'
pages: []`

      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({}),
        text: async () => yamlContent,
      }))

      globalThis.fetch = mockFetch as any

      const schema = await fetchRemoteSchema('https://example.com/schema.yaml')

      expect(schema.name).toBe('Test App')
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    test('throws error when HTTP response is not ok (404)', async () => {
      const mockFetch = mock(async () => ({
        ok: false,
        status: 404,
        headers: new Headers({}),
        text: async () => 'Not Found',
      }))

      globalThis.fetch = mockFetch as any

      expect(async () => {
        await fetchRemoteSchema('https://example.com/missing.json')
      }).toThrow('Failed to fetch schema from https://example.com/missing.json: HTTP 404')
    })

    test('throws error when HTTP response is not ok (500)', async () => {
      const mockFetch = mock(async () => ({
        ok: false,
        status: 500,
        headers: new Headers({}),
        text: async () => 'Internal Server Error',
      }))

      globalThis.fetch = mockFetch as any

      expect(async () => {
        await fetchRemoteSchema('https://example.com/error.json')
      }).toThrow('Failed to fetch schema from https://example.com/error.json: HTTP 500')
    })

    test('throws error when network request fails', async () => {
      const mockFetch = mock(async () => {
        throw new Error('Network error: Connection refused')
      })

      globalThis.fetch = mockFetch as any

      expect(async () => {
        await fetchRemoteSchema('https://example.com/schema.json')
      }).toThrow('Failed to fetch or parse schema')
    })

    test('throws error when JSON parsing fails', async () => {
      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => 'invalid json {',
      }))

      globalThis.fetch = mockFetch as any

      expect(async () => {
        await fetchRemoteSchema('https://example.com/invalid.json')
      }).toThrow('Failed to fetch or parse schema')
    })

    test('throws error when YAML parsing fails', async () => {
      const mockFetch = mock(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/yaml' }),
        text: async () => 'invalid: yaml: content: [',
      }))

      globalThis.fetch = mockFetch as any

      expect(async () => {
        await fetchRemoteSchema('https://example.com/invalid.yaml')
      }).toThrow('Failed to fetch or parse schema')
    })

    // SSRF guard — private/loopback targets are blocked BEFORE any fetch unless
    // the SOVRIUM_ALLOW_PRIVATE_OUTBOUND opt-out is set.
    describe('SSRF guard', () => {
      const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
      const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE
      afterEach(() => {
        if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
        else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
        if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
        else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
      })

      test('blocks a loopback URL without fetching (SSRF enforced)', async () => {
        delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
        delete process.env.SOVRIUM_ALLOW_INSECURE
        const mockFetch = mock(async () => ({ ok: true, status: 200 }) as never)
        globalThis.fetch = mockFetch as never
        expect(async () => {
          await fetchRemoteSchema('http://127.0.0.1:9/schema.json')
        }).toThrow(/blocked|not allowed|private|loopback|ssrf|outbound/i)
        expect(mockFetch).toHaveBeenCalledTimes(0)
      })

      test('blocks an RFC1918 URL without fetching', async () => {
        delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
        delete process.env.SOVRIUM_ALLOW_INSECURE
        const mockFetch = mock(async () => ({ ok: true, status: 200 }) as never)
        globalThis.fetch = mockFetch as never
        expect(async () => {
          await fetchRemoteSchema('http://10.0.0.1/schema.json')
        }).toThrow(/blocked|not allowed|private|loopback|ssrf|outbound/i)
        expect(mockFetch).toHaveBeenCalledTimes(0)
      })

      test('permits a private URL under the SOVRIUM_ALLOW_PRIVATE_OUTBOUND opt-out', async () => {
        process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
        const mockFetch = mock(async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify(validSchema),
        }))
        globalThis.fetch = mockFetch as never
        const schema = await fetchRemoteSchema('http://127.0.0.1:4300/schema.json')
        expect(schema.name).toBe('Test App')
        expect(mockFetch).toHaveBeenCalledTimes(1)
      })
    })
  })
})
