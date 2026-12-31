/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressText,
  foldPlaceAnswer,
  geolocationPoint,
  placeColumnsOf,
  placeFault,
  placeQuestionOf,
  placeQuestionsOf,
  type PlaceQuestion,
} from './form-place-answer-service'

const ADDRESS: PlaceQuestion = {
  kind: 'address',
  name: 'shipping_address',
  parts: ['street', 'line2', 'city', 'region', 'postalCode', 'country'],
  required: true,
}
const LOCATION: PlaceQuestion = { kind: 'location', name: 'spot' }

describe('placeQuestionOf', () => {
  test('reads an address, its parts in drawing order, and a location', () => {
    expect(
      placeQuestionOf({
        kind: 'standalone',
        name: 'pickup',
        inputType: 'address',
        address: { parts: ['postalCode', 'street', 'city'] },
      })
    ).toEqual({
      kind: 'address',
      name: 'pickup',
      parts: ['street', 'city', 'postalCode'],
      required: false,
    })
    expect(placeQuestionOf({ kind: 'standalone', name: 'spot', inputType: 'location' })).toEqual(
      LOCATION
    )
  })

  test('reads a table field bound to a geolocation column as a location', () => {
    expect(
      placeQuestionsOf(
        [
          { kind: 'table-field', column: 'drop_point' },
          { kind: 'table-field', column: 'notes' },
        ],
        [
          { name: 'drop_point', type: 'geolocation' },
          { name: 'notes', type: 'single-line-text' },
        ]
      )
    ).toEqual([{ kind: 'location', name: 'drop_point' }])
  })
})

describe('foldPlaceAnswer', () => {
  test('folds the posted parts into one object, an empty part left out', () => {
    expect(
      foldPlaceAnswer(ADDRESS, {
        email: 'a@example.org',
        'shipping_address[street]': ' 12 Rue de la Pantoufle Rêveuse ',
        'shipping_address[line2]': '',
        'shipping_address[city]': 'Paris',
        'shipping_address[latitude]': '48.8693',
      })
    ).toEqual({
      email: 'a@example.org',
      shipping_address: {
        street: '12 Rue de la Pantoufle Rêveuse',
        city: 'Paris',
        latitude: 48.8693,
      },
    })
  })

  test('reads a location and its accuracy as numbers, the accuracy in whole metres', () => {
    expect(
      foldPlaceAnswer(LOCATION, {
        'spot[latitude]': '48.8566',
        'spot[longitude]': '2.3522',
        'spot[accuracy]': '19.6',
      })
    ).toEqual({ spot: { latitude: 48.8566, longitude: 2.3522, accuracy: 20 } })
  })

  test('leaves a question with nothing posted unanswered', () => {
    expect(foldPlaceAnswer(LOCATION, { 'spot[latitude]': '', 'spot[accuracy]': '' })).toEqual({})
  })
})

describe('placeFault', () => {
  test('a required address needs its street, city, postal code and country', () => {
    expect(placeFault(ADDRESS, { street: 'a', postalCode: '1', country: 'France' })).toBe(
      'form.addressCityMissingNamed'
    )
    expect(
      placeFault(ADDRESS, { street: 'a', city: 'b', postalCode: '1', country: 'France' })
    ).toBeUndefined()
  })

  test('refuses a part too long, a key that is not a part, and a part that is not text', () => {
    const whole = { street: 'a', city: 'b', postalCode: '1', country: 'France' }
    expect(placeFault(ADDRESS, { ...whole, street: 'R'.repeat(201) })).toBe(
      'form.invalidAddressNamed'
    )
    expect(placeFault(ADDRESS, { ...whole, county: 'Seine' })).toBe('form.invalidAddressNamed')
    expect(placeFault(ADDRESS, { ...whole, city: 4 })).toBe('form.invalidAddressNamed')
  })

  test('refuses a location off the globe', () => {
    expect(placeFault(LOCATION, { latitude: 91, longitude: 2 })).toBe('form.invalidLocationNamed')
    expect(placeFault(LOCATION, { latitude: 45, longitude: 4, accuracy: 20 })).toBeUndefined()
  })
})

describe('readings', () => {
  test('an address reads on one line', () => {
    expect(
      addressText({
        street: '12 Rue de la Pantoufle Rêveuse',
        city: 'Paris',
        postalCode: '75002',
        country: 'France',
      })
    ).toBe('12 Rue de la Pantoufle Rêveuse, 75002 Paris, France')
  })

  test('a location is written into a geolocation column as its point', () => {
    expect(geolocationPoint({ latitude: 45.7676, longitude: 4.8344 })).toBe('(45.7676,4.8344)')
    expect(geolocationPoint('elsewhere')).toBeUndefined()
  })
})

describe('placeColumnsOf', () => {
  const columns = [
    { name: 'office', type: 'json' },
    { name: 'site', type: 'geolocation' },
    { name: 'notes', type: 'long-text' },
  ]

  test('an address named after a json column and a location after a geolocation column are written into it', () => {
    expect(
      placeColumnsOf(
        {
          fields: [
            { kind: 'standalone', name: 'office', inputType: 'address' },
            { kind: 'standalone', name: 'site', inputType: 'location' },
          ],
        },
        columns
      )
    ).toEqual(['office', 'site'])
  })

  test('a place named after a column of another type, or a bound field, is not', () => {
    expect(
      placeColumnsOf(
        {
          fields: [
            { kind: 'standalone', name: 'notes', inputType: 'address' },
            { kind: 'standalone', name: 'office', inputType: 'location' },
            { kind: 'table-field', column: 'site' },
          ],
        },
        columns
      )
    ).toEqual([])
  })
})
