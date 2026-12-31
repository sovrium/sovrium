/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The probe shapes every area module of `Config Compatibility`'s probe table
 * builds from: the types, the probe app, the two placers, and the one-line
 * constructors a removal reaches for. Data and pure functions only; the check
 * owns the spawning and the judging.
 */

export type Json = Readonly<Record<string, unknown>>

/**
 * A probe: the same config with and without one removed key. A `component`
 * probe holds one page component, placed by {@link probeApp}; an `app` probe
 * holds top-level keys merged over the probe app — for a removal that lives
 * outside a page (an automation action operator, say).
 */
export interface Probe {
  readonly place?: 'component' | 'app'
  readonly valid: Json
  readonly refused: Json
}

/** One probe-table entry: a guide row's left cell, verbatim, and its probes. */
export type ProbeEntry = readonly [string, readonly Probe[]]

export const TABLE: Json = { type: 'table', dataSource: { table: 'deals' } }
export const FORM: Json = {
  type: 'form',
  dataSource: { table: 'deals' },
  fields: [{ field: 'title' }],
}

// =============================================================================
// One-line constructors for a removal
// =============================================================================

/**
 * A component carrying one removed key: `componentKey(TABLE, { sortable: true })`.
 * The control is the same component without it.
 */
export const componentKey = (component: Json, removed: Json): Probe => ({
  valid: component,
  refused: { ...component, ...removed },
})

/**
 * A top-level key merged over the probe app:
 * `topLevelKey({ analytics: {} }, { analytics: { respectDoNotTrack: true } })`.
 * `valid` may be `{}` when the control is the bare probe app.
 */
export const topLevelKey = (valid: Json, refused: Json): Probe => ({
  place: 'app',
  valid,
  refused,
})

/** `value` written at `path` inside `base`, creating the objects on the way. Pure. */
export const setAt = (base: Json, path: readonly string[], value: unknown): Json => {
  const [head, ...rest] = path
  if (head === undefined) return base
  const child = base[head]
  const next =
    rest.length === 0
      ? value
      : setAt(typeof child === 'object' && child !== null ? (child as Json) : {}, rest, value)
  return { ...base, [head]: next }
}

/**
 * A key nested at a path, under the probe app (`place: 'app'`) or inside one
 * component (`place: 'component'`):
 * `nestedKey('app', { languages: { default: 'en' } }, ['languages', 'persistSelection'], true)`.
 */
export const nestedKey = (
  place: 'app' | 'component',
  base: Json,
  path: readonly string[],
  value: unknown
): Probe => ({ place, valid: base, refused: setAt(base, path, value) })

/**
 * A retired VALUE of a key that stays: the same config with an accepted value
 * and with the retired one: `retiredValue(SEARCH, ['dataSource', 'searchEngine'], 'fts', 'trigram')`.
 */
export const retiredValue = (
  base: Json,
  path: readonly string[],
  accepted: unknown,
  retired: unknown,
  place: 'app' | 'component' = 'component'
): Probe => ({ place, valid: setAt(base, path, accepted), refused: setAt(base, path, retired) })

// =============================================================================
// Placement
// =============================================================================

/** The minimal app a probe's component is placed in — with an empty page when there is none. */
export const probeApp = (component?: Json): Json => ({
  name: 'compat-probe',
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due', type: 'date' },
        { id: 3, name: 'stage', type: 'single-select', options: ['Open', 'Won'] },
      ],
    },
  ],
  pages: [{ name: 'home', path: '/', components: component === undefined ? [] : [component] }],
})

/** The config one side of a probe validates: its component placed, or its keys merged over the probe app. */
export const probeConfig = (probe: Probe, side: 'valid' | 'refused'): Json =>
  probe.place === 'app' ? { ...probeApp(), ...probe[side] } : probeApp(probe[side])
