/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the harness OPENS a page: the context it creates, the scheme it forces,
 * the sign-in it posts, the shell unlock it injects, and how it measures what
 * came out.
 *
 * Shared so the behaviour capture (`behaviour-run.ts`) opens the console
 * exactly as the parity capture does. Every rule here encodes one of the traps
 * listed in `capture-console.ts`'s header — the unlock (trap 1), the forced
 * scheme (trap 2), the aborted dev stream (trap 6) — and a second copy would
 * drift.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 * @see scripts/harness/console-capture/structure-report.ts
 * @see scripts/harness/console-capture/behaviour-run.ts
 */

import { readFileSync } from 'node:fs'
import type { PageMetrics } from './capture-manifest'
import type { Browser, BrowserContext, Page } from '@playwright/test'

type Scheme = 'light' | 'dark'

/** What `context.storageState()` hands back: a signed-in jar, reusable per role. */
export type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>

/**
 * The style unlock, injected after load and before every shot.
 *
 * Unlocking the height is the whole point: the console shell is
 * `h-screen overflow-hidden`, so without this `fullPage` sees one viewport.
 *
 * ## The unlock is VERTICAL-ONLY, and the reason is flexbox, not scrolling
 *
 * `overflow: visible !important`, the shorthand on both axes, makes a page
 * carrying a horizontally scrollable track come out wider than the live
 * document.
 *
 * The tempting explanation is "the horizontal axis was freed, so the track
 * stopped being clipped and widened the document". That is the symptom. The
 * mechanism is the flexbox **automatic minimum size**: `#admin-surface-content`
 * is a flex item (`flex-1` beside the 256px sidebar), and a flex item whose
 * overflow is `visible` has `min-width: auto`, which resolves to its content's
 * MIN-CONTENT width. Freeing the axis therefore makes the column itself grow to
 * fit the widest unbreakable thing inside it, and everything else in that
 * column is laid out at the wrong width.
 *
 * Measured on a miniature of this shell (1440 viewport, 256px sidebar, an
 * 8-column strip, and six 380px cards that wrap at the real width):
 *
 * | unlock                                | scrollWidth | column | card rows |
 * | ------------------------------------- | ----------- | ------ | --------- |
 * | none (what the live page does)        |        1440 |   1184 |         2 |
 * | `overflow: visible` (the regression)  |    **2608** |   2352 |     **1** |
 * | `overflow-y: visible` alone           |        1440 |   2352 |     **1** |
 * | `overflow-y` + `overflow-x: hidden`   |        1440 |   1184 |         2 |
 *
 * Read the third row before changing this. `overflow-y: visible` ALONE gets
 * `scrollWidth` back to 1440 and is still wrong: `.h-screen` keeps its own
 * `overflow-x: hidden`, so it merely CLIPS a column that is still laid out at
 * 2352px, and the cards still fail to wrap. So `scrollWidth === 1440` is NOT
 * the test of this fix — the column's own width is, which is why
 * `capture-console.test.ts` pins the declarations rather than the symptom.
 *
 * `overflow-x: hidden` is what restores it, because a non-`visible` overflow
 * sets the automatic minimum size back to zero. (`min-width: 0` alongside
 * `overflow: visible` measures identically and would be equally correct; the
 * overflow spelling is used because it keeps one property answering one
 * question, and because `overflow-x: hidden` on `html` clamps `scrollWidth` as
 * a second line of defence if a future surface finds another way to overflow.)
 *
 * Note the vertical axis then COMPUTES to `auto` rather than `visible` — CSS
 * refuses `visible` on one axis beside a non-`visible` other. That is harmless
 * and is why `height: auto` / `max-height: none` are load-bearing here rather
 * than belt-and-braces: a scroll container with no height constraint grows to
 * its content and never clips.
 *
 * The scrollbar rules: the console's scrollbars are real and OS-dependent
 * while the canvas draws its own, so they are removed from BOTH sides rather
 * than compared.
 *
 * ## THE RAIL TAIL SPACER IS COLLAPSED, because it is a function of the VIEWPORT
 *
 * A rail tail spacer is an `aria-hidden` div (`data-design-rail-tail-spacer`) at
 * `height: 75vh`; the rule is inert on a page that carries none. It is not
 * content: it is the scroll room the LAST `on this page` rail entry needs to
 * reach the top of the viewport under the sticky bar, and without it the rail
 * stops working two thirds of the way down.
 *
 * But `75vh` means the captured page height is a function of the window, and
 * every gate downstream assumes it is a function of CONTENT. Measured on
 * `brand`, under this unlock:
 *
 * | viewport height | page   | spacer |
 * | --------------- | ------ | ------ |
 * | 900 px          | 2547px | 675px  |
 * | 1200 px         | 2772px | 900px  |
 *
 * The whole 225px difference is the spacer. So a G2 height delta, a capture
 * band, a part count and a `--floor-from` floor would every one of them shift
 * if the viewport height were ever changed — and the viewport height is a
 * constant in this file that nothing forces anyone to keep. The full 675px
 * also lands in the capture rather than being scrolled past, because the
 * unlock above frees the overflow.
 *
 * Collapsing it makes the captured height a function of content alone. The rule
 * is INERT on the board side — no canvas board carries the attribute — so the
 * one constant stays shared between the two modes, as every other rule here is.
 *
 * NOT a general "hide the chrome" rule, and it must not grow into one. The
 * heading strip, the deck and the section spacing are all content-driven and
 * belong in the capture; this one element is singled out because its height is
 * literally a viewport unit.
 *
 * ## THE SHELL ROOT IS `.h-svh`
 *
 * The shell root is `div.flex.h-svh.… .overflow-hidden` (`console-shell.ts`),
 * and unlocking `#admin-surface-content` alone changes nothing — its
 * `h-svh overflow-hidden` parent still clips it, so every "full page" shot would
 * be ONE viewport. The second rule frees the root, both axes: it is the root of
 * the shell, not a flex item, so the automatic-minimum-size trap above does not
 * apply to it (longhands, so the `overflow` shorthand stays banned by name).
 * `.h-screen` stays in the first rule for boards and older shells; it is inert
 * where it matches nothing. {@link unlockFailed} is the self-check: a shell that
 * changes again is reported as `clipped`, never captured as one silent viewport.
 */
