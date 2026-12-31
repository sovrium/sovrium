/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detectFormat,
  detectFormatFromContentType,
  detectFormatFromUrl,
  getFileExtension,
  isDataConfig,
  isInlineJson,
  isUrl,
} from './format-detection'

describe('detectFormat', () => {
  test('should detect JSON format from .json extension', () => {
    expect(detectFormat('app.json')).toBe('json')
    expect(detectFormat('config.json')).toBe('json')
    expect(detectFormat('/path/to/app.json')).toBe('json')
  })

  test('should detect JSON format case-insensitively', () => {
    expect(detectFormat('app.JSON')).toBe('json')
    expect(detectFormat('app.Json')).toBe('json')
  })

  test('should detect YAML format from .yaml extension', () => {
    expect(detectFormat('app.yaml')).toBe('yaml')
    expect(detectFormat('config.yaml')).toBe('yaml')
    expect(detectFormat('/path/to/app.yaml')).toBe('yaml')
  })

  test('should detect YAML format from .yml extension', () => {
    expect(detectFormat('app.yml')).toBe('yaml')
    expect(detectFormat('config.yml')).toBe('yaml')
  })

  test('should detect YAML format case-insensitively', () => {
    expect(detectFormat('app.YAML')).toBe('yaml')
    expect(detectFormat('app.YML')).toBe('yaml')
  })

  test('should detect TypeScript format from .ts extension', () => {
    expect(detectFormat('app.ts')).toBe('typescript')
    expect(detectFormat('config.ts')).toBe('typescript')
    expect(detectFormat('/path/to/app.ts')).toBe('typescript')
  })

  test('should detect TypeScript format from .mts extension', () => {
    expect(detectFormat('app.mts')).toBe('typescript')
    expect(detectFormat('config.mts')).toBe('typescript')
  })

  test('should detect TypeScript format case-insensitively', () => {
    expect(detectFormat('app.TS')).toBe('typescript')
    expect(detectFormat('app.MTS')).toBe('typescript')
  })

  test('should return unsupported for .tsx files (not valid config format)', () => {
    expect(detectFormat('app.tsx')).toBe('unsupported')
  })

  test('should return unsupported for unknown extensions', () => {
    expect(detectFormat('app.txt')).toBe('unsupported')
    expect(detectFormat('app.xml')).toBe('unsupported')
    expect(detectFormat('app.toml')).toBe('unsupported')
    expect(detectFormat('app')).toBe('unsupported')
  })
})

describe('isDataConfig', () => {
  test('counts the three data endings, in any letter case', () => {
    const names = ['app.yaml', 'app.YML', 'project/App.Json', 'app.ts.json']
    expect(names.filter(isDataConfig)).toEqual(names)
  })

  test('takes every other name for code', () => {
    const names = [
      'app.ts',
      'app.TS',
      'app.mts',
      'app.cts',
      'app.js',
      'app.mjs',
      'app.cjs',
      'app.tsx',
      'app.jsx',
      'app.json.wasm',
      'app',
      'app.yaml/',
      '',
    ]
    expect(names.filter(isDataConfig)).toEqual([])
  })
})

describe('getFileExtension', () => {
  test('should extract file extension', () => {
    expect(getFileExtension('app.json')).toBe('json')
    expect(getFileExtension('app.yaml')).toBe('yaml')
    expect(getFileExtension('app.yml')).toBe('yml')
  })

  test('should extract extension from paths', () => {
    expect(getFileExtension('/path/to/app.json')).toBe('json')
    expect(getFileExtension('./config.yaml')).toBe('yaml')
  })

  test('should return empty string when no extension', () => {
    expect(getFileExtension('app')).toBe('')
    expect(getFileExtension('/path/to/file')).toBe('')
  })

  test('should handle multiple dots correctly', () => {
    expect(getFileExtension('app.config.json')).toBe('json')
    expect(getFileExtension('my.app.yaml')).toBe('yaml')
  })
})

describe('detectFormatFromContentType', () => {
  test('should detect JSON from application/json', () => {
    expect(detectFormatFromContentType('application/json')).toBe('json')
    expect(detectFormatFromContentType('application/json; charset=utf-8')).toBe('json')
  })

  test('should detect YAML from application/x-yaml', () => {
    expect(detectFormatFromContentType('application/x-yaml')).toBe('yaml')
    expect(detectFormatFromContentType('application/x-yaml; charset=utf-8')).toBe('yaml')
  })

  test('should detect YAML from text/yaml', () => {
    expect(detectFormatFromContentType('text/yaml')).toBe('yaml')
    expect(detectFormatFromContentType('text/yaml; charset=utf-8')).toBe('yaml')
  })

  test('should detect YAML from application/yaml, the registered type (RFC 9512)', () => {
    expect(detectFormatFromContentType('application/yaml')).toBe('yaml')
    expect(detectFormatFromContentType('application/yaml; charset=utf-8')).toBe('yaml')
  })

  test('should read the media type case-insensitively', () => {
    expect(detectFormatFromContentType('Application/JSON')).toBe('json')
    expect(detectFormatFromContentType('Application/YAML; charset=UTF-8')).toBe('yaml')
  })

  test('should not take a generic binary type for a format', () => {
    expect(detectFormatFromContentType('binary/octet-stream')).toBeUndefined()
    expect(detectFormatFromContentType('application/octet-stream')).toBeUndefined()
  })

  test('should return undefined for unknown content types', () => {
    expect(detectFormatFromContentType('text/plain')).toBeUndefined()
    expect(detectFormatFromContentType('text/html')).toBeUndefined()
    expect(detectFormatFromContentType('application/xml')).toBeUndefined()
    expect(detectFormatFromContentType('')).toBeUndefined()
  })
})

