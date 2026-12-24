/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useState, type CSSProperties } from 'react'

/**
 * The time picker's behaviour, apart from what it draws: the field it
 * enhances, the keys it takes from it, its popup attributes, and the panel's
 * place under the field.
 */

/** The field this island enhances: the time input of the `time-picker` around its host. */
const fieldOf = (host: HTMLElement | null) => {
  const root = host?.closest('[data-component="time-picker"]')
  return {
    input: root?.querySelector<HTMLInputElement>('input[type="time"]') ?? null,
    group: root?.querySelector<HTMLElement>('[data-slot="input-group"]') ?? null,
  }
}

/** Write a time into the field as typing would, so a form or a listener reads it. */
const writeTime = (input: HTMLInputElement, time: string): void => {
  // The native setter, as typing sets it, so a framework watching the field sees the change.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, time)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** Where the highlight starts: on the field's time when it is listed, else on the first. */
const startIndex = (times: readonly string[], input: HTMLInputElement | null): number =>
  Math.max(times.indexOf(input?.value ?? ''), 0)

/** The highlight after one key, kept inside the list. */
const movedTo = (key: string, current: number, last: number): number => {
  if (key === 'Home') return 0
  if (key === 'End') return last
  return Math.min(Math.max(current + (key === 'ArrowDown' ? 1 : -1), 0), last)
}

/** The keys the open list takes from the field. */
const LIST_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Home', 'End'])

/** Whether a key on the closed field opens the list: Enter, or Alt with the down arrow. */
const opensList = (event: KeyboardEvent): boolean =>
  event.key === 'Enter' || (event.altKey && event.key === 'ArrowDown')

export function useTimeList(times: readonly string[], host: HTMLSpanElement | null) {
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const { input, group } = fieldOf(host)

  const show = useCallback(() => {
    setHighlight(startIndex(times, input))
    setChosen(input === null || input.value === '' ? undefined : input.value)
    setOpen(true)
  }, [times, input])

  const pick = useCallback(
    (index: number) => {
      const time = times[index]
      if (input !== null && time !== undefined) writeTime(input, time)
      setOpen(false)
    },
    [times, input]
  )

  useEffect(() => {
    if (input === null) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (!open && !opensList(event)) return
      if (open && !LIST_KEYS.has(event.key)) return
      // Enter would submit a form around the field; the arrows would step its value.
      event.preventDefault()
      if (!open) return show()
      if (event.key === 'Escape') return setOpen(false)
      if (event.key === 'Enter') return pick(highlight)
      setHighlight((current) => movedTo(event.key, current, times.length - 1))
    }
    input.addEventListener('keydown', onKey)
    input.addEventListener('click', show)
    return () => {
      input.removeEventListener('keydown', onKey)
      input.removeEventListener('click', show)
    }
  }, [input, open, highlight, times.length, show, pick])

  return { open, setOpen, highlight, setHighlight, chosen, input, group, pick }
}

/** Keep the field's popup attributes in step with the list. */
export function useFieldAria(
  input: HTMLInputElement | null,
  listId: string,
  open: boolean,
  activeId: string | undefined
): void {
  useEffect(() => {
    if (input === null) return
    input.setAttribute('aria-haspopup', 'listbox')
    input.setAttribute('aria-controls', listId)
    input.setAttribute('aria-expanded', String(open))
    if (open && activeId !== undefined) input.setAttribute('aria-activedescendant', activeId)
    else input.removeAttribute('aria-activedescendant')
  }, [input, listId, open, activeId])
}

/**
 * Where the panel sits: under the field's group, as wide, and no taller than
 * the room below it. The width and the room are the variables the recipe reads,
 * as a positioned popover's would be, so a design part can still override them.
 */
export const panelStyle = (box: DOMRect): CSSProperties =>
  ({
    position: 'fixed',
    top: box.bottom + 6,
    left: box.left,
    '--anchor-width': `${box.width}px`,
    '--available-height': `${Math.max(window.innerHeight - box.bottom - 12, 120)}px`,
  }) as CSSProperties

/** The group's box while the list is open, kept current as the page scrolls or resizes. */
export function usePanelBox(group: HTMLElement | null, open: boolean) {
  const [box, setBox] = useState<DOMRect | undefined>(undefined)
  useEffect(() => {
    if (!open || group === null) return undefined
    const measure = (): void => setBox(group.getBoundingClientRect())
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [group, open])
  return box
}

/** Close the list on a press outside the field and the panel. */
export function useOutsidePress(
  open: boolean,
  inside: readonly (HTMLElement | null)[],
  close: () => void
): void {
  useEffect(() => {
    if (!open) return undefined
    const onPress = (event: PointerEvent): void => {
      const { target } = event
      if (target instanceof Node && inside.some((node) => node?.contains(target))) return
      close()
    }
    document.addEventListener('pointerdown', onPress)
    return () => document.removeEventListener('pointerdown', onPress)
  }, [open, inside, close])
}
