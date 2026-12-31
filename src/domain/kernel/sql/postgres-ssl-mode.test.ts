/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pinPostgresSslMode } from './postgres-ssl-mode'

describe('pinPostgresSslMode', () => {
  describe('aliased modes are pinned to an explicit verify-full', () => {
    // `pg-connection-string@2.x` already treats these three as `verify-full`, so
    // the rewrite is a no-op today. It exists so the guarantee survives the v3
    // bump, where the same modes adopt libpq semantics and stop verifying.
    test('When sslmode is prefer Then it becomes verify-full', () => {
      expect(pinPostgresSslMode('postgres://u:p@host:5432/db?sslmode=prefer')).toBe(
        'postgres://u:p@host:5432/db?sslmode=verify-full'
      )
    })

    test('When sslmode is require Then it becomes verify-full', () => {
      expect(pinPostgresSslMode('postgres://u:p@host:5432/db?sslmode=require')).toBe(
        'postgres://u:p@host:5432/db?sslmode=verify-full'
      )
    })

    test('When sslmode is verify-ca Then it becomes verify-full', () => {
      expect(pinPostgresSslMode('postgres://u:p@host:5432/db?sslmode=verify-ca')).toBe(
        'postgres://u:p@host:5432/db?sslmode=verify-full'
      )
    })

    test('When the scheme is postgresql:// Then it is rewritten too', () => {
      expect(pinPostgresSslMode('postgresql://u:p@host/db?sslmode=require')).toBe(
        'postgresql://u:p@host/db?sslmode=verify-full'
      )
    })

    test('When other query parameters surround sslmode Then they keep their order and value', () => {
      expect(
        pinPostgresSslMode(
          'postgres://u:p@host/db?application_name=sovrium&sslmode=require&connect_timeout=10'
        )
      ).toBe(
        'postgres://u:p@host/db?application_name=sovrium&sslmode=verify-full&connect_timeout=10'
      )
    })
  })

  describe('deliberate operator choices pass through untouched', () => {
    // An operator on a private-CA or self-signed PostgreSQL is ALREADY forced
    // onto one of these two today, because `require` already means verify-full.
    // Rewriting them would break exactly the deployments that work now.
    test('When sslmode is no-verify Then it is unchanged', () => {
      const url = 'postgres://u:p@host/db?sslmode=no-verify'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When sslmode is disable Then it is unchanged', () => {
      const url = 'postgres://u:p@host/db?sslmode=disable'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When uselibpqcompat=true is present Then sslmode is left alone', () => {
      // The operator has explicitly opted into libpq semantics; honour it.
      const url = 'postgres://u:p@host/db?sslmode=require&uselibpqcompat=true'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When uselibpqcompat=false is present Then sslmode is still pinned', () => {
      // Only the literal `true` opts in — `pg-connection-string` compares with
      // `config.uselibpqcompat === 'true'`.
      expect(
        pinPostgresSslMode('postgres://u:p@host/db?sslmode=require&uselibpqcompat=false')
      ).toBe('postgres://u:p@host/db?sslmode=verify-full&uselibpqcompat=false')
    })

    test('When sslmode is uppercase Then it is unchanged', () => {
      // `pg-connection-string` matches lowercase literals with `===`, so an
      // uppercase mode never reaches its alias branch in either version.
      const url = 'postgres://u:p@host/db?sslmode=REQUIRE'
      expect(pinPostgresSslMode(url)).toBe(url)
    })
  })

  describe('idempotence and absent configuration', () => {
    test('When sslmode is already verify-full Then it is unchanged', () => {
      const url = 'postgres://u:p@host/db?sslmode=verify-full'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When applied twice Then the result is stable', () => {
      const once = pinPostgresSslMode('postgres://u:p@host/db?sslmode=require')
      expect(pinPostgresSslMode(once)).toBe(once)
    })

    test('When there is no query string Then it is unchanged', () => {
      const url = 'postgres://u:p@host:5432/db'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When the query string has no sslmode Then it is unchanged', () => {
      const url = 'postgres://u:p@host/db?application_name=sovrium'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When the query string is empty Then it is unchanged', () => {
      const url = 'postgres://u:p@host/db?'
      expect(pinPostgresSslMode(url)).toBe(url)
    })
  })

  describe('the password survives byte-identically', () => {
    // The reason this function splices the query segment instead of round-
    // tripping through `new URL().toString()`: that re-encodes reserved
    // characters in the userinfo and breaks authentication.
    test('When the password is percent-encoded Then every byte before the ? is preserved', () => {
      const credentials = 'postgres://sovrium:a%3Ab%2Fc%40d%25e%2Bf@db.internal:5432/mydb'
      expect(pinPostgresSslMode(`${credentials}?sslmode=require`)).toBe(
        `${credentials}?sslmode=verify-full`
      )
    })

    test('When the password contains a raw percent Then it is not double-encoded', () => {
      const result = pinPostgresSslMode('postgres://u:pa%ss@host/db?sslmode=require')
      expect(result.slice(0, result.indexOf('?'))).toBe('postgres://u:pa%ss@host/db')
      expect(result).not.toContain('%25')
    })

    test('When the password contains reserved characters Then they are untouched', () => {
      const result = pinPostgresSslMode("postgres://u:p!$&'()*+,;=@host/db?sslmode=prefer")
      expect(result).toBe("postgres://u:p!$&'()*+,;=@host/db?sslmode=verify-full")
    })
  })

  describe('malformed or foreign connection strings are returned unchanged', () => {
    test('When the string is not a PostgreSQL URL Then it is unchanged', () => {
      const url = 'not-a-url?sslmode=require'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When the scheme is another database Then it is unchanged', () => {
      const url = 'mysql://u:p@host/db?sslmode=require'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When the string is empty Then it is unchanged', () => {
      expect(pinPostgresSslMode('')).toBe('')
    })

    test('When the string is only a scheme Then it is unchanged', () => {
      const url = 'postgres://'
      expect(pinPostgresSslMode(url)).toBe(url)
    })

    test('When a SQLite file path is passed Then it is unchanged', () => {
      const url = './.sovrium/database.db'
      expect(pinPostgresSslMode(url)).toBe(url)
    })
  })
})
