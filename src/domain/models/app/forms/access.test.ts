/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AccessEmailDomainsSchema, FormAccessSchema } from './access'

describe('FormAccessSchema', () => {
  test('accepts public access (require: all)', () => {
    const result = Schema.decodeSync(FormAccessSchema)({ require: 'all' })
    expect(result.require).toBe('all')
  })

  test('accepts authenticated', () => {
    const result = Schema.decodeSync(FormAccessSchema)({ require: 'authenticated' })
    expect(result.require).toBe('authenticated')
  })

  test('accepts role array', () => {
    const result = Schema.decodeSync(FormAccessSchema)({
      require: ['admin', 'editor'],
    })
    expect(result.require).toEqual(['admin', 'editor'])
  })

  test('accepts redirectTo', () => {
    const result = Schema.decodeSync(FormAccessSchema)({
      require: 'authenticated',
      redirectTo: '/login',
    })
    expect(result.redirectTo).toBe('/login')
  })

  test('rejects redirectTo without leading slash', () => {
    expect(() =>
      Schema.decodeSync(FormAccessSchema)({
        require: 'authenticated',
        redirectTo: 'login',
      })
    ).toThrow()
  })

  test('accepts a password read from a declared variable', () => {
    const result = Schema.decodeSync(FormAccessSchema)({
      require: 'all',
      password: '$env.BOARD_SURVEY_PASSWORD',
    })
    expect(result.password).toBe('$env.BOARD_SURVEY_PASSWORD')
  })

  test('rejects a literal password, naming the $env.NAME form', () => {
    for (const password of [
      'tulip-harbour-42',
      '$env.lowercase',
      'prefix $env.SURVEY_PASSWORD',
      '',
    ]) {
      expect(() => Schema.decodeSync(FormAccessSchema)({ require: 'all', password })).toThrow(
        /\$env\.NAME/
      )
    }
  })
})

describe('AccessEmailDomainsSchema', () => {
  const decode = Schema.decodeUnknownSync(AccessEmailDomainsSchema)

  test('accepts one or more domains', () => {
    expect(decode(['atelier-marceau.example', 'Marceau-Studio.example'])).toEqual([
      'atelier-marceau.example',
      'Marceau-Studio.example',
    ])
  })

  test('refuses an address, a wildcard, a scheme or a path', () => {
    for (const value of [
      'ines@atelier-marceau.example',
      '*.atelier-marceau.example',
      'https://atelier-marceau.example',
      'atelier-marceau.example/team',
      'localhost',
    ]) {
      expect(() => decode([value])).toThrow(/after the @/)
    }
  })

  test('refuses an empty list and more than fifty domains', () => {
    expect(() => decode([])).toThrow()
    expect(() => decode(Array.from({ length: 51 }, (_, index) => `site${index}.example`))).toThrow()
    expect(decode(Array.from({ length: 50 }, (_, index) => `site${index}.example`))).toHaveLength(
      50
    )
  })

  test('sits on a form access beside require', () => {
    const access = Schema.decodeSync(FormAccessSchema)({
      require: 'authenticated',
      emailDomains: ['atelier-marceau.example'],
    })
    expect(access.emailDomains).toEqual(['atelier-marceau.example'])
  })
})

describe('FormAccessSchema countries and expires', () => {
  test('accepts a block list and an allow list of country codes', () => {
    const decode = Schema.decodeSync(FormAccessSchema)
    expect(decode({ require: 'all', countries: { block: ['RU'] } }).countries?.block).toEqual([
      'RU',
    ])
    expect(decode({ require: 'all', countries: { allow: ['FR', 'BE'] } }).countries?.allow).toEqual(
      ['FR', 'BE']
    )
  })

  test('refuses a code that is not two capital letters', () => {
    const decode = Schema.decodeUnknownSync(FormAccessSchema)
    expect(() => decode({ require: 'all', countries: { block: ['fr'] } })).toThrow()
    expect(() => decode({ require: 'all', countries: { block: ['FRA'] } })).toThrow()
  })

  test('accepts a role expiry written as a date or an instant with its offset', () => {
    const access = Schema.decodeSync(FormAccessSchema)({
      require: ['member', 'contractor'],
      expires: [
        { role: 'contractor', on: '2026-12-31' },
        { role: 'member', on: '2027-06-30T18:00:00+02:00' },
      ],
    })
    expect(access.expires).toHaveLength(2)
  })

  test('refuses an expiry date written another way', () => {
    expect(() =>
      Schema.decodeSync(FormAccessSchema)({
        require: ['contractor'],
        expires: [{ role: 'contractor', on: '31/12/2026' }],
      })
    ).toThrow()
  })
})
