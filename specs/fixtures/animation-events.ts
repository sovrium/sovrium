/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Locator, Page } from '@playwright/test'

/**
 * Animation reads by EVENT, never by class string or computed style.
 *
 * A spec that asks "did the click play the pulse?" could read the utility class the
 * click script toggles (`animate-click-pulse`). That class is an implementation detail:
 * the class name, the element it lands on and how long it stays all change with the
 * markup. What the reader sees is an animation running, and the browser reports exactly
 * that through `animationstart`, whose `animationName` is the `@keyframes` identifier —
 * on the element or on one of its pseudo-elements (a ripple runs on `::after`), since
 * the event bubbles from both.
 *
 * The log lives in `sessionStorage`, so an animation that plays right before a
 * same-tab navigation (pulse, then go to /signup) is still readable from the
 * page it navigated to.
 */

const LOG_KEY = 'specs:animationstart'

/** Starts recording every animation that starts on `target` or inside it. */
export async function recordAnimationStarts(target: Locator): Promise<void> {
  await target.evaluate((el, key) => {
    sessionStorage.setItem(key, '[]')
    el.addEventListener('animationstart', (event) => {
      const log = JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]
      sessionStorage.setItem(key, JSON.stringify([...log, (event as AnimationEvent).animationName]))
    })
  }, LOG_KEY)
}

/** The `@keyframes` names recorded since `recordAnimationStarts`, in start order. */
export async function startedAnimations(page: Page): Promise<readonly string[]> {
  return page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[],
    LOG_KEY
  )
}
