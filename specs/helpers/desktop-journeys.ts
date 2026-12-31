/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/**
 * Shared pieces of the desktop journey specs (`specs/desktop/journeys/`).
 *
 * A journey follows one person across several screens of the window, so a
 * break BETWEEN two screens fails a test (each screen alone is proved by the
 * feature specs beside it). These helpers add two things the feature specs
 * never needed:
 *
 * - {@link followNativeLayout} plays the one part of the native side that
 *   changes what the panel can draw: the size of its own view. Without it, the
 *   mocked window keeps the panel's view as wide as the window whatever width
 *   the panel reported, and a panel that shrinks itself for good looks fine.
 * - {@link expectNothingCut} and {@link expectLastReachableByWheel} measure the
 *   layout as a person meets it: a control clipped by a box that does not
 *   scroll, or a list whose end the wheel cannot reach.
 */

/** The window sizes the desktop app supports: its minimum, its default, a large screen. */
export const WINDOW_SIZES = [
  { name: 'minimum', width: 720, height: 520 },
  { name: 'default', width: 1100, height: 760 },
  { name: 'large', width: 1600, height: 1000 },
] as const

/** The width the panel last reported to the native side (`app_pane_layout`), if any. */
export async function lastReportedPanelWidth(
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>
): Promise<number | undefined> {
  const reports = (await calls()).filter((call) => call.cmd === 'app_pane_layout')
  return (reports.at(-1)?.payload as { readonly panelWidth?: number } | undefined)?.panelWidth
}

/** Two animation frames: what a ResizeObserver and a React commit need to settle. */
async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )
}

/** Wait until the panel has stopped reporting: the same number of reports two frames apart. */
async function settledReports(
  page: Page,
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string }>>
): Promise<void> {
  const count = async (): Promise<number> =>
    (await calls()).filter((call) => call.cmd === 'app_pane_layout').length
  let seen = await count()
  for (let round = 0; round < 10; round += 1) {
    await nextFrame(page)
    const now = await count()
    if (now === seen) return
    seen = now
  }
}

/**
 * Play the native side's layout of a window of `windowWidth`: once the panel
 * has reported a width, its own view is that wide and the app's native view
 * fills the rest (`layout` in `desktop/src-tauri/src/app_pane.rs`, which this
 * mirrors and must change with). Each new size can make the panel report again,
 * so the loop runs until the reported width settles, at most five rounds.
 * Answers the width the panel's view settled at.
 */
export async function followNativeLayout(
  page: Page,
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>,
  windowWidth: number,
  windowHeight: number
): Promise<number> {
  let viewWidth = page.viewportSize()?.width ?? windowWidth
  await settledReports(page, calls)
  for (let round = 0; round < 5; round += 1) {
    const reported = await lastReportedPanelWidth(calls)
    if (reported === undefined) return viewWidth
    const next = Math.max(1, Math.min(Math.round(reported), windowWidth))
    if (next === viewWidth) return viewWidth
    viewWidth = next
    await page.setViewportSize({ width: viewWidth, height: windowHeight })
  }
  return viewWidth
}

/**
 * The controls of `scope` a person cannot reach: clipped by a box that does not
 * scroll, or past the window's edge where the page does not scroll that way.
 * Each is named by its accessible label, its text or its handle.
 */
