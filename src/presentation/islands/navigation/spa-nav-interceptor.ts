/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The click interceptor of an app's in-page navigation: the client runtime's
 * `navigation` feature, loaded on every app page that takes part (its root
 * element says so with `data-sovrium-navigation`).
 *
 * It is the whole of what such a page pays up front, so it stays small (its
 * ceiling is the Performance Budget's) and decides only whether a link, a
 * request or a write is one the engine may take over. The engine itself (`spa-nav-engine.ts`) is fetched on
 * the reader's first intent towards such a link — the pointer or the focus
 * resting on it, a finger touching it, or the click — and a link held for
 * {@link HOLD_MS} is fetched ahead of the click.
 *
 * A link loads the whole page instead when the click carries a modifier or is
 * not the main button, when it opens elsewhere (`target="_blank"`, `download`,
 * another origin), when it addresses the operator console, an API or an asset,
 * a fragment of the current page, or carries `data-no-spa`, and whenever the
 * page holds chrome its swap cannot carry (`holdsChromeOutsideRegion`). The
 * destination itself can still decline, and then loads in full.
 */

import { reloadOnceForStaleChunk } from '@/presentation/islands/runtime/stale-chunk-reload'
import {
  holdsChromeOutsideRegion,
  isAppPath,
  isCurrentDocument,
  isPlainLeftClick,
  resolveNavigableAnchor,
  servedRequest,
  type NavigationRequest,
} from './spa-nav-click'
import type * as EngineModule from './spa-nav-engine'

/** How long the pointer or the focus rests on a link before it is fetched ahead. */
const HOLD_MS = 65

type Engine = typeof EngineModule

/**
 * The region of the page this document opened on. Nothing replaces it until
 * the engine has loaded, so the element is still the one on screen at a click
 * before then. Its markup as the server sent it is NOT read here: this module
 * arrives behind an `import()`, before or after the islands have drawn, so the
 * loader reads it as it starts (`../client.ts`) and the engine takes it from
 * there (`spa-nav-opening.ts`).
 */
const openingRegion = document.getElementById('main-content')

/**
 * The paths of the requests to the auth API and the organisations this document
 * has sent through `fetch` since the engine last read them (`spa-nav-account.ts`
 * empties it, and says which of them count). Recorded here, as
 * each request LEAVES: the browser's own record of a request arrives only once
 * its whole answer has, and the cookie an answer changes is already set by its
 * headers. Bounded: past 64 addresses (`SENT_CAP` of `spa-nav-account.ts`, not
 * imported: that module stays out of what every page loads) nothing more is
 * recorded, and the engine reads a full set as a change of reader.
 */
export const authRequests = new Set<string>()

// Every caller looks `fetch` up when it sends (the auth client included), so
// one wrapper sees them all. It only adds a record, never throws, and returns
// what the browser's own `fetch` returns, called exactly as it was called.
//
// Each auth request is also announced to the other tabs of the browser, on the
// channel `spa-nav-account.ts` listens to (`ACCOUNT_CHANNEL`): a sign-out in
// one tab must reach a tab that kept pages for the reader who left, and a tab
// whose engine has not loaded can only announce it from here.
const send = window.fetch
window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
  try {
    // The path alone: a query may carry a one-time token, never announced.
    const url = String((input as Request).url ?? input).split('?')[0] as string
    if (/api\/(auth|org)/.test(url)) {
      if (authRequests.size < 64) authRequests.add(url)
      new BroadcastChannel('sovrium-auth').postMessage(url)
    }
  } catch {
    // An input that cannot be read as an address is the browser's to refuse.
  }
  return send.call(this, input, init)
} as typeof fetch

let engine: Engine | undefined
let held: ReturnType<typeof setTimeout> | undefined

/** Where the engine comes from: its own chunk. A unit test hands the listeners another source. */
type EngineSource = () => Promise<Engine>
const importEngine: EngineSource = () => import('./spa-nav-engine')

/**
 * The engine, from `source`, started the first time it arrives. Asked for at
 * each intent and each request, and nothing of a failure is kept: the browser
 * hands a module it already holds straight back, and one that could not be
 * fetched is asked for again the next time.
 */
const loadEngine = (source: EngineSource): Promise<Engine> =>
  source().then((loaded) => {
    if (!engine) loaded.start(authRequests)
    return (engine = loaded)
  })

/** A destination of a link this navigation serves: a page of the app, the link not opted out. */
const isAppPage = (url: URL, anchor: HTMLAnchorElement): boolean =>
  isAppPath(url) && !anchor.hasAttribute('data-no-spa')

