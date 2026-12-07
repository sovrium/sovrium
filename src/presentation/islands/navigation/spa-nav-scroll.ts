/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where each page was scrolled when it was left, in memory, for back and
 * forward (`spa-nav-engine.ts`). Followed as the reader scrolls rather than
 * read when she leaves: by the time back or forward reaches the engine, the
 * browser may already have moved the scroll for the entry it restores. Nothing
 * is noted while a navigation is under way, which moves the scroll itself.
 */

/** The scroll memory of the pages shown in this tab. */
export interface ScrollMemory {
  /** A navigation starts: a link notes where the page it leaves was scrolled. */
  readonly leave: (push: boolean) => void
  /** The page arrived: at the top after a link (at its `#fragment` when it names one), where it was left on back and forward. */
  readonly arrive: (push: boolean) => void
  /** The navigation under way ended, whether it arrived or not. */
  readonly settle: () => void
}

/** The element a `#fragment` names, as the browser finds it: by id, decoded. */
function anchorOf(hash: string): HTMLElement | null {
  if (hash.length < 2) return null
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)))
  } catch {
    return document.getElementById(hash.slice(1))
  }
}

/**
 * The address arrived at, keeping the `#fragment` the move asked for: the
 * answer names the page it came from, and an answer never carries a fragment
 * (a browser keeps the one asked for across a redirect naming none, too).
 */
export function withFragmentOf(arrived: string, asked: string): string {
  const base = window.location.href
  const { hash } = new URL(asked, base)
  const address = new URL(arrived, base)
  if (hash === '' || address.hash !== '') return arrived
  address.hash = hash
  return address.href
}

/** Follow the scroll of the page `shown` names, as the reader moves it. */
export function followScroll(shown: () => string): ScrollMemory {
  const scrolls = new Map<string, number>()
  let moving = false
  window.addEventListener(
    'scroll',
    () => {
      if (!moving) scrolls.set(shown(), window.scrollY)
    },
    { passive: true }
  )
  return {
    leave: (push) => {
      if (push && !moving) scrolls.set(shown(), window.scrollY)
      moving = true
    },
    arrive: (push) => {
      const anchor = push ? anchorOf(window.location.hash) : null
      // The element the address names, at the top of the view, under its own scroll margin.
      if (anchor !== null) anchor.scrollIntoView({ block: 'start' })
      else window.scrollTo(0, push ? 0 : (scrolls.get(shown()) ?? 0))
      moving = false
    },
    settle: () => {
      moving = false
    },
  }
}
