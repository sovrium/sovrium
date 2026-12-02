/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page's own banner and footer follow it through an in-app navigation.
 *
 * A page whose first components are headers draws them as its banner, before
 * its main region, and a closing run of footers after it
 * (`render/page/page-main.tsx`, `data-page-banner` and `data-page-footer`).
 * They belong to that page, not to the app: its content-only answer carries
 * them around its region (`presentation/api/pages/page-partial.ts`), and a
 * swap puts them in the place of the ones on screen, or takes away the ones on
 * screen when the destination draws none.
 *
 * They are placed BEFORE the region is swapped in: a region's own script may
 * look for the banner of the page it arrives on.
 */

import { runInjectedScripts } from '@/presentation/islands/runtime/injected-scripts'
import {
  swapFetched as swapRegion,
  type SpaSwapOutcome,
  type SwapContext,
  type SwapTarget,
} from './spa-nav-swap'
import type { FetchedPartial } from './spa-nav-partial'

const BANNER = 'data-page-banner'
const SHELLS = `[${BANNER}],[data-page-footer]`

/** The banner and the footer `html` carries beside its region, parsed inert, or `undefined` without a region. */
function shellsOf(html: string, regionId: string): readonly HTMLElement[] | undefined {
  const template = document.createElement('template')
  // SECURITY: server-rendered through the same trusted page pipeline as the
  // document on screen — not user input. Nothing in it runs until it is placed.
  template.innerHTML = html
  template.content.querySelectorAll('noscript').forEach((fallback) => fallback.remove())
  if (template.content.getElementById(regionId) === null) return undefined
  return [...template.content.children].filter(
    (element): element is HTMLElement => element instanceof HTMLElement && element.matches(SHELLS)
  )
}

/** The banner and footer on screen, outside the region. */
const liveShells = (region: HTMLElement): readonly HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(SHELLS)].filter((shell) => !region.contains(shell))

/** Put `incoming` around `region` in the place of the banner and footer on screen. */
async function placeShells(
  region: HTMLElement,
  incoming: readonly HTMLElement[],
  context: SwapContext
): Promise<void> {
  const outgoing = liveShells(region)
  if (outgoing.length === 0 && incoming.length === 0) return
  const holder = document.createDocumentFragment()
  holder.append(...incoming.map((shell) => shell.cloneNode(true)))
  const islands = await context.islands(holder)
  outgoing.forEach((shell) => {
    islands?.unmountIslandsWithin(shell)
    shell.remove()
  })
  incoming.forEach((shell) =>
    shell.hasAttribute(BANNER) ? region.before(shell) : region.after(shell)
  )
  await Promise.all(incoming.map((shell) => islands?.preloadIslandsWithin(shell)))
  incoming.forEach((shell) => {
    islands?.mountIslandsWithin(shell)
    runInjectedScripts(shell)
    context.fillSession(shell)
  })
}

/**
 * Swap a fetched answer in (`spa-nav-swap.ts`), the destination's own banner
 * and footer placed first. An answer that cannot be swapped changes nothing on
 * screen: the address then loads in full.
 */
export async function swapFetched(
  fetched: FetchedPartial,
  target: SwapTarget
): Promise<SpaSwapOutcome> {
  const region = document.getElementById(target.region.regionId)
  const incoming =
    fetched.ok && target.signal?.aborted !== true
      ? shellsOf(fetched.answer.html, target.region.regionId)
      : undefined
  if (region !== null && incoming !== undefined) await placeShells(region, incoming, target.context)
  return swapRegion(fetched, target)
}
