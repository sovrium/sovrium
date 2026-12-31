/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isDebugLevel, isDebugNamespaceOn, parseLoggingConfig } from './logging'

describe('parseLoggingConfig', () => {
  test('defaults to info when LOG_LEVEL is unset (non-development)', () => {
    expect(parseLoggingConfig({}).level).toBe('info')
    expect(parseLoggingConfig({ NODE_ENV: 'production' }).level).toBe('info')
  })

  test('resolves debug in development when LOG_LEVEL is unset', () => {
    expect(parseLoggingConfig({ NODE_ENV: 'development' }).level).toBe('debug')
  })

  test('LOG_LEVEL=debug wins regardless of NODE_ENV', () => {
    expect(parseLoggingConfig({ LOG_LEVEL: 'debug' }).level).toBe('debug')
    expect(parseLoggingConfig({ LOG_LEVEL: 'debug', NODE_ENV: 'production' }).level).toBe('debug')
  })

  test('development stays verbose and is not overridden by a non-debug LOG_LEVEL', () => {
    // The gate is `LOG_LEVEL==='debug' || NODE_ENV==='development'`.
    expect(parseLoggingConfig({ LOG_LEVEL: 'info', NODE_ENV: 'development' }).level).toBe('debug')
    expect(parseLoggingConfig({ LOG_LEVEL: 'warn', NODE_ENV: 'development' }).level).toBe('debug')
  })

  test('recognizes explicit non-debug levels (non-development)', () => {
    expect(parseLoggingConfig({ LOG_LEVEL: 'info' }).level).toBe('info')
    expect(parseLoggingConfig({ LOG_LEVEL: 'warn' }).level).toBe('warn')
    expect(parseLoggingConfig({ LOG_LEVEL: 'error' }).level).toBe('error')
  })

  test('unrecognized LOG_LEVEL falls back to info (never throws)', () => {
    expect(parseLoggingConfig({ LOG_LEVEL: 'verbose' }).level).toBe('info')
    expect(parseLoggingConfig({ LOG_LEVEL: 'trace' }).level).toBe('info')
  })

  test('level matching is case-sensitive (matches the historical gate)', () => {
    // Only the lowercase literal `debug` enables debug.
    expect(parseLoggingConfig({ LOG_LEVEL: 'DEBUG' }).level).toBe('info')
    expect(parseLoggingConfig({ LOG_LEVEL: 'Debug', NODE_ENV: 'production' }).level).toBe('info')
  })

  test('empty / whitespace LOG_LEVEL is treated as unset', () => {
    expect(parseLoggingConfig({ LOG_LEVEL: '' }).level).toBe('info')
    expect(parseLoggingConfig({ LOG_LEVEL: '   ' }).level).toBe('info')
    expect(parseLoggingConfig({ LOG_LEVEL: '  ', NODE_ENV: 'development' }).level).toBe('debug')
  })
})

describe('isDebugLevel', () => {
  test('is true only for the debug level', () => {
    expect(isDebugLevel({ level: 'debug' })).toBe(true)
    expect(isDebugLevel({ level: 'info' })).toBe(false)
    expect(isDebugLevel({ level: 'warn' })).toBe(false)
    expect(isDebugLevel({ level: 'error' })).toBe(false)
  })
})

describe('isDebugNamespaceOn', () => {
  test('is on when DEBUG names the namespace, among others or alone', () => {
    expect(isDebugNamespaceOn({ DEBUG: 'sovrium:templates' }, 'sovrium:templates')).toBe(true)
    expect(isDebugNamespaceOn({ DEBUG: 'x,sovrium:templates' }, 'sovrium:templates')).toBe(true)
  })

  test('is off when DEBUG is unset or names something else', () => {
    expect(isDebugNamespaceOn({}, 'sovrium:templates')).toBe(false)
    expect(isDebugNamespaceOn({ DEBUG: 'sovrium:other' }, 'sovrium:templates')).toBe(false)
  })
})
