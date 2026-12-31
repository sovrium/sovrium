/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Fetch-on-activation for a tab set whose panels are an ADDRESS
 * (`APP-PAGES-TABS-025`).
 *
 * The server stops serialising the unopened panels of a tab set whose
 * `defaultTab` binds to a declared `page.query` property — see
 * `render/resolve/tabs-lazy-resolver.ts` for why that condition, and only that
 * condition, makes the deferral affordable. What is left is the other half:
 * opening one has to produce it.
 *
 * ## Why the PAGE, and not a panel endpoint
 *
 * The same answer `refetch-server-rendered-region.ts` gives, for the same
 * reason: re-asking the current page with one query parameter changed re-runs
 * the server render — `$record.` substitution, per-row `visibility` gating,
 * permission filtering, translation — and hands back exactly the markup a first
 * load at that address would have produced. A panel endpoint would mean a
 * second renderer in the browser, free to drift from the server's, and a
 * permission gate that fired on one and not the other.
 *
 * The page is asked for its tab set alone: a tab set that is an address is a
 * region of its page (`render/page/region-render.ts`), so the request names it
 * (`X-Sovrium-Partial: regions`, `X-Sovrium-Regions: <its id>`) and the server
 * reads and draws that tab set at the new address, its open panel only, and
 * nothing else of the page. A host carrying no region id (a console mounted on
 * the app draws none) asks for the page whole.
 *
 * Two properties make it faithful rather than clever, and both are inherited:
 *
 *  - the address is a DECLARED query property, so `buildPageCacheKey` already
 *    varies on it (`pageQueryVariantKey`) and a cached answer is the answer for
 *    this panel rather than for another one;
 *  - the read carries the caller's own cookies, so the panel is the panel this
 *    visitor could have seen (S1).
 *
 * ## Failure is a NAVIGATION, not an error message
 *
 * When the fetch fails, or comes back without the panel, the reader is sent to
 * the address itself. The tab was always a real link — the SSR strip emits
 * `<a href="?tab=…">` for exactly this tab set — so the fallback is the
 * unenhanced path the page already had, and the reader ends up on the lens they
 * asked for rather than on a panel apologising.
 *
 * Two exceptions, both because a document load would be wrong. A busy answer
 * (`503`, or `429`, with `Retry-After`) keeps the page as it is, marks the
 * panel "Updating paused", and asks again once the wait it named has passed
 * (with a jitter), never sooner; refused twice, it offers Retry. And a load the
 * reader has left (she chose another tab, or the tab set is gone) is aborted
 * in the browser and never navigates: only the tab she is on may send her to
 * its address.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { MAX_READ_WAIT_S, retryAfterSeconds } from '@/presentation/islands/runtime/retry-after'
import { hydrateSessionBindings } from '@/presentation/islands/runtime/session-resolver'
import { panelAddress, panelStep, panelWaitMs, type PanelAnswer } from './tabs-panel-fetch'

/**
 * Re-render the page at a panel's address and return THAT panel's markup.
 *
 * `DOMParser` builds an inert document: a `<script>` it parses is never
 * executed, and nothing here adopts a node out of it into the live tree.
 *
 * SECURITY (standing rule S2): the bytes returned are this page's own server
 * render, produced moments ago for this request and this session — the same
 * markup a first load at this address would have put in the document, taking a
 * shorter route into it. Record values inside were escaped by the server's own
 * render exactly as on first load, so no second sanitiser is introduced. This
 * is the rule `island-client.tsx`'s `ssrHtml` capture and `swapRegion` both
 * already follow.
 *
 * The panel is matched by `data-tab-panel-id` alone. Two tab sets on one page
 * sharing both an address parameter and a panel id would be in lockstep by
 * construction — they read the same value — so the first match is the right one.
 */