describe('detectFormatFromUrl', () => {
  test('should detect JSON from URL ending with .json', () => {
    expect(detectFormatFromUrl('https://example.com/schema.json')).toBe('json')
    expect(detectFormatFromUrl('http://localhost:3000/app.json')).toBe('json')
  })

  test('should detect YAML from URL ending with .yaml', () => {
    expect(detectFormatFromUrl('https://example.com/schema.yaml')).toBe('yaml')
    expect(detectFormatFromUrl('http://localhost:3000/app.yaml')).toBe('yaml')
  })

  test('should detect YAML from URL ending with .yml', () => {
    expect(detectFormatFromUrl('https://example.com/schema.yml')).toBe('yaml')
  })

  test('should detect format case-insensitively', () => {
    expect(detectFormatFromUrl('https://example.com/schema.JSON')).toBe('json')
    expect(detectFormatFromUrl('https://example.com/schema.YAML')).toBe('yaml')
  })

  test('should return undefined for URLs without recognized extension', () => {
    expect(detectFormatFromUrl('https://example.com/schema')).toBeUndefined()
    expect(detectFormatFromUrl('https://example.com/api/schema')).toBeUndefined()
    expect(detectFormatFromUrl('https://example.com/schema.txt')).toBeUndefined()
  })

  test('should read the extension of the path and ignore a presigned query string', () => {
    const presigned =
      '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=900&X-Amz-SignedHeaders=host' +
      '&X-Amz-Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7'
    expect(
      detectFormatFromUrl(`https://bucket.s3.amazonaws.com/starters/app.yaml${presigned}`)
    ).toBe('yaml')
    expect(
      detectFormatFromUrl(`https://bucket.s3.amazonaws.com/starters/app.yml${presigned}`)
    ).toBe('yaml')
    expect(
      detectFormatFromUrl(`https://bucket.s3.amazonaws.com/starters/app.json${presigned}`)
    ).toBe('json')
  })

  test('should never let the query string decide the format', () => {
    expect(detectFormatFromUrl('https://example.com/starter.yaml?download=starter.json')).toBe(
      'yaml'
    )
    expect(detectFormatFromUrl('https://example.com/starter.json?download=starter.yaml')).toBe(
      'json'
    )
    expect(detectFormatFromUrl('https://example.com/download?file=starter.yaml')).toBeUndefined()
    expect(detectFormatFromUrl('https://example.com/raw?format=.json')).toBeUndefined()
  })

  test('should ignore a fragment', () => {
    expect(detectFormatFromUrl('https://example.com/starter.json#pages')).toBe('json')
    expect(detectFormatFromUrl('https://example.com/share/k2p9#app.yaml')).toBeUndefined()
  })

  test('should read the path case-insensitively when a query string follows', () => {
    expect(detectFormatFromUrl('https://example.com/Starter.YAML?v=3')).toBe('yaml')
  })

  test('should return undefined, not throw, for a string that is not a URL', () => {
    expect(detectFormatFromUrl('not a url')).toBeUndefined()
  })
})

describe('isInlineJson', () => {
  test('should return true for strings starting with {', () => {
    expect(isInlineJson('{"name":"app"}')).toBe(true)
    expect(isInlineJson('{}')).toBe(true)
  })

  test('should handle leading whitespace', () => {
    expect(isInlineJson('  {"name":"app"}')).toBe(true)
    expect(isInlineJson('\n{"name":"app"}')).toBe(true)
    expect(isInlineJson('\t{"name":"app"}')).toBe(true)
  })

  test('should return false for non-JSON content', () => {
    expect(isInlineJson('name: app')).toBe(false)
    expect(isInlineJson('hello world')).toBe(false)
    expect(isInlineJson('["array"]')).toBe(false)
    expect(isInlineJson('')).toBe(false)
  })
})

describe('isUrl', () => {
  test('should return true for HTTP URLs', () => {
    expect(isUrl('http://example.com')).toBe(true)
    expect(isUrl('http://localhost:3000/schema.json')).toBe(true)
  })

  test('should return true for HTTPS URLs', () => {
    expect(isUrl('https://example.com')).toBe(true)
    expect(isUrl('https://api.example.com/v1/schema.yaml')).toBe(true)
  })

  test('should handle leading whitespace', () => {
    expect(isUrl('  https://example.com')).toBe(true)
    expect(isUrl('\nhttps://example.com')).toBe(true)
  })

  test('should return false for non-URL strings', () => {
    expect(isUrl('example.com')).toBe(false)
    expect(isUrl('file:///path/to/file.json')).toBe(false)
    expect(isUrl('ftp://example.com')).toBe(false)
    expect(isUrl('/path/to/file.json')).toBe(false)
    expect(isUrl('{"name":"app"}')).toBe(false)
    expect(isUrl('')).toBe(false)
  })
})
