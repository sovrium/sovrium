// The components a board draws, one drawing per catalogue component type, each stamped
// `data-kit="<type>"`.
//
// This file is the "only draw what exists" fence: gen.mjs --check refuses a board whose
// `data-kit` names a type absent from the engine's own catalogue (the `catalogue` array of the
// `sovrium design-system --format json` export). Something the platform cannot draw is not
// drawn here — it is a `proposed()` chip, which must be listed in the scene's `requests`.

import { readFileSync } from 'node:fs'
import { ic, esc } from './lib.mjs'

const FROZEN = JSON.parse(readFileSync(new URL('./frozen.json', import.meta.url), 'utf8'))

/** A "· proposed" chip: the build refuses one not listed in `scene.requests` (and the reverse). */
export const proposed = (label) => `<span class="prop" data-proposed="${esc(label)}">${esc(label)} · proposed</span>`

// `fill`: the badge a `list` paints — filled, no outline.
export const badge = (label, tone = '') => tone === 'fill'
  ? `<span class="badge bf" data-kit="badge">${esc(label)}</span>`
  : `<span class="badge ${tone ? 'st-' + tone : ''}" data-kit="badge">${tone ? '<span class="dot"></span>' : ''}${esc(label)}</span>`
export const button = (label, kind = 'p', icon) =>
  `<button type="button" class="btn btn-${kind}" data-kit="button">${icon ? ic(icon, 14) : ''}${esc(label)}</button>`

/** A call to action that LINKS (to a route, an anchor or an outside page) — a `link` kit painted as a button. */
export const linkButton = (label, kind = 'p', icon) =>
  `<a href="#" class="btn btn-${kind}" data-kit="link">${icon ? ic(icon, 14) : ''}${esc(label)}</a>`

/**
 * A component drawn exactly as the engine renders it: its markup serialised from the live template
 * with the computed styles inlined and the colours mapped back to the role tokens, so the light and
 * dark frames both paint it. `key` names an entry of frozen.json.
 */
export function liveFrozen(key, { ec = false } = {}) {
  const f = FROZEN[key]
  if (!f) throw new Error(`liveFrozen: no frozen.json entry "${key}"`)
  // `ec`: the engine paints some of its runs below AA (a code theme's comments, say) — marked for the QA.
  return ec ? f.html.replace(/^<(\w+)/, '<$1 data-ec') : f.html
}
