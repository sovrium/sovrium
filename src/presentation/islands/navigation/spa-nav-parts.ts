/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A destination that arrives in parts is shown as it arrives.
 *
 * A signed-in reader's page whose section is slow is answered in parts: its
 * region's opening and every section ready first, then each late section when
 * it is read, in the page's order, each part but the last ending with the line
 * saying the rest is loading (`presentation/api/pages/page-parts-answer.ts`).
 * The answer says so in its echo (`X-Sovrium-Partial: parts`).
 *
 * The navigation swaps the region in on the FIRST part, exactly as it swaps a
 * partial sent whole, and each later part is added at the end of the region
 * when it arrives: its answers join the page's data block, then its islands
 * start. Only the whole answer is kept as a page seen. A reader who moved on
 * meanwhile is shown nothing more; a read that breaks off leaves what arrived.
 */

import { runInjectedScripts } from '@/presentation/islands/runtime/injected-scripts'
import { CONTEXT } from './spa-nav-context'
import { adoptStaticDocument } from './spa-nav-document'
import type { FetchedPartial, PartialAnswer } from './spa-nav-partial'
import type { SwapContext } from './spa-nav-swap'

/** The echo of a partial sent in parts. */
const IN_PARTS = 'parts'

/** How every part but the last ends: the line saying the rest is loading. */
const LINE = '<p data-sovrium-loading-rest="">'

/** Where the last whole part `text` holds ends, or `-1` when it holds none yet. */
const partsEnd = (text: string): number => {
  const line = text.lastIndexOf(LINE)
  const close = line === -1 ? -1 : text.indexOf('</p>', line)
  return close === -1 ? -1 : close + '</p>'.length
}

/** What an answer's headers say of the document around its region. */
const statedBy = (response: Response): Omit<PartialAnswer, 'html' | 'rest'> => ({
  url: response.url,
  title: response.headers.get('X-Sovrium-Title') ?? undefined,
  density: response.headers.get('X-Sovrium-Density') ?? undefined,
  needsClient: response.headers.get('X-Sovrium-Needs-Client') === '1',
  reader: response.headers.get('X-Sovrium-Reader') ?? '',
  noStore: /no-store/i.test(response.headers.get('Cache-Control') ?? ''),
})

/**
 * Read an answer that is not a partial sent whole: a partial sent in parts,
 * taken as soon as its first part has arrived, with the rest still to read
 * (`rest`); else a static host's document (`spa-nav-document.ts`).
 */
export async function adoptAnswer(response: Response): Promise<PartialAnswer | undefined> {
  const stream = response.headers.get('X-Sovrium-Partial') === IN_PARTS ? response.body : null
  if (stream === null) return adoptStaticDocument(response)
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const read = { text: '', done: false }
  const more = async (): Promise<void> => {
    const { value, done } = await reader.read()
    read.text += decoder.decode(value, { stream: !done })
    read.done = done
  }
  while (!read.done && partsEnd(read.text) === -1) await more()
  const stated = statedBy(response)
  if (read.done) return { ...stated, html: read.text }
  const first = read.text.slice(0, partsEnd(read.text))
  return {
    ...stated,
    html: first,
    rest: async (onPart) => {
      let shown = first.length
      while (!read.done) {
        await more()
        const end = read.done ? read.text.length : partsEnd(read.text)
        if (end > shown) {
          shown = end
          onPart(read.text.slice(0, end))
        }
      }
      return read.text
    },
  }
}

/** The region `html` holds, parsed inert, or `undefined` when it holds none. */
function regionOf(html: string, regionId: string): HTMLElement | undefined {
  const template = document.createElement('template')
  // SECURITY: server-rendered through the same trusted page pipeline as the
  // document on screen — not user input. Nothing in it runs until it is placed.
  template.innerHTML = html
  template.content.querySelectorAll('noscript').forEach((fallback) => fallback.remove())
  return template.content.getElementById(regionId) ?? undefined
}

/** The answers of each data block among `nodes`, joined to the page's own block. */
function joinAnswers(region: HTMLElement, nodes: readonly Node[]): void {
  const answersOf = (block: Element | null): object => {
    try {
      return (JSON.parse(block?.textContent ?? '') as { answers?: object }).answers ?? {}
    } catch {
      return {}
    }
  }
  const page = region.querySelector('script#sovrium-page-data')
  const late = nodes.filter(
    (node): node is Element =>
      node instanceof Element && node.matches('script[data-sovrium-page-data]')
  )
  if (page === null || late.length === 0) return
  // A new element, so the islands' reader reads the block again (`seed-page-data.ts`).
  const merged = page.cloneNode(false) as Element
  merged.textContent = JSON.stringify({
    answers: Object.assign({}, ...[page, ...late].map(answersOf)) as object,
  })
  page.replaceWith(merged)
}

/** The region an app page's navigation swaps (`spa-nav-engine.ts`). */
const REGION_ID = 'main-content'

/** The nodes of `fresh` added at the end of `region`, their answers joined and their islands started. */
async function addParts(
  region: HTMLElement,
  fresh: readonly Node[],
  context: SwapContext
): Promise<void> {
  region.append(...fresh)
  joinAnswers(region, fresh)
  const islands = await context.islands(region)
  await islands?.preloadIslandsWithin(region)
  if (!region.isConnected) return
  // Each skips what is already running: only what the part brought starts.
  islands?.mountIslandsWithin(region)
  runInjectedScripts(region)
  context.fillSession(region)
}

/**
 * The page just swapped in from `answer`, shown at `key`: kept in `store` as a
 * page seen when it arrived whole; else each later part is added to its region
 * as it arrives, and the whole answer kept once the last one has.
 */
export async function followParts(
  answer: PartialAnswer,
  store: { readonly keep: (key: string, whole: PartialAnswer) => unknown },
  key: string,
  context: SwapContext = CONTEXT
): Promise<void> {
  const { rest, ...first } = answer
  if (rest === undefined) return void store.keep(key, answer)
  const region = document.getElementById(REGION_ID)
  const placed = { nodes: regionOf(answer.html, REGION_ID)?.childNodes.length ?? 0 }
  const add = (html: string): void => {
    const arrived = [...(regionOf(html, REGION_ID)?.childNodes ?? [])]
    const fresh = arrived.slice(placed.nodes)
    placed.nodes = arrived.length
    if (region?.isConnected && fresh.length > 0) void addParts(region, fresh, context)
  }
  const whole = await rest(add).catch(() => undefined)
  if (whole !== undefined) store.keep(key, { ...first, html: whole })
}

/** A fetched answer, whole: one still arriving in parts is waited for to its last part. */
export async function wholeAnswer(fetched: Promise<FetchedPartial>): Promise<FetchedPartial> {
  const answered = await fetched
  if (!answered.ok || answered.answer.rest === undefined) return answered
  const { rest, ...first } = answered.answer
  const html = await rest(() => undefined).catch(() => undefined)
  return html === undefined
    ? { ok: false, fallbackUrl: first.url }
    : { ok: true, answer: { ...first, html } }
}