export const UNLOCK_CSS = `
html, body, .h-screen, #admin-surface-content {
  height: auto !important;
  max-height: none !important;
  overflow-y: visible !important;
  overflow-x: hidden !important;
}
.h-svh {
  height: auto !important;
  max-height: none !important;
  overflow-y: visible !important;
  overflow-x: visible !important;
}
* { scrollbar-width: none !important; }
*::-webkit-scrollbar { display: none !important; }
[data-design-rail-tail-spacer] { height: 0 !important; min-height: 0 !important; }
`

/** What the unlock self-check reads after the unlock and its reflow. */
export interface UnlockProbe {
  /** `document.scrollingElement.scrollHeight`. */
  readonly documentHeight: number
  readonly viewportHeight: number
  /** `#admin-surface-content.scrollHeight`, when the console scroller exists. */
  readonly scrollerHeight?: number
}

/**
 * Whether the unlock FAILED: the document is still exactly one viewport while
 * the console's own scroller holds more. A capture then would be one viewport of
 * a longer page, so the shot is recorded `clipped` instead of trusted. Pure.
 */
export const unlockFailed = (probe: UnlockProbe): boolean =>
  probe.scrollerHeight !== undefined &&
  Math.abs(probe.documentHeight - probe.viewportHeight) <= 1 &&
  probe.scrollerHeight > probe.viewportHeight + 1

/** Read the {@link UnlockProbe} off a page. */
export const probeUnlock = (page: Page): Promise<UnlockProbe> =>
  page.evaluate(() => {
    const scroller = document.querySelector('#admin-surface-content')
    return {
      documentHeight: (document.scrollingElement ?? document.documentElement).scrollHeight,
      viewportHeight: window.innerHeight,
      ...(scroller === null ? {} : { scrollerHeight: scroller.scrollHeight }),
    }
  })

