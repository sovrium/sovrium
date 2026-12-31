/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import {
  addressProblem,
  openedPostgresAddress,
  openedPostgresNames,
  withoutOpenedPassword,
} from './postgres-address'

const isPostgresSetting = (name: string): boolean => name.startsWith('PG')

const before = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => isPostgresSetting(name))
)

const clear = (): void => {
  for (const name of Object.keys(process.env).filter(isPostgresSetting)) delete process.env[name]
}

const opened = (databaseUrl: string, settings: Readonly<Record<string, string>> = {}) => {
  clear()
  Object.assign(process.env, settings)
  return openedPostgresAddress(databaseUrl)
}

const named = (databaseUrl: string, settings: Readonly<Record<string, string>> = {}) => {
  clear()
  Object.assign(process.env, settings)
  return openedPostgresNames(databaseUrl)
}

/** The key file the address written out names, for one that names `key`. */
const keyOf = (key: string): string | null =>
  new URL(opened(`postgres://claire@db.example/atelier?sslkey=${key}`).address).searchParams.get(
    'sslkey'
  )

const problemOf = (parameters: string) => {
  clear()
  return addressProblem(`postgres://claire@db.example/atelier${parameters}`)
}

afterEach(clear)
afterAll(() => {
  Object.assign(process.env, before)
})

describe('openedPostgresAddress', () => {
  test('writes every part of the address, the password apart', () => {
    expect(opened('postgres://claire:p%40ss%25word@db.example:5433/atelier')).toEqual({
      address: 'postgres://claire@db.example:5433/atelier',
      password: 'p@ss%word',
      whole: 'postgres://claire:p%40ss%25word@db.example:5433/atelier',
    })
  })

  test('completes what is missing from the environment, as Sovrium’s own connection does', () => {
    const settings = {
      PGHOST: 'db.example',
      PGPORT: '5433',
      PGUSER: 'claire',
      PGPASSWORD: 'secret-of-claire',
      PGDATABASE: 'atelier',
    }
    expect(opened('postgres:///other', settings)).toEqual({
      address: 'postgres://claire@db.example:5433/atelier',
      password: 'secret-of-claire',
      whole: 'postgres://claire:secret-of-claire@db.example:5433/atelier',
    })
  })

  test('takes the server, the port and the role from the address, and the database from PGDATABASE', () => {
    const settings = { PGHOST: 'elsewhere', PGPORT: '1', PGUSER: 'bob', PGDATABASE: 'today' }
    expect(opened('postgres://claire@db.example:5433/older', settings).address).toBe(
      'postgres://claire@db.example:5433/today'
    )
  })

  test('writes a numbered server between brackets, whoever gave it', () => {
    const address = 'postgres://claire@[::1]:5432/atelier'
    expect(opened(address).address).toBe(address)
    const settings = { PGHOST: '::1', PGUSER: 'claire' }
    expect(opened('postgres:///atelier', settings).address).toBe(address)
  })

  test('names a local socket by its folder, whoever gave it', () => {
    const expected = 'postgres://claire@localhost:5433/atelier?host=%2Frun%2Fpostgresql'
    expect(opened('postgres:///atelier?host=/run/postgresql&port=5433&user=claire').address).toBe(
      expected
    )
    const settings = { PGHOST: '/run/postgresql', PGPORT: '5433', PGUSER: 'claire' }
    expect(opened('postgres:///atelier', settings).address).toBe(expected)
  })

  test('says how to connect as the address did, its files by their whole path', () => {
    expect(
      opened(
        'PostgreSQL://claire@db.example/my%20app?sslmode=verify-full&sslrootcert=certs/ca.pem&options=-c%20a%3Db'
      ).address
    ).toBe(
      `postgres://claire@db.example:5432/my%20app?sslrootcert=${encodeURIComponent(resolve('certs/ca.pem'))}&options=-c%20a%3Db&sslmode=verify-full`
    )
    const machine = 'postgres://claire@db.example:5432/atelier?sslrootcert=system'
    expect(opened(machine).address).toBe(`${machine}&sslmode=verify-full`)
  })

  test('takes the database a parameter of the address names above every other', () => {
    const named = 'postgres://claire@db.example:5432/other'
    const from = 'postgres://claire@db.example/atelier?database=other'
    expect(opened(from).whole).toBe(named)
    expect(opened(from, { PGDATABASE: 'today' }).address).toBe(named)
    expect(opened(`${from}&dbname=older`).address).toBe(named)
    expect(opened('postgres://claire@db.example/atelier?dbname=other').address).toBe(named)
    // Another spelling is a setting PostgreSQL does not have: it says so itself.
    expect(opened('postgres://claire@db.example/atelier?DATABASE=other').address).toBe(
      'postgres://claire@db.example:5432/atelier?DATABASE=other'
    )
  })

  test('keeps the parameters of an address that names no server before its path', () => {
    const file = encodeURIComponent(resolve('ca.pem'))
    const parameters = 'host=db.example&sslmode=verify-full&sslrootcert=ca.pem'
    for (const start of ['claire:pass%40word@', 'claire:pass%40word@:5432']) {
      const { address, whole } = opened(`postgres://${start}/atelier?${parameters}`)
      const place = `db.example:5432/atelier?sslrootcert=${file}&sslmode=verify-full`
      expect(address).toBe(`postgres://claire@${place}`)
      expect(whole).toBe(`postgres://claire:pass%40word@${place}`)
    }
  })

  test('encrypts as the connection does, whoever asked for it, and never less', () => {
    const start = 'postgres://claire@db.example:5432/atelier'
    expect(opened(start, { PG_SSLMODE: 'verify-full' }).whole).toBe(`${start}?sslmode=verify-full`)
    expect(opened(`${start}?sslmode=require`, { PG_SSLMODE: 'verify-full' }).address).toBe(
      `${start}?sslmode=require`
    )
    // Nobody asked: nothing is said, and the programs still encrypt when the server can.
    expect(opened(start).address).toBe(start)
    // A certificate authority makes Sovrium's connection check the whole of the certificate.
    expect(opened(`${start}?SSLMODE=require&sslrootcert=/ca.pem`).address).toBe(
      `${start}?sslrootcert=%2Fca.pem&sslmode=verify-full`
    )
  })

  test('names a numbered server with its zone in the parameter both sides read', () => {
    const expected = 'postgres://claire@localhost:5433/atelier?host=fe80%3A%3A1%25en0'
    const settings = { PGHOST: 'fe80::1%en0', PGPORT: '5433', PGUSER: 'claire' }
    expect(opened('postgres:///atelier', settings).address).toBe(expected)
    expect(opened(expected).address).toBe(expected)
  })

  test('has no password in what goes in an argument, whatever the case of its parameter', () => {
    for (const name of ['password', 'PASSWORD', 'Password']) {
      expect(opened(`postgres://claire@db.example/atelier?${name}=secret-of-claire`)).toEqual({
        address: 'postgres://claire@db.example:5432/atelier',
        password: 'secret-of-claire',
        whole: 'postgres://claire:secret-of-claire@db.example:5432/atelier',
      })
    }
    const { address } = opened('postgres://claire@db.example/atelier?SSLPassword=azerty-1284')
    expect(address).not.toContain('azerty-1284')
  })

  test('leaves a key that is not a file as it is, and writes a key file whole', () => {
    expect(keyOf('pkcs11:token')).toBe('pkcs11:token')
    expect(keyOf('keys/claire.pem')).toBe(resolve('keys/claire.pem'))
  })

  test('leaves out what would choose another server, role or database', () => {
    expect(
      opened(
        'postgres://claire@db.example/atelier?hostaddr=10.0.0.9&service=other&target_session_attrs=primary&sslmode=require'
      ).address
    ).toBe('postgres://claire@db.example:5432/atelier?sslmode=require')
  })

  test('opens the same database when Sovrium itself is given the address written out', () => {
    const { whole } = opened('postgres:///other', {
      PGHOST: '/run/postgresql',
      PGUSER: 'claire',
      PGPASSWORD: 'p@ss:w/rd',
      PGDATABASE: 'atelier',
    })
    clear()
    expect(openedPostgresAddress(whole).whole).toBe(whole)
  })
})

