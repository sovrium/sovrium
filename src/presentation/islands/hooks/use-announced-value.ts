/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react'

/**
 * Tell a form that a control's value changed, as a native control does: a
 * bubbling `input`, then a bubbling `change`. A form's own runtime recomputes
 * its calculations, conditions, recalls and autosave on those two events, so a
 * control drawn by an island that never fires them is a control the form does
 * not see.
 */
export function announceValue(target: EventTarget | null | undefined): void {
  target?.dispatchEvent(new Event('input', { bubbles: true }))
  target?.dispatchEvent(new Event('change', { bubbles: true }))
}

/**
 * Where a control's change is announced: the input posting its value under
 * `name` (a hidden input, or the radio checked), else the control itself, which
 * holds no posting input while nothing is chosen. A control posting under no
 * name posts nothing, and is announced nowhere.
 */
export const valueInputOf = (root: Element | null, name: string | undefined): Element | null =>
  name === undefined
    ? null
    : (root?.querySelector(
        `input[name="${name}"]:not([type=radio]):not([type=checkbox]), input[name="${name}"]:checked`
      ) ??
      root ??
      null)

/**
 * What a control has last told its form: the value it last held, and whether
 * the browser itself has just fired `change` inside it (a native radio picked),
 * which already told the form.
 */
export interface ValueWatch {
  /**
   * Whether a value a render committed is to be announced: only when it
   * differs from the last one held, so a mount, a re-render on the same value,
   * or a value the form's runtime wrote back announces nothing and no
   * announcement can feed itself; and not when the browser has just announced
   * it.
   */
  readonly takes: (value: string) => boolean
  /** The browser fired `change` inside the control: it told the form, for this task. */
  readonly saw: () => void
  /** The control has just told the form itself: its own `change` is not the browser's. */
  readonly told: () => void
  /**
   * The form already knows `value`, told by the browser before the control
   * could listen (a choice made on the server's radios while the island was
   * loading): the render taking it over announces nothing.
   */
  readonly known: (value: string) => void
}

/** A watch over a control whose value starts as `start`. */
export function watchValue(start: string): ValueWatch {
  let last = start
  let seen = false
  let told: string | undefined
  return {
    takes: (value) => {
      if (value === last) return false
      last = value
      const already = seen || value === told
      seen = false
      told = undefined
      return !already
    },
    saw: () => {
      seen = true
      setTimeout(() => (seen = false))
    },
    told: () => (seen = false),
    known: (value) => (told = value),
  }
}

/**
 * Tell the enclosing form each time a control's value changes, whoever changed
 * it (a pick, a removal, a clear, a reset read back): a bubbling `input` then
 * `change`, once the render holding the new value has committed, so the form
 * reads the posting inputs as they now are.
 *
 * `value` is the control's value as a string, compared with the last one held:
 * the first render announces nothing, nor does a render on the same value. A
 * `change` the browser fired itself inside the control in the same task (a
 * native radio clicked) already told the form, and is not told twice. A `root`
 * holding nothing announces nothing: the control is outside any form.
 *
 * Returns the watch's `known`, for a control that takes over a value the
 * browser already announced: telling the form twice would make it act twice
 * (a one-question form would restart its wait before moving on).
 *
 * @param root - The control's own element, inside which its posting inputs are drawn.
 * @param value - The control's value, serialised.
 * @param name - The name its value posts under.
 */
export function useAnnouncedValue(
  root: { readonly current: Element | null },
  value: string,
  name: string | undefined
): ValueWatch['known'] {
  const [watch] = useState(() => watchValue(value))
  useEffect(() => {
    const saw = (event: Event): void => {
      if (event.target instanceof Node && root.current?.contains(event.target) === true) watch.saw()
    }
    document.addEventListener('change', saw, true)
    return () => document.removeEventListener('change', saw, true)
  }, [root, watch])
  useEffect(() => {
    if (!watch.takes(value)) return
    announceValue(valueInputOf(root.current, name))
    watch.told()
  }, [root, watch, value, name])
  return watch.known
}

// ── A form field's state, which every control an island draws reads live ──
// Kept beside the announcement so the islands that announce share one chunk.

/**
 * The mark a form field's wrapper carries while its condition holds it off
 * (`enabledWhen` false, or `visibleWhen` false). The server draws it for a
 * field served off, and the form's runtime sets and clears it as the answers
 * change: it is the one source of the field's state for every control drawn
 * inside, whatever draws it.
 */
export const FIELD_OFF_MARK = 'data-field-off'

/** The wrapper of the form field `element` sits in, named by the field it draws. */
export const fieldWrapperOf = (element: Element | null): Element | null =>
  element?.closest('[data-field-for]') ?? null

/** Whether `wrapper` is marked off by its field's condition. */
export const isFieldOff = (wrapper: Element): boolean => wrapper.hasAttribute(FIELD_OFF_MARK)

/**
 * Whether the form field `anchor` (an element, or a ref to one) sits in is
 * turned off by its condition,
 * followed live: a control drawn by an island reads it here rather than from
 * the props it was served with. Outside a form field (a page's own Select),
 * `served` stands, as before.
 */
export function useFieldTurnedOff(
  anchor: Element | null | { readonly current: Element | null },
  served: boolean
): boolean {
  const [off, setOff] = useState(served)
  useEffect(() => {
    const wrapper = fieldWrapperOf(anchor !== null && 'current' in anchor ? anchor.current : anchor)
    if (wrapper === null) return undefined
    const read = (): void => setOff(isFieldOff(wrapper))
    read()
    const watch = new MutationObserver(read)
    watch.observe(wrapper, { attributeFilter: [FIELD_OFF_MARK] })
    return () => watch.disconnect()
  }, [anchor])
  return off
}
