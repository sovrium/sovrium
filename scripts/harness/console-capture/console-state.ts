/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser half of CONSOLE parity: putting a live console page into the
 * state its board draws, and stamping the component kinds G3 pairs by.
 *
 * Imported by `capture-console.ts` (the pixels) and `structure-template.ts`
 * (G3), so both read the SAME state — a drawer opened for the shot and not for
 * the structure read would compare two different pages.
 *
 * The walk reuses the behaviour corpus's own step runner (`executeStep`), so a
 * pair's `state` means exactly what the same steps mean in a scenario file:
 * `goto` paths are console-relative (mounted under `/_admin`), targets resolve to
 * their first match, macros find chrome by structure.
 *
 * @see scripts/harness/console-capture/console-pairs.ts — the pure half
 */

import { executeStep, type StepEnv } from './behaviour/step-actions'
import {
  KIND_ATTRIBUTE,
  type ConsoleBackdrop,
  type ConsoleKinds,
  type PairState,
} from './console-pairs'
import type { Page } from '@playwright/test'

/** Where every ordinary app mounts the console. */
const CONSOLE_MOUNT = '/_admin'

const stepEnv = (page: Page, baseUrl: string): StepEnv => {
  const responses: { status: number; url: string }[] = []
  page.on('response', (r) => responses.push({ status: r.status(), url: r.url() }))
  return {
    page,
    baseUrl,
    mount: CONSOLE_MOUNT,
    surface: 'console',
    mail: undefined,
    startedAt: new Date(),
    ignoreForSettle: () => false,
    captured: new Map(),
    matched: {},
    responses: () => responses,
  }
}

/**
 * Set the signed-in account's console language BEFORE the page is opened, and
 * answer the restore to run after the shot. The language is a property of the
 * ACCOUNT, so a pair that left it at `fr` would turn every later pair French.
 * No language: nothing is sent and the restore does nothing.
 */
export const applyLanguage = async (
  page: Page,
  baseUrl: string,
  state: PairState | undefined
): Promise<() => Promise<void>> => {
  if (state?.language === undefined) return () => Promise.resolve()
  const env = stepEnv(page, baseUrl)
  await executeStep(env, { kind: 'setLanguage', language: state.language })
  return async () => {
    await executeStep(env, { kind: 'setLanguage', language: 'en' })
  }
}

/**
 * Walk a pair's `state` on the opened live page, then let what it opened
 * settle: every running animation (with a ceiling, so a spinner cannot hold the
 * capture), then two frames.
 */
export const enterState = async (
  page: Page,
  baseUrl: string,
  state: PairState | undefined
): Promise<void> => {
  if (state?.state === undefined) return
  const env = stepEnv(page, baseUrl)
  for (const step of state.state) await executeStep(env, step)
  await page.evaluate(() =>
    Promise.race([
      Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
      new Promise((done) => setTimeout(done, 3000)),
    ]).then(() => undefined)
  )
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  )
}

/**
 * Stamp `data-parity-kind="<kind>"` on every element each kind's selector for
 * this side matches — inside the `frame`-th `.f` on a board, in the whole
 * document live. An element two kinds match keeps the FIRST kind (the config's
 * order is the precedence).
 *
 * Behind a modal, nothing is stamped. While a `backdrop` is visible, an element
 * is stamped only inside an element some `overlay` kind matches (the overlay
 * itself included); an element inside an `inert` subtree is never stamped. Both
 * sides follow the same rule, so a board's real components behind its scrim
 * (the CSV import board) drop out with the live ones, and a board that paints the page behind a
 * sheet as a picture loses nothing. `aria-hidden` is NOT the signal: Base UI
 * marks everything outside the TOPMOST modal popup, so a menu opened inside a
 * sheet would hide the sheet itself. Answers how many matches were left out.
 */
export const stampKinds = async (
  page: Page,
  input: {
    readonly kinds: ConsoleKinds
    readonly backdrop: ConsoleBackdrop | undefined
    readonly side: 'board' | 'live'
    readonly frame: number | undefined
  }
): Promise<{ readonly modalOpen: boolean; readonly behind: number }> =>
  page.evaluate(
    ({ kinds, backdrop, side, frame, attribute }) => {
      const root =
        side === 'board' && frame !== undefined
          ? (document.querySelectorAll('.f')[frame] ?? document)
          : document
      const pick = (s: { readonly board: string; readonly live: string }): string =>
        side === 'board' ? s.board : s.live
      const visible = (el: Element): boolean => {
        const r = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return r.width * r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
      }
      const modalOpen =
        backdrop !== undefined && [...root.querySelectorAll(pick(backdrop))].some(visible)
      const overlays = modalOpen
        ? Object.values(kinds)
            .filter((kind) => kind.overlay === true)
            .flatMap((kind) => [...root.querySelectorAll(pick(kind))])
            .filter(visible)
        : []
      const isBehind = (el: Element): boolean =>
        el.closest('[inert]') !== null || (modalOpen && !overlays.some((o) => o.contains(el)))
      const behind = new Set<Element>()
      for (const [name, selectors] of Object.entries(kinds))
        for (const el of root.querySelectorAll(pick(selectors)))
          if (isBehind(el)) behind.add(el)
          else if (!el.hasAttribute(attribute)) el.setAttribute(attribute, name)
      return { modalOpen, behind: behind.size }
    },
    {
      kinds: input.kinds,
      backdrop: input.backdrop,
      side: input.side,
      frame: input.frame,
      attribute: KIND_ATTRIBUTE,
    }
  )
