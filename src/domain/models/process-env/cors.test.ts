/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CORS_ORIGINS_VARIABLE, parseCorsEnvConfig, parseCorsOrigins } from './cors'

describe('parseCorsEnvConfig', () => {
  test('reads SOVRIUM_CORS_ORIGINS, and leaves it undefined when unset', () => {
    expect(parseCorsEnvConfig({})).toEqual({})
    expect(parseCorsEnvConfig({ SOVRIUM_CORS_ORIGINS: 'https://app.example.com' })).toEqual({
      origins: 'https://app.example.com',
    })
    expect(CORS_ORIGINS_VARIABLE).toBe('SOVRIUM_CORS_ORIGINS')
  })
})

describe('parseCorsOrigins', () => {
  test('unset is no list and no refusal, so the default deployment is unchanged', () => {
    expect(parseCorsOrigins(undefined)).toEqual({ _tag: 'Unset' })
  })

  test('accepts commas, spaces or both between origins', () => {
    expect(
      parseCorsOrigins('https://app.example.com, https://admin.example.com  http://localhost:5173')
    ).toEqual({
      _tag: 'Origins',
      origins: ['https://app.example.com', 'https://admin.example.com', 'http://localhost:5173'],
    })
  })

  test('writes each origin the way a browser sends it in the Origin header', () => {
    // A value pasted from the address bar must match: case, trailing slash and
    // the default port are not part of the Origin header a browser sends.
    expect(parseCorsOrigins('HTTPS://App.Example.com/')).toEqual({
      _tag: 'Origins',
      origins: ['https://app.example.com'],
    })
    expect(parseCorsOrigins('https://app.example.com:443 http://localhost:80')).toEqual({
      _tag: 'Origins',
      origins: ['https://app.example.com', 'http://localhost'],
    })
    expect(parseCorsOrigins('https://app.example.com:8443')).toEqual({
      _tag: 'Origins',
      origins: ['https://app.example.com:8443'],
    })
  })

  test('drops a duplicate origin', () => {
    expect(parseCorsOrigins('https://app.example.com,https://APP.example.com/')).toEqual({
      _tag: 'Origins',
      origins: ['https://app.example.com'],
    })
  })

  test('a blank value refuses as naming no origin', () => {
    expect(parseCorsOrigins('  ,  ')).toEqual({
      _tag: 'Refused',
      message: 'SOVRIUM_CORS_ORIGINS is set but names no origin',
    })
  })

  test('refuses every shape that would trust more than one named site', () => {
    expect(parseCorsOrigins('*')).toEqual({
      _tag: 'Refused',
      message: 'SOVRIUM_CORS_ORIGINS: "*" is not allowed (name each origin)',
    })
    expect(parseCorsOrigins('https://*.example.com')).toEqual({
      _tag: 'Refused',
      message: 'SOVRIUM_CORS_ORIGINS: "https://*.example.com" is not allowed (no wildcard host)',
    })
  })

  test('refuses a path and a plain-http origin on another host', () => {
    expect(parseCorsOrigins('https://app.example.com/dashboard')).toEqual({
      _tag: 'Refused',
      message:
        'SOVRIUM_CORS_ORIGINS: "https://app.example.com/dashboard" is not an origin (no path allowed)',
    })
    expect(parseCorsOrigins('http://app.example.com')).toEqual({
      _tag: 'Refused',
      message:
        'SOVRIUM_CORS_ORIGINS: "http://app.example.com" is not allowed (use https, or http only for localhost)',
    })
  })

  test('one bad entry refuses the whole list, naming it', () => {
    expect(parseCorsOrigins('https://app.example.com, app.example.com')).toEqual({
      _tag: 'Refused',
      message: 'SOVRIUM_CORS_ORIGINS: "app.example.com" is not an origin',
    })
  })
})
