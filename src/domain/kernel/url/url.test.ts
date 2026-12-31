/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { HttpUrlSchema, PageAddressSchema, SharingImageAddressSchema } from './url'

describe('HttpUrlSchema', () => {
  describe('Valid URLs', () => {
    test('should accept HTTPS URL with domain', () => {
      // Given
      const url = 'https://example.com'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTP URL with domain', () => {
      // Given
      const url = 'http://example.com'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with path', () => {
      // Given
      const url = 'https://example.com/path/to/resource'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with query parameters', () => {
      // Given
      const url = 'https://example.com/search?q=test&page=1'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with fragment', () => {
      // Given
      const url = 'https://example.com/page#section'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with port', () => {
      // Given
      const url = 'https://example.com:8080/api'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTP URL with subdomain', () => {
      // Given
      const url = 'http://api.example.com/endpoint'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with multiple subdomains', () => {
      // Given
      const url = 'https://www.blog.example.com'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept HTTPS URL with authentication', () => {
      // Given
      const url = 'https://user:pass@example.com/secure'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept localhost URLs', () => {
      // Given
      const httpUrl = 'http://localhost:3000'
      const httpsUrl = 'https://localhost:8080/api'

      // When
      const httpResult = Schema.decodeSync(HttpUrlSchema)(httpUrl)
      const httpsResult = Schema.decodeSync(HttpUrlSchema)(httpsUrl)

      // Then
      expect(httpResult).toBe(httpUrl)
      expect(httpsResult).toBe(httpsUrl)
    })

    test('should accept IP address URLs', () => {
      // Given
      const url = 'http://192.168.1.1:8080'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })

    test('should accept URLs with complex paths', () => {
      // Given
      const url = 'https://cdn.example.com/assets/images/logo-v2.1.0.png'

      // When
      const result = Schema.decodeSync(HttpUrlSchema)(url)

      // Then
      expect(result).toBe(url)
    })
  })

  describe('Invalid URLs', () => {
    test('should reject FTP protocol', () => {
      // Given
      const url = 'ftp://example.com/file.txt'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject file protocol', () => {
      // Given
      const url = 'file:///path/to/file.html'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject relative paths', () => {
      // Given
      const url = '/path/to/resource'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject URLs without protocol', () => {
      // Given
      const url = 'example.com'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject mailto links', () => {
      // Given
      const url = 'mailto:user@example.com'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject tel links', () => {
      // Given
      const url = 'tel:+1234567890'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject data URLs', () => {
      // Given
      const url = 'data:text/plain;base64,SGVsbG8gV29ybGQ='

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject WebSocket protocol', () => {
      // Given
      const url = 'ws://example.com/socket'

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject empty string', () => {
      // Given
      const url = ''

      // When/Then
      expect(() => {
        Schema.decodeSync(HttpUrlSchema)(url)
      }).toThrow('URL must start with http:// or https://')
    })

    test('should reject non-string values', () => {
      // Given
      const invalidInputs = [null, undefined, 123, true, {}, []]

      // When/Then
      invalidInputs.forEach((input) => {
        expect(() => {
          Schema.decodeUnknownSync(HttpUrlSchema)(input)
        }).toThrow()
      })
    })
  })
})

const acceptsSharingImage = (value: string): boolean =>
  Schema.decodeResult(SharingImageAddressSchema)(value)._tag === 'Success'

describe('SharingImageAddressSchema', () => {
  const accepts = acceptsSharingImage

  test('accepts a URL, a site path, a $t: key and a $record template', () => {
    expect(accepts('https://example.com/card.png')).toBe(true)
    expect(accepts('/og-en.png')).toBe(true)
    expect(accepts('$t:og.image')).toBe(true)
    expect(accepts('$record.cover')).toBe(true)
  })

  test('refuses a protocol-relative address and a bare file name', () => {
    expect(accepts('//cdn.example.com/card.png')).toBe(false)
    expect(accepts('card.png')).toBe(false)
  })
})

const acceptsPageAddress = (value: string): boolean =>
  Schema.decodeResult(PageAddressSchema)(value)._tag === 'Success'

describe('PageAddressSchema', () => {
  test('accepts a URL, a $t: key followed by a path, and a $record template', () => {
    expect(acceptsPageAddress('https://example.com/en/about')).toBe(true)
    expect(acceptsPageAddress('$t:seo.base/about')).toBe(true)
    expect(acceptsPageAddress('$t:seo.about')).toBe(true)
    expect(acceptsPageAddress('https://example.com/products/$record.slug')).toBe(true)
  })

  test('refuses a site path, a protocol-relative address and a key not at the start', () => {
    expect(acceptsPageAddress('/en/about')).toBe(false)
    expect(acceptsPageAddress('//example.com/about')).toBe(false)
    expect(acceptsPageAddress('about/$t:seo.base')).toBe(false)
  })
})
