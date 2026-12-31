/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  deriveContentDirIndexBasePath,
  deriveTrailingDynamicParamName,
} from './content-dir-index-base-path'

describe('deriveContentDirIndexBasePath', () => {
  test('strips a trailing :param segment from a nested collection path', () => {
    expect(deriveContentDirIndexBasePath('/en/docs/:slug')).toBe('/en/docs')
  })

  test('strips a trailing wildcard :param* segment', () => {
    expect(deriveContentDirIndexBasePath('/docs/:path*')).toBe('/docs')
  })

  test('normalizes a root-level collection (/:slug) to the root path', () => {
    expect(deriveContentDirIndexBasePath('/:slug')).toBe('/')
  })

  test('returns undefined for a path with no trailing dynamic segment', () => {
    expect(deriveContentDirIndexBasePath('/en/docs')).toBeUndefined()
  })

  test('returns undefined when the dynamic segment is not trailing', () => {
    expect(deriveContentDirIndexBasePath('/:lang/docs')).toBeUndefined()
  })

  test('returns undefined for the root path itself', () => {
    expect(deriveContentDirIndexBasePath('/')).toBeUndefined()
  })
})

describe('deriveTrailingDynamicParamName', () => {
  test('names a trailing :param segment', () => {
    expect(deriveTrailingDynamicParamName('/en/docs/:slug')).toBe('slug')
  })

  test('names a trailing wildcard :param* segment', () => {
    expect(deriveTrailingDynamicParamName('/docs/:path*')).toBe('path')
  })

  test('names the root-level dynamic segment (/:slug)', () => {
    expect(deriveTrailingDynamicParamName('/:slug')).toBe('slug')
  })

  test('returns undefined for a path with no trailing dynamic segment', () => {
    expect(deriveTrailingDynamicParamName('/en/docs')).toBeUndefined()
  })

  test('returns undefined when the dynamic segment is not trailing', () => {
    expect(deriveTrailingDynamicParamName('/:lang/docs')).toBeUndefined()
  })
})