/** Read `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD` out of a dotenv-shaped file. */
export const parseEnvCredentials = (
  text: string
): { readonly email: string; readonly password: string } => {
  const read = (key: string): string | undefined => {
    for (const line of text.split('\n')) {
      const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`).exec(line)
      if (m?.[1] !== undefined && m[1] !== '') return m[1].replace(/^['"]|['"]$/g, '')
    }
    return undefined
  }
  const email = read('AUTH_ADMIN_EMAIL')
  const password = read('AUTH_ADMIN_PASSWORD')
  if (email === undefined || password === undefined)
    throw new Error('AUTH_ADMIN_EMAIL / AUTH_ADMIN_PASSWORD not found in the env file')
  return { email, password }
}

/**
 * Resolve the admin credentials: explicit flags win over the env file.
 *
 * The flags are load-bearing, not a convenience. The capture-time operator
 * identity is set by booting the preview with `AUTH_ADMIN_NAME` /
 * `AUTH_ADMIN_EMAIL` (the admin bootstrap reads them), which means the seeded
 * admin's email is NOT the one in the committed `.env.example`. Signing in from
 * the file alone would then 401 against a preview that is otherwise perfectly
 * correct.
 */
export interface CredentialOptions {
  readonly email?: string | undefined
  readonly password?: string | undefined
  readonly envFile: string
}

export const resolveCredentials = (
  options: CredentialOptions
): { readonly email: string; readonly password: string } => {
  if (options.email !== undefined && options.password !== undefined)
    return { email: options.email, password: options.password }
  const fromFile = parseEnvCredentials(readFileSync(options.envFile, 'utf8'))
  return {
    email: options.email ?? fromFile.email,
    password: options.password ?? fromFile.password,
  }
}

/** Sign in through the context's own request API so the cookie lands in its jar. */
export const signIn = async (
  context: BrowserContext,
  options: CredentialOptions & { readonly base: string }
): Promise<void> => {
  const { email, password } = resolveCredentials(options)
  const { base } = options
  const response = await context.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email, password },
  })
  if (!response.ok())
    throw new Error(
      `sign-in failed for ${email}: ${String(response.status())} ${await response.text()} ` +
        '— is the preview booted with an auth block (src/admin/preview.ts), and was it ' +
        'seeded with THIS email? A preview booted with AUTH_ADMIN_EMAIL set has a different ' +
        'admin from the one in .env.example; pass --email/--password to match it.'
    )
}

/**
 * The init script that forces a scheme. Set BEFORE any page script: the
 * no-FOUC head script reads `localStorage.theme` and applies the `dark` class
 * before first paint, so setting it after load would leave the first render in
 * the wrong scheme.
 */
export const themeInitScript = (scheme: Scheme): string =>
  `try { window.localStorage.setItem('theme', '${scheme}') } catch {}`

export interface CaptureContextOptions {
  readonly viewport: { readonly width: number; readonly height: number }
  readonly dpr: number
  readonly scheme: Scheme
  readonly storageState?: StorageState
  /** The fixed "now" of the run, UTC ISO. */
  readonly clock?: string
  readonly isMobile?: boolean
  readonly hasTouch?: boolean
  readonly locale?: string
}

/** Open a capture context: viewport, scale, scheme, clock, and the dev stream aborted. */
export const openCaptureContext = async (
  browser: Browser,
  options: CaptureContextOptions
): Promise<BrowserContext> => {
  const context = await browser.newContext({
    viewport: { width: options.viewport.width, height: options.viewport.height },
    deviceScaleFactor: options.dpr,
    colorScheme: options.scheme,
    ...(options.isMobile === undefined ? {} : { isMobile: options.isMobile }),
    ...(options.hasTouch === undefined ? {} : { hasTouch: options.hasTouch }),
    ...(options.locale === undefined ? {} : { locale: options.locale }),
    ...(options.storageState === undefined ? {} : { storageState: options.storageState }),
  })
  // Fixed on the CONTEXT, so it is in force before the first navigation and on
  // every page the context opens. Both sides take the same instant: a board's
  // dates are drawn for one day, and a live "3 days ago" is only comparable to
  // it on that day. `setFixedTime` pins `Date.now` and leaves timers running,
  // so an app's own animations and polling still settle.
  if (options.clock !== undefined) await context.clock.setFixedTime(new Date(options.clock))
  await context.addInitScript(themeInitScript(options.scheme))
  // The dev live-reload stream is ABORTED as well as uncounted, and the two
  // halves answer different failures. Not counting it (isIgnoredForSettle) is
  // what lets a page settle at all. Aborting it is what stops a `--watch`
  // preview PUSHING `{"type":"reload"}` mid-run and re-navigating the page out
  // from under a screenshot that is minutes into a 98-route corpus.
  //
  // It cannot change what is rendered: nothing reads the stream except the
  // injected client, whose only two behaviours are `location.reload()` and
  // doing nothing, and it is wrapped in its own try/catch. A production binary
  // does not mount these routes at all, so a capture without the stream is
  // closer to what a real reader sees, not further from it.
  await context.route('**/__sovrium_dev/**', (route) => {
    void route.abort().catch(() => undefined)
  })
  return context
}

/**
 * Measure the page after the unlock: its width, and its CONTENT height.
 *
 * ## `documentElement.scrollHeight` FLOORS at the viewport, and that is a bug
 *
 * The initial containing block is viewport-sized, so a document SHORTER than
 * the window reports `scrollHeight === viewport height`. The extra is empty —
 * and it lands in the capture, because the capture is `fullPage`. A short
 * console page would then be scored against a board captured at its own content
 * height, and the G2 delta would be the WINDOW rather than the page. Exactly the
 * defect the rail-tail spacer had, reached by a different route.
 *
 * Measured on `popover`, under the unlock:
 *
 * | viewport | `scrollHeight` | content |
 * | -------- | -------------- | ------- |
 * | 900 px   | 1137           | 1137    |
 * | 1200 px  | **1200**       | 1137    |
 *
 * So the height is a function of the window whenever the page is shorter than
 * it. `body.scrollHeight` does NOT floor — `body` is a block whose height is its
 * content under `height: auto`, which the unlock guarantees — and neither does
 * the lowest bottom edge among the flowing elements. Both are taken and the
 * larger wins, because they answer the same question two ways and agreeing is
 * the evidence: probed across ALL 98 console routes and every board, they were
 * equal on every one.
 *
 * `position: fixed` and `sticky` elements are excluded from the bottom-edge
 * scan. They are out of flow, so they do not contribute to `scrollHeight`
 * either, and a full-height fixed sidebar would otherwise re-introduce exactly
 * the viewport floor this exists to remove.
 *
 * ONE rule for both sides. On a board the two measures coincide with the
 * document height anyway (a board is a plain tall document with no shell), so
 * the console gets the fix and the board is unchanged — which is what makes the
 * two comparable rather than merely both adjusted.
 */
export const measureDocument = async (page: Page): Promise<PageMetrics> => {
  const raw = await page.evaluate(() => {
    const scrolled = window.scrollY
    const flowing = [...document.querySelectorAll('body *')].filter((el) => {
      const { position } = getComputedStyle(el)
      return position !== 'fixed' && position !== 'sticky'
    })
    return {
      width: Math.max(
        document.documentElement.scrollWidth,
        document.documentElement.getBoundingClientRect().width
      ),
      documentHeight: Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight,
        document.documentElement.getBoundingClientRect().height
      ),
      contentHeight: Math.max(
        document.body.scrollHeight,
        0,
        ...flowing.map((el) => el.getBoundingClientRect().bottom + scrolled)
      ),
    }
  })
  const height = Math.min(raw.contentHeight, raw.documentHeight)
  return {
    width: raw.width,
    height,
    documentHeight: raw.documentHeight,
    viewportFloored: Math.round(raw.documentHeight) > Math.round(height),
  }
}
