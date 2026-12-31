/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * G3 of a round trip: the `[data-component-type]` tree of every page, read off
 * a LIVE render — once on A, once on B — and joined by type and rank.
 *
 * `structure-report.ts` cannot do it: its template mode always reads a board
 * side, and a round trip has none — both sides are the engine's own render.
 * So each side is read here exactly as template G3 reads its live side (the
 * same `template-selectors.json`, `readComponents`, `toReading`: layout
 * wrappers descended, zero-box stamps skipped, the whole `body` as the crop the
 * captures shoot), saved, and joined afterwards with `diffSides` — B as the
 * `console` column, A as the reference.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser } from '@playwright/test'
import { openCaptureContext, signIn, type StorageState } from './browser-context'
import { recordResponses, invalidReasonOf, waitForLoadingCleared } from './capture-health'
import { FRAME_CSS, readComponents } from './frame-capture'
import { trackRequests, waitForSettled } from './page-settle'
import { HARNESS } from './parity-console-plan'
import { diffSides, type PageDiff, type SideStructure } from './structure-report'
import { toReading, type TemplateSideReading } from './structure-template'
import { NO_PAD, parseSelectorConfig, type SelectorConfig } from './template-mode'
import type { PlannedPage } from './round-trip-plan'

const SELECTORS = join(HARNESS, 'template-selectors.json')

/**
 * The island hosts that render NOTHING: behaviour-only markers, written
 * `hidden` by the renderer, that carry `data-island` and never a type stamp.
 *
 * `spa-nav` is the one there is (`render/page/page-spa-nav-mount.tsx`: a
 * `<span hidden data-island="spa-nav">` beside `<main>` on every page whose
 * sidebar sets `clientSideNavigation`). Read through the shared `unstamped`
 * selector it joins the tree as an unstamped node on BOTH sides, and
 * `isCleanRow` fails any row that carries one — so every admin page of crm
 * and blog read structural 1 with A and B identical and 0 bytes written.
 * Template G3 never saw it: its `--drawn-only` filter keeps only the types the
 * board draws, and the board draws no `spa-nav`. A round trip has no board.
 *
 * So the round trip treats these values exactly as DEC-211 point 4 treats the
 * markdown hooks: left out of the tree and COUNTED per value in
 * `unstampedHooks`, never silently dropped. The list is values, not a rule
 * such as "anything `hidden`": an island placeholder that failed to stamp
 * (`filter-bar`, `record-field-system`, …) still reads `unstamped` and still
 * fails G3. `round-trip-structure.test.ts` holds each value against the file
 * that writes it, `hidden` included.
 */
// Empty since app pages stopped drawing a hidden `spa-nav` host: their
// in-page navigation is a client runtime feature, marked on `<html>` instead.
export const BEHAVIOUR_ONLY_ISLANDS: readonly string[] = []

/**
 * The shared selector config with {@link BEHAVIOUR_ONLY_ISLANDS} added to the
 * `unstamped` hooks under `data-island`. Unchanged without an `unstamped` block.
 */
export const roundTripSelectors = (selectors: SelectorConfig): SelectorConfig => {
  const { unstamped } = selectors
  if (unstamped === undefined) return selectors
  const islands = [
    ...new Set([...(unstamped.hooks?.['data-island'] ?? []), ...BEHAVIOUR_ONLY_ISLANDS]),
  ]
  return {
    ...selectors,
    unstamped: { ...unstamped, hooks: { ...unstamped.hooks, 'data-island': islands } },
  }
}

const NAVIGATION_TIMEOUT_MS = 60_000

/** One side's reading of every page, by page name. */
export type SideReadings = Readonly<Record<string, TemplateSideReading>>