/** The anchor an event landed on, when it is a link the engine may take over. */
const navigableAnchor = (target: EventTarget | null): HTMLAnchorElement | undefined =>
  holdsChromeOutsideRegion() ? undefined : resolveNavigableAnchor(target, isAppPage)

/** What the engine is asked: a move, this page drawn again, or what a write concerns of it. */
type Asked = Parameters<Engine['go']>[0]

/**
 * Hand `request` to the engine (`url`, the page to move to; none, this page
 * drawn again in place), with the moment it was asked for: the pending
 * feedback counts from the click, not from the engine's arrival. Before the
 * engine has arrived a move marks the region busy here, at once: nothing can
 * have been fetched ahead without it. If the engine cannot be loaded (a
 * release replaced under the page), `fallback` runs.
 */
const go = (request: Asked, source: EngineSource, fallback: (error: unknown) => void): void => {
  const asked = performance.now()
  if (!engine && request.url) openingRegion?.setAttribute('aria-busy', 'true')
  loadEngine(source).then((loaded) => loaded.go(request, asked), fallback)
}

/**
 * The reader is about to follow a link: fetch the engine, then the page once
 * `delay` has passed. A pointer arriving with a modifier held is heading for
 * another tab, which this page's fetch would not serve.
 */
const intend = (event: MouseEvent, delay: number): void => {
  // A focus or touch event carries none of these keys: read as absent, not held.
  const elsewhere = event.metaKey || event.ctrlKey || event.shiftKey
  const anchor = elsewhere ? undefined : navigableAnchor(event.target)
  if (anchor && !isCurrentDocument(anchor)) {
    void loadEngine(importEngine)
    clearTimeout(held)
    held = setTimeout(
      () => loadEngine(importEngine).then((loaded) => loaded.prefetch(anchor.href)),
      delay
    )
  }
}

const release = (): void => clearTimeout(held)

// Passive throughout: an intent never cancels anything, and a touch must not wait on it.
for (const [type, delay] of [
  ['pointerover', HOLD_MS],
  ['focusin', HOLD_MS],
  ['touchstart', 0],
] as const) {
  document.addEventListener(type, (event) => intend(event as MouseEvent, delay), { passive: true })
}
for (const type of ['pointerout', 'focusout']) document.addEventListener(type, release)

document.addEventListener('click', (event) => {
  // Any click ends the wait: the page clicked is fetched now, or not by this page.
  release()
  const anchor = isPlainLeftClick(event) && navigableAnchor(event.target)
  if (anchor) {
    event.preventDefault()
    // Without the engine, the link is opted out and clicked again: the browser follows it.
    if (!isCurrentDocument(anchor)) {
      go({ url: anchor.href }, importEngine, () => {
        anchor.setAttribute('data-no-spa', '')
        anchor.click()
      })
    }
  }
})

// Another island asking for a navigation (`runtime/follow-address.ts`, the
// command palette through `spa-nav-request.ts`): claimed here when it is a page
// of the app (`servedRequest`), so a page whose engine has not loaded yet still
// moves in place; anything else is left to the asker, which loads it itself.
// The same request naming no `url`, or naming this very page, asks for this
// page drawn again in place (`runtime/page-refresh.ts`): `reload: true`.
//
// Without the engine (a release replaced under the page), the document is
// loaded again, once per tab (`runtime/stale-chunk-reload.ts`).
window.addEventListener(
  'sovrium:admin-navigate',
  (event: Event, source = importEngine) => {
    const request = servedRequest((event as CustomEvent<NavigationRequest>).detail, isAppPath)
    if (request) {
      event.preventDefault()
      go(request, source, reloadOnceForStaleChunk)
    }
  },
  true
)

// A write, which names no address: the engine draws again what the server drew
// of the tables it changed (`spa-nav-regions.ts`). It is announced by a page
// action (`runtime/write-sent.ts`) or an island on `document`, which a
// capturing listener of `window` hears, on a page with no island to hear it as
// well; the page's write entry point hands its own over on `window`, under the
// same name (`runtime/apply-write-drawn.ts`).
//
// Heard only on a page holding something the server drew from a read (its own
// record, `data-reads` on its main region, or a part of the page,
// `data-sovrium-region`): any other page fetches nothing for a write. And a
// write never loads the document again: without the engine, what the server
// drew stays as it is until the next navigation, and nothing being typed is lost.
window.addEventListener(
  'sovrium:crud-success',
  (event: Event, source = importEngine) => {
    if (document.querySelector('[data-reads],[data-sovrium-region]')) {
      go((event as CustomEvent<Asked>).detail, source, () => {})
    }
  },
  true
)
