/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_RATING_SCRIPT } from './form-runtime-rating'

/**
 * The smallest DOM the fragment touches — a form, one rating group, its radios
 * and glyphs — so the shipped string can be RUN rather than only compiled. The
 * browser's own part (checking the pressed radio, unchecking its siblings) is
 * played by `press`, in the order a browser plays it: `pointerdown` or
 * `keydown` first, then the checked state, then `click`.
 */
function mountScale(ranks: number) {
  type Listener = (event: FakeEvent) => void
  interface FakeEvent {
    readonly type: string
    readonly target: Radio
    readonly key?: string
  }
  interface Radio {
    readonly type: 'radio'
    readonly value: string
    checked: boolean
    closest: (selector: string) => unknown
    dispatchEvent: (event: Event) => void
  }
  const listeners: Record<string, Listener[]> = {}
  const fire = (event: FakeEvent) => (listeners[event.type] ?? []).forEach((fn) => fn(event))
  const glyphs = Array.from({ length: ranks }, () => ({
    className: '',
    attributes: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      this.attributes[name] = value
    },
  }))
  const groupAttributes: Record<string, string> = {
    'data-rating-filled-class': 'filled',
    'data-rating-hollow-class': 'hollow',
  }
  const radios: Radio[] = []
  const group = {
    getAttribute: (name: string) => groupAttributes[name] ?? null,
    querySelector: (selector: string) =>
      selector === 'input:checked' ? (radios.find((radio) => radio.checked) ?? null) : null,
    querySelectorAll: (selector: string) => (selector === '[data-rating-glyph]' ? glyphs : []),
  }
  radios.push(
    ...Array.from({ length: ranks }, (_unused, index) => {
      const radio: Radio = {
        type: 'radio',
        value: String(index + 1),
        checked: false,
        closest: (selector) => (selector === '[data-rating-scale]' ? group : null),
        dispatchEvent: (event) => fire({ type: event.type, target: radio }),
      }
      return radio
    })
  )
  const form = {
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = [...(listeners[type] ?? []), fn]
    },
    querySelectorAll: (selector: string) => (selector === '[data-rating-scale]' ? [group] : []),
  }
  const { paintRatings } = new Function(
    'form',
    `${FORM_RUNTIME_RATING_SCRIPT}; return { paintRatings: paintRatings }`
  )(form) as { readonly paintRatings: () => void }

  const press = (rank: number, via: 'pointer' | 'space' = 'pointer') => {
    const radio = radios[rank - 1]!
    fire(
      via === 'pointer'
        ? { type: 'pointerdown', target: radio }
        : { type: 'keydown', target: radio, key: ' ' }
    )
    radios.forEach((other) => (other.checked = other === radio))
    fire({ type: 'click', target: radio })
  }
  const chosen = () => radios.find((radio) => radio.checked)?.value ?? null
  const painted = () =>
    glyphs.map((glyph) => (glyph.attributes['data-filled'] === 'true' ? '★' : '☆')).join('')
  return { press, chosen, painted, paintRatings, radios }
}

describe('FORM_RUNTIME_RATING_SCRIPT', () => {
  // The fragment ships as a string inside the form runtime IIFE, so neither
  // tsc nor ESLint ever parses it; compiling it catches a syntax slip here
  // rather than as a dead rating in a browser.
  test('is syntactically valid JavaScript', () => {
    expect(() => new Function(FORM_RUNTIME_RATING_SCRIPT)).not.toThrow()
  })

  test('choosing a rank fills the glyphs up to it', () => {
    const scale = mountScale(5)
    scale.press(3)
    expect(scale.chosen()).toBe('3')
    expect(scale.painted()).toBe('★★★☆☆')
  })

  test('choosing the chosen rank again clears the rating', () => {
    const scale = mountScale(5)
    scale.press(3)
    scale.press(3)
    expect(scale.chosen()).toBeNull()
    expect(scale.painted()).toBe('☆☆☆☆☆')
  })

  test('Space on the chosen rank clears it too', () => {
    const scale = mountScale(5)
    scale.press(4)
    scale.press(4, 'space')
    expect(scale.chosen()).toBeNull()
  })

  test('choosing another rank moves the rating rather than clearing it', () => {
    const scale = mountScale(5)
    scale.press(2)
    scale.press(5)
    expect(scale.chosen()).toBe('5')
    expect(scale.painted()).toBe('★★★★★')
  })

  test('paintRatings follows radios changed outside the scale, as a reset does', () => {
    const scale = mountScale(3)
    scale.press(2)
    scale.radios.forEach((radio) => (radio.checked = false))
    scale.paintRatings()
    expect(scale.painted()).toBe('☆☆☆')
  })
})