describe('openedPostgresNames', () => {
  test('reads the names as they are, and nothing else of the address', () => {
    expect(named('postgres://marie%20claire:p%40ss@db.example/mon%20atelier')).toEqual({
      database: 'mon atelier',
      role: 'marie claire',
    })
  })

  test('takes what the environment completes, and the database a parameter names', () => {
    const settings = { PGUSER: 'claire', PGDATABASE: 'today' }
    expect(named('postgres://db.example/older', settings)).toEqual({
      database: 'today',
      role: 'claire',
    })
    expect(named('postgres://bob@db.example/older?database=other', settings)).toEqual({
      database: 'other',
      role: 'bob',
    })
  })
})

describe('addressProblem', () => {
  test('is a socket file the programs do not look for', () => {
    for (const name of ['path', 'socket']) {
      expect(problemOf(`?${name}=/run/pooler/proxy.sock`)).toEqual({
        kind: 'socket-name',
        file: 'proxy.sock',
      })
    }
    expect(problemOf('?path=/run/postgresql/.s.PGSQL.5433')).toBeUndefined()
    expect(problemOf('?host=/run/postgresql')).toBeUndefined()
  })

  test('is the passphrase of a key', () => {
    expect(problemOf('?sslmode=require&sslpassword=azerty-1284')).toEqual({
      kind: 'key-passphrase',
    })
    expect(problemOf('?SSLPASSWORD=azerty-1284')).toEqual({ kind: 'key-passphrase' })
    expect(problemOf('?sslpassword=')).toBeUndefined()
    expect(addressProblem('postgres://claire@/atelier?host=db&sslpassword=azerty')).toEqual({
      kind: 'key-passphrase',
    })
  })

  test('is none for an address that needs nothing, or that no connection is made from', () => {
    expect(problemOf('')).toBeUndefined()
    expect(problemOf('?sslmode=nonsense')).toBeUndefined()
  })
})

describe('withoutOpenedPassword', () => {
  test('masks the password of the address and the one the environment gave', () => {
    clear()
    expect(withoutOpenedPassword('postgres://u:hunter2SECRET@h/a', 'no hunter2SECRET')).toBe(
      'no ***'
    )
    process.env['PGPASSWORD'] = 'fromTheEnvironment'
    expect(withoutOpenedPassword('postgres://u@h/a', 'no fromTheEnvironment')).toBe('no ***')
  })

  test('leaves what is said of a database in a file, which it never opens', () => {
    expect(withoutOpenedPassword('file:/srv/no/such/folder/a.db', 'disk is full')).toBe(
      'disk is full'
    )
  })
})
