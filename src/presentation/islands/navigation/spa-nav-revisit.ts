/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a revisit needs besides the swap: whether the reader has started
 * interacting with a page shown from memory, and whether the page read again
 * behind it is the same page.
 *
 * A page shown from memory is read again at once. The fresh answer replaces it
 * only while the reader has not touched it, so a check never moves content
 * under her hand: once she has, the fresh answer waits for her next visit.
 */

/** The region a revisit marks, and how its second read ended. */
export const REVISIT_ATTRIBUTE = 'data-revisit'

/** How a revisit's second read ended, as {@link REVISIT_ATTRIBUTE} says it. */
export type RevisitState = 'pending' | 'unchanged' | 'swapped' | 'kept'

/** The events that are the reader acting on the page, wherever in the document. */
const ACTING = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/**
 * Whether an event is the reader starting to interact: a press, a key, a wheel
 * or a touch anywhere, or the focus moving into `region`. A hover, the pointer
 * resting, and a scroll (the engine's, or the browser's own history
 * restoration) are not: none of them is listened for.
 */
export function isInteraction(
  type: string,
  target: EventTarget | null,
  region: Element | null
): boolean {
  if ((ACTING as readonly string[]).includes(type)) return true
  return type === 'focusin' && region !== null && target instanceof Node && region.contains(target)
}

/** A watch over the reader's interactions, from the moment it starts until it is stopped. */
export interface InteractionWatch {
  readonly touched: () => boolean
  readonly stop: () => void
}

/**
 * Start watching for the reader's first interaction with the region
 * `regionId`. Started once the page shown from memory is on screen and focused,
 * so the engine's own focus is not taken for hers.
 */
export function watchInteraction(regionId: string): InteractionWatch {
  const state = { touched: false }
  const onEvent = (event: Event): void => {
    if (isInteraction(event.type, event.target, document.getElementById(regionId))) {
      state.touched = true
    }
  }
  const types = [...ACTING, 'focusin'] as const
  types.forEach((type) =>
    document.addEventListener(type, onEvent, { capture: true, passive: true })
  )
  return {
    touched: () => state.touched,
    stop: () =>
      types.forEach((type) => document.removeEventListener(type, onEvent, { capture: true })),
  }
}

/**
 * The markup as the browser serialises it, so a partial the server wrote and
 * a region the browser read back compare equal when they hold the same page.
 * Parsed inert, in a `<template>`: nothing in it runs or loads.
 */
const serialised = (html: string): string => {
  const template = document.createElement('template')
  // SECURITY: a partial is server-rendered through the trusted page pipeline;
  // a `<template>` parses it inert and it is only read back as text.
  template.innerHTML = html
  return template.innerHTML
}

/** A tag of serialised markup, its attribute values read whole (a class may hold a `>`). */
const TAG = /<[a-z][^\s>]*(?:\s[^\s=>]+(?:="[^"]*")?)*\s*>/gi

/** One attribute of a tag, with its value. */
const ATTRIBUTE = /\s([^\s=>]+)(?:="[^"]*")?/g

/** The marker of a control the server drew disabled until the client runtime runs. */
const AWAITING = 'data-awaits-script'

/**
 * Serialised markup as it stands once the client runtime has run: a control
 * the server drew disabled until then (`runtime/awaiting-script-controls.ts`)
 * is written enabled and unmarked. The runtime changes nothing else of what
 * the server sent, so a page it ran on and the same page fresh from the server
 * compare equal.
 */
export const settled = (html: string): string =>
  html.replace(TAG, (tag) =>
    tag.includes(AWAITING)
      ? tag.replace(ATTRIBUTE, (attribute, name: string) =>
          name === AWAITING || name === 'disabled' ? '' : attribute
        )
      : tag
  )

/** Whether two partials hold the same page. */
export const samePage = (kept: string, fresh: string): boolean =>
  kept === fresh || settled(serialised(kept)) === settled(serialised(fresh))
