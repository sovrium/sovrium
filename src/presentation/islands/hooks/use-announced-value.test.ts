/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  announceValue,
  FIELD_OFF_MARK,
  fieldWrapperOf,
  isFieldOff,
  valueInputOf,
  watchValue,
} from './use-announced-value'

describe('announceValue', () => {
  test('fires a bubbling input, then a bubbling change', () => {
    const target = new EventTarget()
    const heard: string[] = []
    target.addEventListener('input', (event) => heard.push(`${event.type}:${event.bubbles}`))
    target.addEventListener('change', (event) => heard.push(`${event.type}:${event.bubbles}`))
    announceValue(target)
    expect(heard).toEqual(['input:true', 'change:true'])
  })

  test('does nothing without a target', () => {
    expect(() => announceValue(null)).not.toThrow()
    expect(() => announceValue(undefined)).not.toThrow()
  })
})

describe('valueInputOf', () => {
  test('a control posting under no name is announced nowhere', () => {
    expect(valueInputOf(null, undefined)).toBeNull()
  })
})

describe('watchValue', () => {
  test('a first render, or a render on the same value, is not announced', () => {
    const watch = watchValue('Oat milk')
    expect(watch.takes('Oat milk')).toBe(false)
    expect(watch.takes('Oat milk')).toBe(false)
  })

  test('a value that changed is announced once, and the next render on it is not', () => {
    const watch = watchValue('')
    expect(watch.takes('Oat milk')).toBe(true)
    expect(watch.takes('Oat milk')).toBe(false)
    expect(watch.takes('')).toBe(true)
  })

  test('a change the browser already fired is not told twice, and the next one is', () => {
    const watch = watchValue('a')
    watch.saw()
    expect(watch.takes('b')).toBe(false)
    expect(watch.takes('c')).toBe(true)
  })

  test('the control telling the form itself is not taken for the browser telling it', () => {
    const watch = watchValue('a')
    watch.saw()
    watch.told()
    expect(watch.takes('b')).toBe(true)
  })

  test('a value the form already knows is taken over without being announced', () => {
    const watch = watchValue('')
    watch.known('engineer')
    expect(watch.takes('')).toBe(false)
    expect(watch.takes('engineer')).toBe(false)
    expect(watch.takes('designer')).toBe(true)
  })

  test('a listener that writes a value back on every announcement does not loop', () => {
    // The form's runtime recomputes on each announcement and may hand the
    // control its value again: the same value is held, so nothing fires again.
    const watch = watchValue('4')
    const control = new EventTarget()
    const announced: string[] = []
    let held = '4'
    const commit = (value: string): void => {
      held = value
      if (watch.takes(value)) announceValue(control)
    }
    control.addEventListener('change', () => {
      announced.push(held)
      if (announced.length > 10) throw new Error('loop')
      commit(held)
    })
    commit('6')
    expect(announced).toEqual(['6'])
  })
})

/** A field wrapper whose attributes a test sets, found from a control inside it. */
const wrapperWith = (attributes: Readonly<Record<string, string>>) => {
  const wrapper = {
    hasAttribute: (name: string) => name in attributes,
  } as unknown as Element
  const control = {
    closest: (selector: string) => (selector === '[data-field-for]' ? wrapper : null),
  } as unknown as Element
  return { wrapper, control }
}

describe('a control reads its form field state from the wrapper', () => {
  test('the mark is the one the server and the runtime set', () => {
    expect(FIELD_OFF_MARK).toBe('data-field-off')
  })

  test('a control inside a field finds the wrapper naming the field', () => {
    const { wrapper, control } = wrapperWith({ 'data-field-for': 'invoice_copies' })
    expect(fieldWrapperOf(control)).toBe(wrapper)
  })

  test('outside a form field there is no wrapper, so the served state stands', () => {
    const lone = { closest: () => null } as unknown as Element
    expect(fieldWrapperOf(lone)).toBeNull()
    expect(fieldWrapperOf(null)).toBeNull()
  })

  test('a wrapper is off while it carries the mark, and on once it does not', () => {
    expect(isFieldOff(wrapperWith({ 'data-field-off': 'true' }).wrapper)).toBe(true)
    expect(isFieldOff(wrapperWith({}).wrapper)).toBe(false)
  })
})
