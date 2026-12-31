/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cellWithout,
  possibleNames,
  severalNamesIn,
  type KnownNames,
} from './import-several-names-service'

const keyOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const knowing = (...names: readonly string[]): KnownNames => ({
  keyOf,
  writtenBy: (name) => names.find((held) => keyOf(held) === keyOf(name)),
})

const nobody = knowing()

describe('severalNamesIn', () => {
  test('cuts a cell at its commas and semicolons, each name once', () => {
    expect(severalNamesIn(nobody, 'Nordic Timber, Moreau; Horizon')).toEqual([
      'Nordic Timber',
      'Moreau',
      'Horizon',
    ])
    expect(severalNamesIn(nobody, 'Moreau, , moreau;')).toEqual(['Moreau'])
    expect(severalNamesIn(nobody, ' Moreau ')).toEqual(['Moreau'])
    expect(severalNamesIn(nobody, ' , ')).toEqual([','])
  })

  test('keeps whole a name that holds a comma, alone or among others', () => {
    const held = knowing('Durand, Petit & Fils', 'Moreau')
    expect(severalNamesIn(held, 'Durand, Petit & Fils')).toEqual(['Durand, Petit & Fils'])
    expect(severalNamesIn(held, 'Moreau, Durand, Petit & Fils, Horizon')).toEqual([
      'Moreau',
      'Durand, Petit & Fils',
      'Horizon',
    ])
    const long = 'A, B, C, D, E, F'
    expect(severalNamesIn(knowing(long), long)).toEqual([long])
  })

  test('two names stay two when each is somebody, whatever their letters spell together', () => {
    const cell = 'Moreau, Durand'
    expect(severalNamesIn(knowing('Moreau Durand'), cell)).toEqual([cell])
    expect(severalNamesIn(knowing('Moreau Durand', 'Moreau', 'Durand'), cell)).toEqual([
      'Moreau',
      'Durand',
    ])
    expect(severalNamesIn(knowing('Moreau, Durand', 'Moreau', 'Durand'), cell)).toEqual([cell])
  })

  test('never cuts inside quotation marks, nor a number', () => {
    expect(severalNamesIn(nobody, '"Durand, Petit & Fils", Moreau')).toEqual([
      'Durand, Petit & Fils',
      'Moreau',
    ])
    expect(severalNamesIn(nobody, '"Le ""Coin"", Lille"')).toEqual(['Le "Coin", Lille'])
    expect(severalNamesIn(nobody, '"Le Coin" Bar, Moreau')).toEqual(['"Le Coin" Bar', 'Moreau'])
    expect(severalNamesIn(nobody, 'Branch 1,5, Branch 2')).toEqual(['Branch 1,5', 'Branch 2'])
  })

  test('reads a text of a thousand commas as one name', () => {
    const text = 'a, '.repeat(1001).trim()
    expect(severalNamesIn(nobody, text)).toEqual([text])
    expect(possibleNames(text)).toEqual([text])
  })
})

describe('possibleNames', () => {
  test('lists every text that may be one name', () => {
    expect(possibleNames('Durand, Petit; Moreau')).toEqual([
      'Durand, Petit; Moreau',
      'Durand, Petit',
      'Durand',
      'Petit; Moreau',
      'Petit',
      'Moreau',
    ])
  })
})

describe('cellWithout', () => {
  test('leaves out one name, and the others as they were', () => {
    expect(severalNamesIn(nobody, cellWithout('Art Nouveau, Art, Moreau', 'Art'))).toEqual([
      'Art Nouveau',
      'Moreau',
    ])
    expect(cellWithout(' A,, B ', 'A,, B').trim()).toBe('')
    const quoted = cellWithout('"Durand, Petit", Moreau', 'Durand, Petit')
    expect(severalNamesIn(nobody, quoted)).toEqual(['Moreau'])
    expect(cellWithout('Bo, Cy', 'Di')).toBe('Bo, Cy')
  })

  test('does not read what stood on each side of it as one name', () => {
    const left = cellWithout('Durand, Moreau, Petit', 'Moreau')
    expect(severalNamesIn(knowing('Durand, Petit'), left)).toEqual(['Durand', 'Petit'])
  })
})
