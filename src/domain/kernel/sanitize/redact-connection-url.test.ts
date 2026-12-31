/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { redactConnectionUrl, withoutPasswordOf } from './redact-connection-url'

/** The sentinel every "absence" assertion below looks for. */
const PW = 'hunter2SECRET'

describe('redactConnectionUrl', () => {
  describe('the three `new URL` traps (DEC-109 D4)', () => {
    test('redacts a `jdbc:` prefixed DSN, which `new URL` leaves fully exposed', () => {
      // `new URL` parses this as protocol=jdbc: with empty username/password
      // and the whole remainder in `pathname`, so the redactor reads the
      // authority itself.
      const out = redactConnectionUrl(`jdbc:postgresql://admin:${PW}@h:5432/app`)

      expect(out).toBe('jdbc:postgresql://admin:***@h:5432/app')
      expect(out).not.toContain(PW)
    })

    test('returns a bare filesystem path unchanged, where `new URL` throws', () => {
      // The redactor never throws, whatever the input: it runs on addresses
      // that have already failed to parse.
      expect(redactConnectionUrl('./database.db')).toBe('./database.db')
    })

    test('does not percent-encode: a password containing `@` and `:` is absorbed whole', () => {
      // `new URL` would render `p@ss:word` as `p%40ss%3Aword`, which is also
      // why the value-matching `redactSecretsInValue` cannot be reused here.
      // Userinfo runs to the LAST `@`; the password runs from the FIRST `:`.
      const out = redactConnectionUrl('postgres://admin:p@ss:word@host:5432/db')

      expect(out).toBe('postgres://admin:***@host:5432/db')
      expect(out).not.toContain('ss:word')
      expect(out).not.toContain('%40')
    })
  })

  describe('diagnosability floor — everything non-secret survives', () => {
    test('keeps the scheme as typed, the host, the port and the database', () => {
      // The message echoes the URL so an operator who mistyped a scheme can
      // see what they typed. Redaction must not cost that.
      const out = redactConnectionUrl(
        `postgresql+psycopg://sovrium:${PW}@db.prod.internal:5432/appdb`
      )

      expect(out).toBe('postgresql+psycopg://sovrium:***@db.prod.internal:5432/appdb')
      expect(out).toContain('postgresql+psycopg://')
      expect(out).toContain('db.prod.internal')
      expect(out).toContain('5432')
      expect(out).toContain('appdb')
      expect(out).not.toContain(PW)
    })

    test('leaves a URL with no password untouched', () => {
      // Otherwise the common case regresses: an operator would wonder whether
      // they omitted a password when they simply never had one.
      expect(redactConnectionUrl('postgres://admin@h/app')).toBe('postgres://admin@h/app')
    })

    test('leaves a URL with no userinfo at all untouched', () => {
      expect(redactConnectionUrl('postgres://localhost:5432/app')).toBe(
        'postgres://localhost:5432/app'
      )
    })
  })

  describe('fails closed when the value cannot be decomposed', () => {
    test('elides an authority-less value that still looks like it carries userinfo', () => {
      // No `//`, so there is no authority to split — but an `@` precedes the first `/`. It is
      // redacted whole rather than half.
      const out = redactConnectionUrl(`postgres:admin:${PW}@host/db`)

      expect(out).toBe('***')
      expect(out).not.toContain(PW)
    })

    test('an `@` inside a path is a filename, not a credential', () => {
      expect(redactConnectionUrl('sqlite:./my@file.db')).toBe('sqlite:./my@file.db')
    })
  })

  describe('totality — never throws, for any input', () => {
    test.each([
      ['', ''],
      [':memory:', ':memory:'],
      ['file:', 'file:'],
      ['file:./database.db', 'file:./database.db'],
      ['sqlite:///var/x.db', 'sqlite:///var/x.db'],
      ['not a url at all', 'not a url at all'],
      ['//', '//'],
      ['@', '***'],
      ['://:@', '://:***@'],
    ])('redactConnectionUrl(%p) === %p without throwing', (input, expected) => {
      expect(() => redactConnectionUrl(input)).not.toThrow()
      expect(redactConnectionUrl(input)).toBe(expected)
    })
  })

  describe('applies to any scheme, by construction rather than enumeration', () => {
    test('redacts a scheme Sovrium does not support at all', () => {
      // The redactor carries no list of known schemes: a scheme it has never
      // seen is redacted like any other.
      expect(redactConnectionUrl(`mysql://root:${PW}@localhost:3306/app`)).toBe(
        'mysql://root:***@localhost:3306/app'
      )
    })

    test('redacts a mixed-case scheme', () => {
      expect(redactConnectionUrl(`Postgres://admin:${PW}@db.prod.internal:5432/app`)).toBe(
        'Postgres://admin:***@db.prod.internal:5432/app'
      )
    })
  })
})

describe('withoutPasswordOf', () => {
  test.each(['postgres', 'POSTGRES', 'Postgresql'])(
    'masks the password of a %s:// address wherever a program prints it',
    (scheme) => {
      const address = `${scheme}://admin:${PW}@db.internal:5432/app`
      expect(withoutPasswordOf(address, `database "${address}" does not exist`)).toBe(
        `database "${scheme}://admin:***@db.internal:5432/app" does not exist`
      )
    }
  )

  test('masks it as written and as read', () => {
    const address = 'postgres://admin:p%40ss%3Aword9@db/app'
    expect(withoutPasswordOf(address, 'got p%40ss%3Aword9, read p@ss:word9')).toBe(
      'got ***, read ***'
    )
  })

  test('masks each piece of a password written without its escapes', () => {
    const slash = 'postgres://admin:hunter2/SECRET@db/app'
    expect(withoutPasswordOf(slash, 'invalid integer value "hunter2" for "port"')).toBe(
      'invalid integer value "***" for "port"'
    )
    expect(withoutPasswordOf(slash, 'database "SECRET@db/app"')).toBe('database "***@db/app"')
    expect(withoutPasswordOf('postgres://admin:p@ss:word@db/app', 'host "ss"')).toBe('host "***"')
  })

  test('masks the passwords an address names in its query', () => {
    const address = 'postgres://db/app?user=admin&password=hunter2SECRET&sslpassword=keyFile%21'
    expect(withoutPasswordOf(address, `${address} keyFile!`)).toBe(
      'postgres://db/app?user=admin&password=***&sslpassword=*** ***'
    )
  })

  test('leaves the words a short password is only a part of', () => {
    expect(withoutPasswordOf('postgres://admin:app@db/x', 'application "app" failed')).toBe(
      'application "***" failed'
    )
  })

  test('takes every character of a password as itself', () => {
    const password = 'a.b*c+(d)[e]{2}|^$-1'
    expect(withoutPasswordOf(`postgres://admin:${password}@db/x`, `got ${password}.`)).toBe(
      'got ***.'
    )
  })

  test.each([
    '',
    'postgres://db/app',
    'postgres://admin@db/app',
    './database.db',
    'postgres://a:@b',
  ])('leaves the text as it is for %p, which holds none', (address) => {
    expect(withoutPasswordOf(address, 'connection to db failed')).toBe('connection to db failed')
  })
})
