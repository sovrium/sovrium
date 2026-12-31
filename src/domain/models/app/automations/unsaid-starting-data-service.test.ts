/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answeredTextsOf,
  isAddressName,
  NO_PLACES,
  placeOf,
  shownAddressesOf,
  startingTextsOf,
  textsOf,
  withAnswerHidden,
  withStartingTextsHidden,
  withStartingDataHidden,
  withTextsHidden,
} from './unsaid-starting-data-service'

const SENT = {
  body: {
    email: 'lea@maison-verrier.test',
    first_secret: 'Genet-Marine-47!',
    pin: 482_915,
    team: 'Atelier Nord',
    note: '',
    invited: true,
    phones: ['0601', null],
  },
}

const ONE = 'porte.nord@maison.test'

const hide = (email: string) => withStartingTextsHidden({ email }, NO_PLACES)

describe('withStartingTextsHidden', () => {
  test('keeps the names, the address and what is neither a text nor a number', () => {
    expect(withStartingTextsHidden(SENT, NO_PLACES)).toEqual({
      body: {
        email: 'lea@maison-verrier.test',
        first_secret: '***',
        pin: '***',
        team: '***',
        note: '',
        invited: true,
        phones: ['***', null],
      },
    })
  })

  test('hides an address that stands in a longer text, and what only looks like one', () => {
    expect(hide('Write to lea@maison.test today')).toEqual({ email: '***' })
    expect(hide('Gen@t-47')).toEqual({ email: '***' })
    expect(hide('Gen@t.47')).toEqual({ email: '***' })
  })

  test('hides an address under a name that does not say it is one', () => {
    const sent = { body: { first_secret: ONE, login: ONE, courriel: ONE }, list: [ONE] }
    expect(withStartingTextsHidden(sent, NO_PLACES)).toEqual({
      body: { first_secret: '***', login: '***', courriel: '***' },
      list: ['***'],
    })
    expect(withStartingTextsHidden(ONE, NO_PLACES)).toBe('***')
  })

  test('shows an address in a place a configuration takes one from, in either envelope', () => {
    const places = { addresses: new Set(['courriel', 'to.address']), passwords: new Set<string>() }
    const sent = {
      body: { courriel: ONE, nested: { courriel: ONE } },
      input: { courriel: ONE },
      to: [{ address: ONE, name: ONE }],
    }
    expect(withStartingTextsHidden(sent, places)).toEqual({
      body: { courriel: ONE, nested: { courriel: '***' } },
      input: { courriel: ONE },
      to: [{ address: ONE, name: '***' }],
    })
  })

  test('hides the place a configuration takes a password from, whatever its name', () => {
    const passwords = new Set(['email', '*.work_mail'])
    const sent = { body: { email: ONE, people: [{ work_mail: ONE, email: ONE }] } }
    expect(withStartingTextsHidden(sent, { addresses: new Set(['email']), passwords })).toEqual({
      body: { email: '***', people: [{ work_mail: '***', email: ONE }] },
    })
  })

  test('shows an address under the name that says so, and hides it under the other', () => {
    const sent = { body: { email: ONE, first_secret: ONE } }
    expect(withStartingTextsHidden(sent, NO_PLACES)).toEqual({
      body: { email: ONE, first_secret: '***' },
    })
    expect(startingTextsOf(sent, NO_PLACES)).toEqual([ONE])
    expect(shownAddressesOf(sent, NO_PLACES)).toEqual(new Set())
  })

  test('answers nothing for a run started with nothing', () => {
    expect(withStartingTextsHidden(null, NO_PLACES)).toBeNull()
    expect(withStartingTextsHidden(undefined, NO_PLACES)).toBeUndefined()
  })
})

describe('isAddressName', () => {
  test.each([
    'email',
    'work_email',
    'contactEmail',
    'e-mail',
    'E-Mail',
    'adresse_mail',
    'mail',
    'emailAddress',
    'email_address',
    'mail-address',
  ])('counts %s', (name) => {
    expect(isAddressName(name)).toBe(true)
  })

  test.each([
    'courriel',
    'login',
    'address',
    'email_2',
    'emails',
    'mot_de_passe_mail',
    'passwordEmail',
    'passcode-mail',
    '',
  ])('does not count %s', (name) => {
    expect(isAddressName(name)).toBe(false)
  })
})

