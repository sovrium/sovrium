/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  colourColumnsOf,
  colourQuestionsOf,
  colourRefusalsOf,
  normalisedColour,
  withNormalisedColours,
} from './form-colour-answer-service'

describe('normalisedColour', () => {
  test('stores a colour as #rrggbb in lower case', () => {
    expect(normalisedColour('#0F766E')).toBe('#0f766e')
    expect(normalisedColour('#0f766e')).toBe('#0f766e')
  })

  test.each(['teal', '#0f7', '#0f766', 'rgb(15, 118, 110)', '#0f766eZZ', ' #0f766e'])(
    'refuses %p',
    (value) => {
      expect(normalisedColour(value)).toBe(false)
    }
  )

  test('reads an empty answer as no answer, which an optional question accepts', () => {
    expect(normalisedColour('')).toBeUndefined()
    expect(normalisedColour(undefined)).toBeUndefined()
    expect(colourRefusalsOf(['accent'], { accent: '' })).toEqual([])
  })
})

describe('colourQuestionsOf', () => {
  test('names a standalone colour question and a field bound to a color column', () => {
    expect(
      colourQuestionsOf(
        [
          { kind: 'standalone', name: 'accent', inputType: 'color' },
          { kind: 'table-field', column: 'favourite_colour' },
          { kind: 'table-field', column: 'email' },
        ],
        [
          { name: 'favourite_colour', type: 'color' },
          { name: 'email', type: 'email' },
        ]
      )
    ).toEqual(['accent', 'favourite_colour'])
  })
})

describe('withNormalisedColours', () => {
  test('lower-cases each colour and leaves every other answer as it was', () => {
    expect(
      withNormalisedColours(['accent'], { accent: '#7E22CE', email: 'A@example.org' })
    ).toEqual({ accent: '#7e22ce', email: 'A@example.org' })
  })
})

describe('colourColumnsOf', () => {
  test('writes a standalone colour into a text or colour column named after it', () => {
    expect(
      colourColumnsOf(
        {
          fields: [
            { kind: 'standalone', name: 'accent', inputType: 'color' },
            { kind: 'standalone', name: 'shade', inputType: 'color' },
          ],
        },
        [
          { name: 'accent', type: 'single-line-text' },
          { name: 'shade', type: 'integer' },
        ]
      )
    ).toEqual(['accent'])
  })
})

describe('withNormalisedColours: an untouched colour', () => {
  test('stores nothing for an empty colour', () => {
    expect(withNormalisedColours(['accent'], { accent: '', email: 'a@example.org' })).toEqual({
      email: 'a@example.org',
    })
  })
})
