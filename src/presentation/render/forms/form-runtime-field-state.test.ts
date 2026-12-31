/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_FIELD_STATE_SCRIPT } from './form-runtime-field-state'

/** An element with attributes, a `closest` answer and a `disabled` flag. */
const element = (closest: unknown = null) => {
  const attributes = new Map<string, string>()
  return {
    attributes,
    disabled: false,
    hasAttribute: (name: string) => attributes.has(name),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    closest: () => closest,
  }
}

/** The conditions fragment's `toggleAttr`: the attribute set to `'true'`, or removed. */
const toggleAttr = (el: ReturnType<typeof element>, name: string, on: boolean) =>
  on ? el.setAttribute(name, 'true') : el.removeAttribute(name)

/** The fragment's two functions, run with a form holding `wrappers` by field name. */
const fieldState = (wrappers: Readonly<Record<string, unknown>>) => {
  const form = {
    querySelector: (selector: string) =>
      wrappers[/data-field-for="([^"]+)"/.exec(selector)?.[1] ?? ''] ?? null,
  }
  return new Function(
    'form',
    'toggleAttr',
    `${FORM_RUNTIME_FIELD_STATE_SCRIPT}; return { fieldWrapper, setVisible }`
  )(form, toggleAttr) as {
    readonly fieldWrapper: (name: string, controls: readonly unknown[]) => unknown
    readonly setVisible: (
      controls: readonly ReturnType<typeof element>[],
      visible: boolean,
      enabled: boolean,
      wrapper: unknown
    ) => boolean
  }
}

describe('a field with no named input still answers to its condition', () => {
  test('its wrapper is found by the field it names', () => {
    const chips = element()
    expect(fieldState({ invoice_copies: chips }).fieldWrapper('invoice_copies', [])).toBe(chips)
  })

  test("a field with controls is found through its controls' wrapper", () => {
    const wrapper = element()
    const control = element(wrapper)
    expect(fieldState({}).fieldWrapper('email', [control])).toBe(wrapper)
  })

  test('turned off, its wrapper is marked off; turned on, the mark goes', () => {
    const wrapper = element()
    const { setVisible } = fieldState({})
    setVisible([], true, false, wrapper)
    expect(wrapper.hasAttribute('data-field-off')).toBe(true)
    setVisible([], true, true, wrapper)
    expect(wrapper.hasAttribute('data-field-off')).toBe(false)
  })

  test('hidden by its condition, its wrapper is hidden, marked off and its controls disabled', () => {
    const wrapper = element()
    const control = element(wrapper)
    fieldState({}).setVisible([control], false, true, wrapper)
    expect(wrapper.hasAttribute('hidden')).toBe(true)
    expect(wrapper.hasAttribute('data-field-off')).toBe(true)
    expect(control.disabled).toBe(true)
  })
})