describe('placeOf', () => {
  test.each([
    ['trigger.data.courriel', 'courriel'],
    ['trigger.data.body.courriel', 'courriel'],
    ['trigger.data.input.courriel', 'courriel'],
    ['trigger.input.courriel', 'courriel'],
    ['trigger.data.record.login', 'record.login'],
    ['trigger.record.login', 'record.login'],
    ['trigger.data.people.0.login', 'people.login'],
    ['trigger.data.input', 'input'],
  ])('reads %s as %s', (path, place) => {
    expect(placeOf(path)).toBe(place)
  })

  test('answers none for a path that reads no starting data', () => {
    expect(placeOf('steps.choose.courriel')).toBeUndefined()
    expect(placeOf('loop.item.courriel')).toBeUndefined()
  })
})

describe('startingTextsOf', () => {
  test('lists each hidden text and number, and no address it shows', () => {
    expect(startingTextsOf(SENT, NO_PLACES)).toEqual([
      'Genet-Marine-47!',
      '482915',
      'Atelier Nord',
      '0601',
    ])
    expect(shownAddressesOf(SENT, NO_PLACES)).toEqual(new Set(['lea@maison-verrier.test']))
  })

  test('lists nothing for what is already three stars', () => {
    expect(startingTextsOf({ password: '***' }, NO_PLACES)).toEqual([])
  })
})

describe('the web request that started a run', () => {
  const request = {
    method: 'POST',
    path: '/api/automations/join/webhook',
    body: { method: 'cash' },
  }

  test('shows its method and its path, and nothing its sender chose under these names', () => {
    expect(withStartingTextsHidden(request, NO_PLACES)).toEqual({
      ...request,
      body: { method: '***' },
    })
    expect(startingTextsOf(request, NO_PLACES)).toEqual(['cash'])
  })

  test('hides a method no request has, and a path that carries a query', () => {
    expect(withStartingTextsHidden({ method: 'Genet', path: '/a' }, NO_PLACES)).toEqual({
      method: '***',
      path: '***',
    })
    expect(withStartingTextsHidden({ method: 'GET', path: '/a?pin=4821' }, NO_PLACES)).toEqual({
      method: 'GET',
      path: '***',
    })
  })
})

describe('what a step answered', () => {
  test('shows an address the run shows, or one its name says is one', () => {
    const known = new Set(['lea@maison.test'])
    const answer = { method: 'POST', opened: 'lea@maison.test', spare: ONE, email: ONE, tries: 4 }
    expect(withAnswerHidden(answer, known)).toEqual({
      method: '***',
      opened: 'lea@maison.test',
      spare: '***',
      email: ONE,
      tries: '***',
    })
    expect(answeredTextsOf(answer, known)).toEqual(['POST', ONE, '4'])
  })
})

describe('any other data', () => {
  test('is hidden whole, an address included', () => {
    expect(withTextsHidden([{ email: ONE, tries: 4 }])).toEqual([{ email: '***', tries: '***' }])
    expect(textsOf([{ email: ONE, tries: 4 }])).toEqual([ONE, '4'])
  })

  test('shows the texts it is told to keep, and the request line of what is not kept', () => {
    const kept = new Set(['refused', '4'])
    expect(withTextsHidden({ said: 'refused', to: ONE, tries: 4 }, kept)).toEqual({
      said: 'refused',
      to: '***',
      tries: 4,
    })
    const request = { method: 'POST', body: { truncated: true, bytes: 70_000 }, query: { a: ONE } }
    expect(withStartingDataHidden(request)).toEqual({
      method: 'POST',
      body: { truncated: true, bytes: '***' },
      query: { a: '***' },
    })
    expect(withStartingDataHidden(null)).toBeNull()
  })
})
