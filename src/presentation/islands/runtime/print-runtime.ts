/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page's `print` action: a split chunk the client core fetches on the
 * first press of a print button (`client-core-runtime.ts`), so a page that
 * never prints never loads it.
 *
 * A press wakes every island the page holds back until it is seen, waits on
 * each animation frame, ten seconds at most, until every island has mounted
 * and no part is still loading, applies the button's paper, then opens the
 * browser's print dialog once. A second press while the first waits is
 * ignored. A page still loading after ten seconds prints nothing and says so,
 * and the button can be pressed again. The browser's own print command is
 * left alone: it prints what is drawn at that moment.
 *
 * It reads and fetches nothing: what is printed is what the server already
 * drew for this reader, and the button carries only its `@page` rule and its
 * words, both built by the server (`button-page-action-builders.ts`).
 *
 * WAKING. The island mounter listens for `beforeprint` once a host is held
 * back (`island-mount-timing.ts`, `wakeAll`); this chunk fires that event
 * rather than importing the mounter, which lives in another build and whose
 * second copy here would hold no host. A later `beforeprint` listener
 * anywhere must therefore expect to be called by a press, before the print.
 *
 * NO RUNTIME IMPORT. Anything imported here that the core also imports would
 * be moved by the bundler into a chunk shared by both, which the core then
 * loads on every page. The toast is handed in by the core instead.
 */

/** How long a press waits for the page to be drawn before it gives up. */
const DEADLINE_MS = 10_000

/** A part of the page still drawing: an island not mounted yet, or a part still loading. */
const STILL_DRAWING = '[data-island]:not([data-island-ready]), [data-loading-status]'

/** What the server stamped on a print button. */
interface PrintConfig {
  /** The `@page` rule of the button's declared paper; absent when it declares none. */
  readonly pageRule?: string
  /** What the press says when the page is still loading after ten seconds. */
  readonly notReady?: string
}

/** Whether a press is waiting for the page to be drawn. */
let waiting = false

/** The paper rule adopted by the last press, until the print dialog closes. */
let adopted: CSSStyleSheet | undefined

/** The button's configuration; an unreadable one declares nothing. */
function readConfig(button: Element): PrintConfig {
  try {
    const parsed: unknown = JSON.parse(button.getAttribute('data-action-config') ?? '{}')
    return typeof parsed === 'object' && parsed !== null ? (parsed as PrintConfig) : {}
  } catch {
    return {}
  }
}

/** Resolve `true` once nothing on the page is still drawing, `false` at the deadline. */
function whenDrawn(deadline: number): Promise<boolean> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (document.querySelector(STILL_DRAWING) === null) resolve(true)
      else if (performance.now() >= deadline) resolve(false)
      else requestAnimationFrame(check)
    }
    check()
  })
}

/** Drop the paper rule a press adopted. */
function dropPageRule(): void {
  const sheet = adopted
  if (sheet === undefined) return
  adopted = undefined
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet)
}

/**
 * Adopt the button's `@page` rule until the print dialog closes: a stylesheet
 * built by the runtime, which the page's Content-Security-Policy admits with
 * no inline style. A browser that cannot adopt one prints on the dialog's own
 * paper.
 */
function adoptPageRule(rule: string | undefined): void {
  dropPageRule()
  if (rule === undefined || !('adoptedStyleSheets' in document)) return
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(rule)
  adopted = sheet
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  window.addEventListener('afterprint', dropPageRule, { once: true })
}

/**
 * Print the page from `button`, once it is drawn. `toast` is the core's,
 * shown when the page is still loading at the deadline.
 */
export async function printPage(
  button: Element,
  toast: (message: string) => unknown
): Promise<void> {
  if (waiting) return
  waiting = true
  try {
    window.dispatchEvent(new Event('beforeprint'))
    const drawn = await whenDrawn(performance.now() + DEADLINE_MS)
    const { pageRule, notReady } = readConfig(button)
    if (!drawn) {
      if (notReady !== undefined) toast(notReady)
      return
    }
    adoptPageRule(pageRule)
    window.print()
  } finally {
    waiting = false
  }
}
