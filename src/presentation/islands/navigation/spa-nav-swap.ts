/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Content-swap mechanics for the `spa-nav` island. Split from
 * `spa-nav-island.tsx` to keep the island under the eco `max-lines: 250` cap.
 *
 * `performSpaSwap` fetches a page's content-only partial (header
 * `X-Sovrium-Partial: content`), swaps it into the navigation's region,
 * re-hydrates the swapped-in islands, and moves focus + resets scroll. The
 * region is swapped one of two ways, by scope:
 *
 *   - `mount` (the operator console): the partial is the region's INNER HTML
 *     and replaces its children, so the region node itself survives the swap
 * ([internal ref] asserts it does);
 *   - `app` (an app's own pages): the partial is the region's OUTER element and
 *     replaces the region node.
 *
 * It reports the FINAL resolved URL — which differs from the requested URL
 * when the server 302-redirected the partial (a bare object-page path → its
 * first object, Pass 1 item 1.5a), so the caller pushes the redirected URL
 * into history. On anything that is not a partial it reports a fallback URL
 * so the caller can run a full navigation instead.
 */

import { runInjectedScripts } from '@/presentation/islands/runtime/injected-scripts'
import {
  adoptDensity,
  adoptTitle,
  fetchPartial,
  type FetchedPartial,
  type PartialAnswer,
  type PartialRefusal,
  type SpaNavScope,
} from './spa-nav-partial'

/**
 * The part of the island runtime a swap drives: unmount the outgoing surface's
 * islands, mount the incoming one's, and keep their shared query cache.
 */
export interface SwapIslands {
  readonly unmountIslandsWithin: (root: ParentNode) => void
  readonly staleInactivePageQueries: () => void
  readonly preloadIslandsWithin: (root: ParentNode) => Promise<void>
  /** `arrived`, when given, says which of the hosts found are mounted. */
  readonly mountIslandsWithin: (root: ParentNode, arrived?: (host: HTMLElement) => boolean) => void
}

/**
 * What a swap reaches outside this module, handed in by its caller.
 *
 * `islands` resolves the island runtime for a swap bringing in `incoming`, or
 * `undefined` when neither side holds an island. It is NEVER a static import of
 * `island-client`: that module bootstraps with a top-level `await` that awaits
 * this very chunk on the console, and an ES-module cycle through a pending
 * top-level await deadlocks without a word (the whole admin shell rendered with
 * no island mounted, 10 of 10 `shell-spa` specs). The console's island hands in
 * a dynamic import; the app's navigation, which lives outside the island bundle,
 * imports the entry the page names.
 *
 * `ensureClient` loads the page client runtime when the destination needs it.
 * `fillSession` fills the session-bound markers of `root` (`hydrateSessionBindings`).
 */
export interface SwapContext {
  readonly islands: (incoming: ParentNode) => Promise<SwapIslands | undefined>
  readonly ensureClient: () => void
  readonly fillSession: (root: HTMLElement) => void
}

/** The region a navigation swaps, and the scope it swaps it in. */
export interface SpaRegion {
  readonly regionId: string
  readonly scope: SpaNavScope
}

/** What a swap attempt ended in. */
export type SpaSwapOutcome =
  | { readonly swapped: true; readonly url: string }
  | { readonly swapped: false; readonly fallbackUrl: string; readonly refusal?: PartialRefusal }

/**
 * The incoming region element of an `app`-scope partial, parsed BEFORE the
 * outgoing surface is torn down — so a partial that does not hold the region
 * falls back to a full navigation with the current surface still intact.
 * It carries when it was asked for (`asked`), before any island reads its
 * data block: a write answered since keeps the block from seeding
 * (`seed-page-data.ts`).
 */
function parseIncomingRegion(
  { html, asked }: PartialAnswer,
  regionId: string
): HTMLElement | undefined {
  const template = document.createElement('template')
  // SECURITY: the partial is server-rendered through the same trusted page
  // pipeline as the full document — not user input. A `<template>` parses it
  // inert: nothing in it runs or loads until it is placed in the document.
  template.innerHTML = html
  // A `<template>` parses with scripting OFF, so a `<noscript>` in it comes out
  // as live markup — its fallback `<style>` would then apply in a browser that
  // runs scripts (it unfolds a sidebar drawer). A reader who reached a swap
  // runs JavaScript, so the fallback has no reader: drop it.
  template.content.querySelectorAll('noscript').forEach((fallback) => fallback.remove())
  const incoming = template.content.getElementById(regionId)
  if (!(incoming instanceof HTMLElement)) return undefined
  incoming.dataset.asked = `${asked}`
  return incoming
}

/**
 * Unmount the outgoing surface's islands, swap the markup in, and mount the
 * incoming surface's islands. Returns the element now holding the region.
 *
 * Tearing down FIRST is load-bearing: `innerHTML` alone orphans each island's
 * `createRoot` root, so its effects keep running — its `document`-level
 * cross-island listeners (`sovrium:open-drawer` etc.) and any body-portalled
 * dialog stay alive, and the re-rendered surface then carries a SECOND,
 * still-listening copy of every island (a row click opening two drawers).
 * Unmounting runs the cleanups.
 *
 * The preload before the mount mirrors the first-load bootstrap: a swapped-in
 * crud-form / split-pane / record-drawer owns its events on the first commit
 * rather than behind a Suspense boundary. Loaders are memoized per type, so a
 * surface revisited later resolves from memory and the await costs a microtask.
 */
async function replaceRegion(
  region: HTMLElement,
  { html, incoming }: { readonly html: string; readonly incoming: HTMLElement | undefined },
  context: SwapContext,
  reread: boolean
): Promise<HTMLElement> {
  const client = await context.islands(incoming ?? region)
  client?.unmountIslandsWithin(region)
  // The islands share one query cache per page. The outgoing surface's answers
  // are kept but marked stale, so a surface revisited remounts from them and
  // refreshes in the background (see `staleInactivePageQueries`). Not when the
  // incoming region is the same page read again behind the one shown from
  // memory: its islands have just read, and reading again would be the same
  // data asked for twice in one visit.
  if (reread) client?.staleInactivePageQueries()
  if (incoming === undefined) {
    // SECURITY: the partial is server-rendered through the same trusted page
    // pipeline as the full document — not user input.
    // eslint-disable-next-line no-param-reassign -- the SPA swap IS a DOM mutation
    region.innerHTML = html
  } else {
    region.replaceWith(incoming)
  }
  const current = incoming ?? region
  await client?.preloadIslandsWithin(current)
  client?.mountIslandsWithin(current)
  // A region parsed from markup carries its inline scripts inert — a `formRef`
  // form's submit runtime among them, without which the form falls back to a
  // native POST and never runs its `onSuccess`. Bring them to life once; each
  // runtime guards its own element, so a revisited surface binds nothing twice.
  runInjectedScripts(current)

  // Re-fill the session-bound markers the swap just brought in.
  //
  // The server renders a console surface SESSION-LESS by design, so every
  // `$session.*` marker arrives as a TEMPLATE and the browser resolves it. That
  // pass runs once at page load; a swapped-in region arrives long after it, so
  // without this call every marker in the new surface stays blank — the
  // console root's `Welcome[, $session.name]` greets nobody for an operator who
  // arrived by sidebar rather than by reload.
  //
  // Asking again is safe by construction: the markers keep the template and
  // never the resolved value, which is exactly the property
  // `hydrateSessionBindings` documents itself as having "so that a surface that
  // mounts late can simply ask again". Scoped to the region, so the shell's
  // own markers are not re-read on every navigation.
  context.fillSession(current)
  return current
}

/** Apply everything a partial carries for the document around the region. */
function adoptDocumentState(answer: PartialAnswer, context: SwapContext): void {
  adoptTitle(answer.title)
  adoptDensity(answer.density)
  if (answer.needsClient) context.ensureClient()
}

/**
 * Fetch a page's content-only partial and swap it into the navigation's
 * region. Reports the FINAL resolved URL on a successful swap (the redirected
 * URL when the server 302'd the partial — e.g. `/_admin/tables` →
 * `/_admin/tables/contacts`, Pass 1 item 1.5a), or the URL a full navigation
 * should load when the answer was not a swappable partial.
 *
 * @param url - the URL to navigate to
 * @param region - the region to swap, and the scope it swaps it in
 * @param context - the island runtime and client runtime loaders
 * @param signal - optional AbortSignal so a rapid follow-up nav can cancel this
 */
export async function performSpaSwap(
  url: string,
  region: SpaRegion,
  context: SwapContext,
  signal?: AbortSignal
): Promise<SpaSwapOutcome> {
  if (!document.getElementById(region.regionId)) return { swapped: false, fallbackUrl: url }
  const fetched = await fetchPartial(url, region.scope, signal)
  return swapFetched(fetched, { url, region, context, ...(signal && { signal }) })
}

/** Where a fetched answer goes: the URL asked for, the region, the loaders, the cancel signal. */
export interface SwapTarget {
  readonly url: string
  readonly region: SpaRegion
  readonly context: SwapContext
  readonly signal?: AbortSignal
  /** Whether the incoming islands read again what the outgoing ones held (the default). */
  readonly reread?: boolean
}

/** Swap an answer already fetched: a partial asked for at the click, or ahead of it. */
export async function swapFetched(
  fetched: FetchedPartial,
  { url, region, context, signal, reread = true }: SwapTarget
): Promise<SpaSwapOutcome> {
  const outgoing = document.getElementById(region.regionId)
  if (!outgoing) return { swapped: false, fallbackUrl: url }
  if (!fetched.ok) {
    const { fallbackUrl, refusal } = fetched
    return { swapped: false, fallbackUrl, ...(refusal && { refusal }) }
  }
  if (signal?.aborted) return { swapped: false, fallbackUrl: url }

  const { answer } = fetched
  const incoming = region.scope === 'app' ? parseIncomingRegion(answer, region.regionId) : undefined
  if (region.scope === 'app' && incoming === undefined) {
    return { swapped: false, fallbackUrl: answer.url }
  }

  const current = await replaceRegion(outgoing, { html: answer.html, incoming }, context, reread)
  adoptDocumentState(answer, context)

  // Move focus + reset scroll to the new region (SPA-003 / SPA-008).
  //
  // The sidebar is deliberately NOT re-highlighted here. `sovrium:navigated`
  // promises its subscribers that `window.location` ALREADY names the new path
  // when it fires, and at this point it does not — `pushState` runs in the
  // caller, after this returns. Announcing here would hand the sidebar the old
  // address and mark the row the reader just left. The caller announces.
  current.setAttribute('tabindex', '-1')
  current.focus({ preventScroll: true })
  current.scrollTop = 0
  return { swapped: true, url: answer.url }
}
