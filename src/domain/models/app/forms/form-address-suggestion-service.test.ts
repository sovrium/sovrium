/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressLookupUrl,
  isAddressQuery,
  isJsonMediaType,
  readGeocoderAnswer,
} from './form-address-suggestion-service'

/** One geocoder result with a label and a road of the given lengths. */
const resultWith = (labelLength: number, roadLength = 10) => ({
  lat: '48.8606',
  lon: '2.3376',
  display_name: 'a'.repeat(labelLength),
  address: { road: 'r'.repeat(roadLength) },
})

describe('addressLookupUrl', () => {
  test('sends the typed text and the form settings, in a fixed order', () => {
    const url = new URL(
      addressLookupUrl('https://geo.example.org/search', {
        query: '12 rue de la p',
        language: 'fr',
        countries: ['fr', 'be'],
      })
    )
    expect([...url.searchParams]).toEqual([
      ['q', '12 rue de la p'],
      ['format', 'jsonv2'],
      ['addressdetails', '1'],
      ['limit', '5'],
      ['accept-language', 'fr'],
      ['countrycodes', 'fr,be'],
    ])
  })

  test('names no countries when the question names none', () => {
    const url = addressLookupUrl('https://geo.example.org/search', { query: 'abc', language: 'en' })
    expect(url).not.toContain('countrycodes')
  })
})

describe('readGeocoderAnswer', () => {
  test('maps each result to the address parts, and drops one without coordinates', () => {
    expect(
      readGeocoderAnswer([
        {
          lat: '48.8606',
          lon: '2.3376',
          display_name: '1, Rue de la Pantoufle Rêveuse, Saint-Ouen',
          address: {
            house_number: '1',
            road: 'Rue de la Pantoufle Rêveuse',
            town: 'Saint-Ouen',
            state: 'Île-de-France',
            postcode: '93400',
            country: 'France',
          },
        },
        { display_name: 'Nowhere', address: {} },
      ])
    ).toEqual([
      {
        label: '1, Rue de la Pantoufle Rêveuse, Saint-Ouen',
        street: '1 Rue de la Pantoufle Rêveuse',
        city: 'Saint-Ouen',
        region: 'Île-de-France',
        postalCode: '93400',
        country: 'France',
        latitude: 48.8606,
        longitude: 2.3376,
      },
    ])
  })

  test('leaves out a result whose label is over 300 characters, and keeps one of 300', () => {
    expect(readGeocoderAnswer([resultWith(301)])).toEqual([])
    expect(readGeocoderAnswer([resultWith(300)])?.map((s) => s.label.length)).toEqual([300])
  })

  test('leaves out a result one of whose parts is over 200 characters', () => {
    expect(readGeocoderAnswer([resultWith(20, 201)])).toEqual([])
    expect(readGeocoderAnswer([resultWith(20, 200)])).toHaveLength(1)
  })

  test('reads anything but a list as no answer', () => {
    expect(readGeocoderAnswer({ error: 'down' })).toBeUndefined()
  })
})

describe('isAddressQuery', () => {
  test('takes 3 to 200 characters', () => {
    expect(isAddressQuery('12')).toBe(false)
    expect(isAddressQuery('12 ')).toBe(false)
    expect(isAddressQuery('12 r')).toBe(true)
    expect(isAddressQuery('a'.repeat(201))).toBe(false)
  })
})

describe('isJsonMediaType', () => {
  test('reads JSON and a +json type, parameters and letter case aside', () => {
    expect(isJsonMediaType('application/json; charset=utf-8')).toBe(true)
    expect(isJsonMediaType('application/geo+json')).toBe(true)
    expect(isJsonMediaType('Application/JSON')).toBe(true)
  })

  test('refuses another type and a missing one', () => {
    expect(isJsonMediaType('text/html')).toBe(false)
    expect(isJsonMediaType(null)).toBe(false)
    expect(isJsonMediaType(undefined)).toBe(false)
  })
})