const readPage = async (
  browser: Browser,
  input: {
    readonly base: string
    readonly page: PlannedPage
    readonly viewport: readonly [number, number]
    readonly scheme: 'light' | 'dark'
    readonly clock: string
    readonly storageState: StorageState | undefined
  }
): Promise<TemplateSideReading> => {
  const selectors = roundTripSelectors(
    parseSelectorConfig(JSON.parse(readFileSync(SELECTORS, 'utf8')) as unknown)
  )
  const context = await openCaptureContext(browser, {
    viewport: { width: input.viewport[0], height: input.viewport[1] },
    dpr: 1,
    scheme: input.scheme,
    clock: input.clock,
    ...(input.storageState === undefined ? {} : { storageState: input.storageState }),
  })
  try {
    const page = await context.newPage()
    const responses = recordResponses(page)
    const tracker = trackRequests(page)
    try {
      const response = await page.goto(`${input.base}${input.page.path}`, {
        waitUntil: 'load',
        timeout: NAVIGATION_TIMEOUT_MS,
      })
      if (response !== null && response.status() !== input.page.status)
        throw new Error(
          `${input.page.path} answered ${String(response.status())}, A answered ${String(input.page.status)}`
        )
      await waitForSettled(tracker, input.page.name)
    } finally {
      tracker.dispose()
    }
    await page.addStyleTag({ content: FRAME_CSS })
    await page.evaluate(() => document.fonts.ready)
    const loading = await waitForLoadingCleared(page)
    const invalid = invalidReasonOf({ ...responses.health(), loading })
    if (invalid !== undefined) throw new Error(`INVALID — ${invalid}`)
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    )
    const reading = await readComponents(page, {
      section: selectors.section.live,
      nameAttr: selectors.name.live,
      rootFrame: undefined,
      crop: { selector: 'body', pad: NO_PAD },
      ...(selectors.unstamped === undefined ? {} : { unstamped: selectors.unstamped }),
    })
    return toReading(
      input.page.name,
      'console',
      {
        components: reading.components,
        rootHeight: reading.rootHeight,
        ...(selectors.unstamped?.hooks === undefined ? {} : { hooks: reading.hooks }),
      },
      undefined
    )
  } finally {
    await context.close()
  }
}

/** Read every page of one live side. A page that cannot be read is named in `failures`. */
export const readLiveSide = async (input: {
  readonly base: string
  readonly pages: readonly PlannedPage[]
  readonly viewport: readonly [number, number]
  readonly scheme: 'light' | 'dark'
  readonly clock: string
  /** Sign-in for `signIn: admin` pages: the bootstrap or seeded admin. */
  readonly admin: { readonly email: string; readonly password: string } | undefined
}): Promise<{ readonly readings: SideReadings; readonly failures: readonly string[] }> => {
  const browser = await chromium.launch()
  try {
    let storageState: StorageState | undefined
    if (input.admin !== undefined && input.pages.some((p) => p.signIn === 'admin')) {
      const context = await browser.newContext()
      try {
        await signIn(context, { ...input.admin, envFile: '', base: input.base })
        storageState = await context.storageState()
      } finally {
        await context.close()
      }
    }
    const readings: Record<string, TemplateSideReading> = {}
    const failures: string[] = []
    for (const page of input.pages) {
      try {
        readings[page.name] = await readPage(browser, {
          ...input,
          page,
          storageState: page.signIn === 'admin' ? storageState : undefined,
        })
      } catch (error) {
        failures.push(`${page.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return { readings, failures }
  } finally {
    await browser.close()
  }
}

/** Join A and B page by page; a page read on one side only is a full mismatch. */
export const diffReadings = (a: SideReadings, b: SideReadings): readonly PageDiff[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .sort()
    .map((slug) =>
      diffSides(
        b[slug] as SideStructure | undefined,
        a[slug] === undefined ? undefined : ({ ...a[slug], side: 'board' } as SideStructure),
        slug
      )
    )

/**
 * Each declared page's first answer, without following a redirect: what A's
 * pair map records, so B is held to the same status (`expectStatus`). A page
 * behind sign-in is asked as the admin.
 */
export const probeStatuses = async (input: {
  readonly base: string
  readonly pages: readonly { readonly path: string; readonly signIn: boolean }[]
  readonly admin: { readonly email: string; readonly password: string }
}): Promise<(path: string) => number | undefined> => {
  const browser = await chromium.launch()
  try {
    const anonymous = await browser.newContext()
    const signedIn = await browser.newContext()
    const statuses = new Map<string, number>()
    try {
      if (input.pages.some((p) => p.signIn))
        await signIn(signedIn, { ...input.admin, envFile: '', base: input.base })
      for (const page of input.pages) {
        if (page.path.includes(':') || page.path.includes('*')) continue
        const context = page.signIn ? signedIn : anonymous
        const response = await context.request.get(`${input.base}${page.path}`, {
          maxRedirects: 0,
          failOnStatusCode: false,
        })
        statuses.set(page.path, response.status())
      }
    } finally {
      await anonymous.close()
      await signedIn.close()
    }
    return (path) => statuses.get(path)
  } finally {
    await browser.close()
  }
}
