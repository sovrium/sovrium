/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { PageMatch } from './browser-page-runtime'

/**
 * The elements a typing turn names, kept as they were found before anything
 * was typed (ADR-043): a step then acts on the element kept at a position,
 * never on one a search would find later.
 *
 * Like the rest of the page script it is sent as its own source, so it
 * references nothing outside its body; it adds its methods to the object the
 * finding half installed.
 */

/* eslint-disable sovrium/no-double-assertion -- runs in the page, sent as its own source: one self-contained script reading the global the finding half installed */
/** Add the pin methods to `window.__sovrium`. Self-contained: sent to the page as its own source. */
export function installPagePins(): void {
  const core = (window as unknown as Record<string, unknown>)['__sovrium'] as Record<
    string,
    unknown
  >
  if (core['pin'] !== undefined) return
  const target = core['target'] as () => Element
  const isVisible = core['isVisible'] as (el: Element) => boolean
  const documents = core['documents'] as () => {
    docs: { doc: Document; x: number; y: number }[]
  }
  const retarget = core['retarget'] as (
    el: Element,
    offset: { x: number; y: number }
  ) => { x: number; y: number; obscured: boolean }
  const pins: { els: (Element | undefined)[] } = { els: [] }
  const SINGLE_LINE = new Set(['', 'text', 'password', 'email', 'tel', 'number', 'search', 'url'])
  Object.assign(core, {
    clearPins: (): boolean => {
      pins.els = []
      return true
    },
    /** Keep the element last resolved at `index`; what the engine reads of it. */
    pin: (index: number) => {
      const el = target()
      pins.els[index] = el
      const first = pins.els.findIndex((kept) => kept !== undefined && kept === el)
      const type = (el.getAttribute('type') ?? '').toLowerCase()
      return {
        sameAs: first === -1 ? index : first,
        singleLine: el.tagName === 'INPUT' && SINGLE_LINE.has(type),
        topOrigin: el.ownerDocument.location.origin === location.origin,
      }
    },
    /** Make the element kept at `index` the target again, as a resolve would answer it. */
    usePin: (index: number, includeHidden: boolean): PageMatch => {
      const el = pins.els[index]
      if (el === undefined || !el.isConnected || (!includeHidden && !isVisible(el))) {
        return { count: 0, crossOrigin: 0 }
      }
      const frame = documents().docs.find(({ doc }) => doc === el.ownerDocument)
      if (frame === undefined) return { count: 0, crossOrigin: 0 }
      return {
        count: 1,
        crossOrigin: 0,
        point: retarget(el, { x: frame.x, y: frame.y }),
        tag: el.tagName,
        type: (el.getAttribute('type') ?? '').toLowerCase(),
      }
    },
  })
}
/* eslint-enable sovrium/no-double-assertion -- end of the page script */