export async function controlsCut(
  scope: Locator
): Promise<{ readonly examined: number; readonly cut: readonly string[] }> {
  return scope.evaluate((root) => {
    const CONTROLS = 'button, input, select, textarea, a[href], [role="tab"], [role="menuitem"]'
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page: `evaluate` serialises this body alone
    const scrolls = (element: Element, axis: 'x' | 'y'): boolean => {
      const style = getComputedStyle(element)
      const overflow = axis === 'x' ? style.overflowX : style.overflowY
      const room =
        axis === 'x'
          ? element.scrollWidth > element.clientWidth
          : element.scrollHeight > element.clientHeight
      return (overflow === 'auto' || overflow === 'scroll') && room
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page: `evaluate` serialises this body alone
    const clips = (element: Element, axis: 'x' | 'y'): boolean => {
      const style = getComputedStyle(element)
      const overflow = axis === 'x' ? style.overflowX : style.overflowY
      return overflow !== 'visible'
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page: `evaluate` serialises this body alone
    const nameOf = (element: Element): string =>
      element.getAttribute('aria-label') ??
      element.getAttribute('data-testid') ??
      ((element.textContent ?? '').trim().slice(0, 40) || element.outerHTML.slice(0, 80))
    const cut: string[] = []
    let examined = 0
    for (const control of Array.from(root.querySelectorAll(CONTROLS))) {
      const box = control.getBoundingClientRect()
      if (box.width === 0 && box.height === 0) continue
      if (getComputedStyle(control).visibility === 'hidden') continue
      // A control no person reaches by itself (a framework's hidden input) is not counted.
      if (control.closest('[aria-hidden="true"]') !== null) continue
      examined += 1
      let clipped = false
      let scrolledX = false
      let scrolledY = false
      for (let parent = control.parentElement; parent; parent = parent.parentElement) {
        if (parent === document.documentElement || parent === document.body) break
        const frame = parent.getBoundingClientRect()
        const outX = box.left < frame.left - 1 || box.right > frame.right + 1
        const outY = box.top < frame.top - 1 || box.bottom > frame.bottom + 1
        if (
          (outX && clips(parent, 'x') && !scrolls(parent, 'x')) ||
          (outY && clips(parent, 'y') && !scrolls(parent, 'y'))
        ) {
          clipped = true
          break
        }
        if (scrolls(parent, 'x')) scrolledX = true
        if (scrolls(parent, 'y')) scrolledY = true
      }
      const page = document.scrollingElement ?? document.documentElement
      const pastRight = !scrolledX && (box.right > window.innerWidth + 1 || box.left < -1)
      const pastBottom =
        !scrolledY &&
        box.bottom > window.innerHeight + 1 &&
        !(page.scrollHeight > window.innerHeight && getComputedStyle(page).overflowY !== 'hidden')
      if (clipped || pastRight || pastBottom) cut.push(nameOf(control))
    }
    return { examined, cut }
  })
}

/** Nothing a person can press in `scope` is cut off. */
export async function expectNothingCut(scope: Locator, where: string): Promise<void> {
  const { examined, cut } = await controlsCut(scope)
  // The positive control: the measure saw the screen's controls at all.
  expect(examined, `controls examined ${where}`).toBeGreaterThan(0)
  expect(cut, `controls cut off ${where}`).toEqual([])
}

/**
 * The wheel, over `region`, brings `last` into sight: the person scrolls as they
 * would, and the last item ends up drawn where they can see it.
 */
export async function expectLastReachableByWheel(
  page: Page,
  region: Locator,
  last: Locator
): Promise<void> {
  await region.hover()
  for (let turn = 0; turn < 10; turn += 1) await page.mouse.wheel(0, 2000)
  // In the viewport as an IntersectionObserver sees it: clipped by every box around it.
  await expect(last).toBeInViewport({ ratio: 0.9 })
}

/** Where `locator` is drawn, rounded, for a position that must not move. */
export async function placeOf(
  locator: Locator
): Promise<{ readonly top: number; readonly bottom: number }> {
  const box = await locator.boundingBox()
  return { top: Math.round(box?.y ?? -1), bottom: Math.round((box?.y ?? -1) + (box?.height ?? 0)) }
}

/**
 * Change what the mocked native side answers to `cmd` from now on, as the real
 * one would once something changed on its side (a new app in the list, a
 * setting written). The harness reads its answers at each call
 * (`desktop/src/harness/ipc-mock.ts`), so the next call gets `value`.
 */
export async function answerFromNowOn(page: Page, cmd: string, value: unknown): Promise<void> {
  await page.evaluate(
    ({ name, answer }) => {
      const fixture = (
        window as unknown as {
          readonly __SOVRIUM_IPC__?: { responses?: Record<string, unknown> }
        }
      ).__SOVRIUM_IPC__
      if (fixture?.responses === undefined) throw new Error('The harness holds no answers.')
      fixture.responses[name] = answer
    },
    { name: cmd, answer: value }
  )
}

/**
 * Keep the mocked native side's answer to `cmd` back until the test gives it, as
 * a long run whose end the test chooses (an import that answers after its app is
 * ready). The harness hands its answer on as it is, so a promise is waited for.
 * Answers the function that gives it.
 */
export async function holdAnswer(
  page: Page,
  cmd: string
): Promise<(value: unknown) => Promise<void>> {
  await page.evaluate((name) => {
    const held = window as unknown as {
      readonly __SOVRIUM_IPC__?: { responses?: Record<string, unknown> }
      __heldAnswers?: Record<string, (value: unknown) => void>
    }
    const responses = held.__SOVRIUM_IPC__?.responses
    if (responses === undefined) throw new Error('The harness holds no answers.')
    responses[name] = new Promise((resolve) => {
      held.__heldAnswers = { ...held.__heldAnswers, [name]: resolve }
    })
  }, cmd)
  return (value) =>
    page.evaluate(
      ({ name, answer }) => {
        const held = window as unknown as {
          readonly __heldAnswers?: Record<string, (value: unknown) => void>
        }
        const give = held.__heldAnswers?.[name]
        if (give === undefined) throw new Error(`No answer is held for ${name}.`)
        give(answer)
      },
      { name: cmd, answer: value }
    )
}

/**
 * Make the mocked native side refuse `cmd` with `message` from now on, or take
 * it again when `message` is undefined. Read at each call, as the answers are.
 */
export async function refuseFromNowOn(
  page: Page,
  cmd: string,
  message: string | undefined
): Promise<void> {
  await page.evaluate(
    ({ name, reason }) => {
      const fixture = (
        window as unknown as {
          readonly __SOVRIUM_IPC__?: { failures?: Record<string, string> }
        }
      ).__SOVRIUM_IPC__
      if (fixture === undefined) throw new Error('The harness holds no answers.')
      const others = Object.entries(fixture.failures ?? {}).filter(([key]) => key !== name)
      fixture.failures = Object.fromEntries(
        reason === undefined ? others : [...others, [name, reason]]
      )
    },
    { name: cmd, reason: message }
  )
}

/**
 * The handles of the start screens and of the lines they end on: the contract
 * the specs and the screens share, like `SCREEN_TEST_IDS` for the other screens.
 * Both lists of apps (the ready-made ones and every app of the catalogue) draw
 * the same list, group and app handles, each on a screen of its own.
 */
export const START_TEST_IDS = {
  toolList: 'start-tool-list',
  tool: 'start-tool',
  toolExportFile: 'start-tool-export-file',
  toolConnect: 'start-tool-connect',
  toolToken: 'start-tool-token',
  toolSourceId: 'start-tool-source-id',
  toolStart: 'start-tool-start',
  progress: 'start-progress',
  cancel: 'start-cancel',
  report: 'start-report',
  reportCame: 'start-report-came',
  reportLeft: 'start-report-left',
  openApp: 'start-open-app',
  accountWhy: 'start-account-why',
  linkConfirm: 'start-link-confirm',
  linkYes: 'start-link-yes',
  linkNo: 'start-link-no',
  readyList: 'start-ready-list',
  readyGroup: 'start-ready-group',
  readyApp: 'start-ready-app',
  readyDoor: 'start-ready-door',
  catalogueDoor: 'start-catalogue-door',
  seeCatalogue: 'start-see-catalogue',
  next: 'start-next',
  nextBring: 'start-next-bring',
  nextRecords: 'start-next-records',
  nextClose: 'start-next-close',
} as const