async function fetchPanelMarkup(
  param: string,
  id: string,
  region: string | null | undefined,
  signal: AbortSignal
): Promise<PanelAnswer> {
  try {
    const response = await fetch(panelAddress(param, id), {
      credentials: 'include',
      signal,
      headers: {
        Accept: 'text/html',
        ...(region ? { 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Regions': region } : {}),
      },
    })
    const seconds = retryAfterSeconds(response.headers.get('retry-after'), MAX_READ_WAIT_S)
    if ((response.status === 503 || response.status === 429) && seconds > 0) {
      return { kind: 'busy', seconds }
    }
    if (response.status !== 200) return { kind: 'failed' }
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html')
    const panel = parsed.querySelector(`[data-tab-panel-id="${CSS.escape(id)}"]`)
    return panel ? { kind: 'panel', html: panel.innerHTML } : { kind: 'failed' }
  } catch {
    return signal.aborted ? { kind: 'given-up' } : { kind: 'failed' }
  }
}

/** The panel id the live URL names, when it names one this tab set knows. */
function addressedPanel(param: string, known: readonly string[]): string | undefined {
  const named = new URL(window.location.href).searchParams.get(param) ?? undefined
  return named !== undefined && known.includes(named) ? named : undefined
}

/** A panel the instance answered busy: marked "Updating paused", with Retry once refused twice. */
export interface PausedPanel {
  readonly id: string
  readonly onRetry?: (() => void) | undefined
}

export interface LazyTabPanels {
  /** The open panel. Only meaningful for an addressed tab set, which is controlled. */
  readonly active: string | undefined
  /** Markup fetched so far, by panel id. A panel is fetched at most once. */
  readonly fetched: Readonly<Record<string, string>>
  /** The open panel, when its load was answered busy. */
  readonly paused: PausedPanel | undefined
  /**
   * What `Tabs.Root` should call when a tab is activated: open the panel,
   * reflect it in the URL, fetch it the first time — and re-scan for nested
   * island markers, which Base UI mounts only when their panel is selected.
   */
  readonly onValueChange: (value: unknown) => void
}

/**
 * Track the open panel, keep it in the URL, and fetch it the first time.
 *
 * Returns inert values when `lazyParam` is absent, which is every tab set the
 * author did not make an address: `activate` does nothing, `fetched` stays
 * empty, and the island leaves `Tabs.Root` UNCONTROLLED. Switching there is
 * still instant and still offline-safe — not one byte of behaviour moves.
 *
 * `pushState` rather than a navigation, and `popstate` read back, so Back
 * returns to the lens the reader came from instead of leaving the page. A panel
 * the reader returns to is already in `fetched` and costs nothing.
 */
export function useLazyTabPanels(input: {
  readonly lazyParam: string | undefined
  readonly initial: string | undefined
  readonly panelIds: readonly string[]
  /** Panel ids whose markup the page already carries — never worth asking for. */
  readonly resolvedIds: readonly string[]
  readonly rootRef: RefObject<HTMLDivElement | null>
  readonly onPanelReady: () => void
}): LazyTabPanels {
  const { lazyParam, initial, panelIds, resolvedIds, rootRef, onPanelReady } = input
  const [active, setActive] = useState<string | undefined>(initial)
  const [fetched, setFetched] = useState<Readonly<Record<string, string>>>({})
  const [paused, setPaused] = useState<PausedPanel | undefined>(undefined)
  // The tab the reader is on now, read by a load when its answer lands.
  const current = useRef(initial)
  const choose = useCallback((id: string) => {
    current.current = id
    setActive(id)
  }, [])
  const load = usePanelLoader({ lazyParam, resolvedIds, setFetched, setPaused, rootRef, current })

  const onValueChange = useCallback(
    (value: unknown) => {
      onPanelReady()
      if (lazyParam === undefined) return
      const id = String(value)
      choose(id)
      if (addressedPanel(lazyParam, panelIds) !== id) {
        window.history.pushState(undefined, '', panelAddress(lazyParam, id))
      }
      load(id)
    },
    [lazyParam, panelIds, load, onPanelReady, choose]
  )

  useHistoryAddress({ lazyParam, initial, panelIds, choose, load })
  useInjectedPanels(fetched, rootRef, onPanelReady)

  return { active, fetched, paused, onValueChange }
}

/** A panel load under way, or waiting out a busy answer before it asks again. */
interface PanelLoad {
  readonly id: string
  readonly stop: AbortController
  readonly timer?: ReturnType<typeof setTimeout>
}

/** What the panel loads of one tab set read and write in the island. */
interface PanelLoadDeps {
  /** The tab set's own region id, on its host (the root's parent): it is asked for alone. */
  readonly region: () => string | null | undefined
  /** The tab the reader is on now. */
  readonly current: () => string | undefined
  readonly draw: (id: string, html: string) => void
  readonly setPaused: (paused: PausedPanel | undefined) => void
}

/** Stop a panel load: its request, and the wait before it asks again. */
const stopLoad = (load: PanelLoad | undefined): void => {
  load?.stop.abort()
  clearTimeout(load?.timer)
}

/** The tab's own address, as a document load: the link the tab always was. */
const goToPanel = (param: string, id: string): void => {
  const target = toSafeRedirectPath(panelAddress(param, id))
  if (target !== undefined) window.location.assign(target)
}

/**
 * The panel loads of one tab set: one at a time, each fetched at most once.
 *
 * `requested` holds the ids whose fetch has been STARTED, which is what makes
 * "fetched at most once" true while one is still in flight. A load that did
 * not draw its panel is forgotten, so choosing the tab again asks again, but
 * never before the wait a busy answer named (`notBefore`): until then it stays
 * paused. Choosing another tab aborts the load under way, and its wait
 * (`leave`). A busy answer pauses the panel and asks again after its wait;
 * refused twice, the reader's Retry asks (`pause`).
 */
function panelLoads(deps: PanelLoadDeps) {
  let under: PanelLoad | undefined
  let requested: readonly string[] = []
  let notBefore: Readonly<Record<string, number>> = {}
  const leave = (): void => {
    stopLoad(under)
    requested = requested.filter((one) => one !== under?.id)
    under = undefined
  }
  const pause = (param: string, load: PanelLoad, refusals: number, seconds: number): void => {
    const { id } = load
    const wait = panelWaitMs(seconds)
    notBefore = { ...notBefore, [id]: Date.now() + wait }
    const onRetry = (): void => {
      deps.setPaused({ id })
      ask(param, id, 0)
    }
    deps.setPaused(refusals > 0 ? { id, onRetry } : { id })
    if (refusals === 0) under = { ...load, timer: setTimeout(() => ask(param, id, 1), wait) }
  }
  const settle = (param: string, load: PanelLoad, refusals: number, answer: PanelAnswer) => {
    const step = panelStep(answer, !load.stop.signal.aborted && deps.current() === load.id)
    if (under?.stop === load.stop && step !== 'pause') under = undefined
    if (step === 'load') goToPanel(param, load.id)
    if (answer.kind === 'busy' && step === 'pause') pause(param, load, refusals, answer.seconds)
    if (answer.kind !== 'panel') return
    if (deps.current() === load.id) deps.setPaused(undefined)
    deps.draw(load.id, answer.html)
  }
  const ask = (param: string, id: string, refusals: number): void => {
    const load = { id, stop: new AbortController() }
    under = load
    void fetchPanelMarkup(param, id, deps.region(), load.stop.signal).then((answer) =>
      settle(param, load, refusals, answer)
    )
  }
  const open = (param: string | undefined, have: readonly string[], id: string, go = true) => {
    if (under !== undefined && under.id !== id) leave()
    if (deps.current() === id) deps.setPaused(undefined)
    if (!go || param === undefined || [...have, ...requested].includes(id)) return
    requested = [...requested, id]
    const wait = (notBefore[id] ?? 0) - Date.now()
    if (wait <= 0) return ask(param, id, 0)
    deps.setPaused({ id })
    under = { id, stop: new AbortController(), timer: setTimeout(() => ask(param, id, 1), wait) }
  }
  return { open, leave }
}

/**
 * Ask for a panel once, ever — and never for one the page already has.
 *
 * `resolvedIds` is the other half: the panel the URL addressed is already in
 * the document, so returning to it after opening another one must cost nothing.
 * Without this the cheapest gesture on the page — go and come back — would be
 * the one that spends a round trip. The tab set leaving the page leaves its
 * load. `load(id, false)` only leaves the load of another tab.
 */
function usePanelLoader(input: {
  readonly lazyParam: string | undefined
  readonly resolvedIds: readonly string[]
  readonly setFetched: (
    update: (previous: Readonly<Record<string, string>>) => Record<string, string>
  ) => void
  readonly setPaused: (paused: PausedPanel | undefined) => void
  readonly rootRef: RefObject<HTMLDivElement | null>
  readonly current: RefObject<string | undefined>
}): (id: string, ask?: boolean) => void {
  const { lazyParam, resolvedIds, setFetched, setPaused, rootRef, current } = input
  const [loads] = useState(() =>
    panelLoads({
      region: () => rootRef.current?.parentElement?.getAttribute('data-sovrium-region'),
      current: () => current.current,
      draw: (id, html) => setFetched((previous) => ({ ...previous, [id]: html })),
      setPaused,
    })
  )
  useEffect(() => loads.leave, [loads])
  return useCallback(
    (id: string, ask?: boolean) => loads.open(lazyParam, resolvedIds, id, ask),
    [loads, lazyParam, resolvedIds]
  )
}

/** Back and Forward: the address IS the open tab, so a history entry names one. */
function useHistoryAddress(input: {
  readonly lazyParam: string | undefined
  readonly initial: string | undefined
  readonly panelIds: readonly string[]
  readonly choose: (id: string) => void
  readonly load: (id: string, ask?: boolean) => void
}): void {
  const { lazyParam, initial, panelIds, choose, load } = input
  useEffect(() => {
    if (lazyParam === undefined) return undefined
    const onPop = (): void => {
      // A history entry that names no panel of THIS tab set — the reader went
      // back past the page, or a sibling pushed an unrelated address — returns
      // it to the one the server opened. That one is in the document already,
      // so it is not asked for: an unrelated Back must not spend a round trip
      // on a panel nobody is waiting for. A load under way for another is left.
      const named = addressedPanel(lazyParam, panelIds)
      if (named === undefined) {
        if (initial !== undefined) {
          choose(initial)
          load(initial, false)
        }
        return
      }
      choose(named)
      load(named)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [lazyParam, panelIds, initial, choose, load])
}

/**
 * Bring a just-injected panel to life.
 *
 * Its markup is bytes the first-load passes never saw: `$session.` markers
 * unresolved, nested `data-island` markers unmounted. Both are re-applied here,
 * as `swapRegion` does for a refetched region, and both are no-ops on a panel
 * carrying neither.
 */
function useInjectedPanels(
  fetched: Readonly<Record<string, string>>,
  rootRef: RefObject<HTMLDivElement | null>,
  onPanelReady: () => void
): void {
  useEffect(() => {
    if (Object.keys(fetched).length === 0) return
    const root = rootRef.current
    if (root) hydrateSessionBindings(root)
    onPanelReady()
  }, [fetched, rootRef, onPanelReady])
}
