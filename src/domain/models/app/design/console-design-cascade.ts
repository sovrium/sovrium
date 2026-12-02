/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator's `design` cascading onto the embedded console.
 *
 * [internal ref] A4 and [internal ref] D4 ruled that only the `design` key of the operator's
 * own config cascades into the console; page structure, routes and the admin
 * backend are untouchable. The console declares no `design` of its own, so the
 * host's reaches it WHOLE, sizes included ([internal ref] D12.2): a compact or roomy
 * app draws a compact or roomy console, and an app declaring no `design` draws
 * the console at the engine's own default, like any other page.
 *
 * ─── WHERE THE "SOVRIUM DEFAULT WHERE NOT CONFIGURED" HALF COMES FROM ──────
 *
 * NOT from an object merge. `buildDefaultLayer` (`infrastructure/css/compiler.ts`)
 * emits `V1_TOKEN_LAYER` + `ROLE_TOKEN_BRIDGE` into EVERY app's stylesheet
 * before anything authored, and the bridge resolves each role through an
 * `author key → legacy → default` fallback chain. So the reference value for an
 * undeclared token already resolves per TOKEN in the cascade. Deep-merging the
 * reference into a colour family would be wrong rather than redundant:
 * `colors` is an open record, and the default's `var()` fallback chains are
 * values `DesignThemeSchema` cannot hold.
 *
 * ─── WHAT DOES NOT CASCADE ────────────────────────────────────────────────
 *
 * {@link NON_CASCADING_DESIGN_KEYS}: `zones` is a route map the console's own
 * routes do not answer to, and `logo`, `voice`, `principles` and `imagery` are
 * the operator's marks and words, which the console documents rather than
 * wears (the same reason `src/admin/app.ts` declares `badge: false`).
 *
 * ─── WHAT THE OPERATOR STILL CANNOT DO ────────────────────────────────────
 *
 * Degrade it. A component class list that zeroes the focus ring is legal to
 * write, so `componentFloorFor` replays each recipe's own accessibility block
 * AFTER the operator's classes, in the console exactly as in the operator's
 * app. The floor is not part of this cascade and cannot be reached by it. A
 * scale the operator chose for their own app is not degradation.
 */

import type { App } from '@/domain/models/app'
import type { Design } from '@/domain/models/app/design'

/**
 * The `design` keys an operator's config never hands the console. Every other
 * key, declared or added later, cascades whole: a list of exclusions rather
 * than inclusions, so a new design family reaches the console without a second
 * decision, and {@link designCascadeKey} keys on it from its first day.
 */
export const NON_CASCADING_DESIGN_KEYS = [
  'zones',
  'logo',
  'voice',
  'principles',
  'imagery',
] as const satisfies readonly (keyof Design)[]

const NON_CASCADING: ReadonlySet<string> = new Set(NON_CASCADING_DESIGN_KEYS)

/**
 * What of the operator's `design` reaches the console: every declared key but
 * {@link NON_CASCADING_DESIGN_KEYS}, each whole; undeclared keys absent.
 *
 * @param design - the operator's `design`.
 */
export const consoleDesignProjection = (design: Design | undefined): Partial<Design> => {
  if (design === undefined) return {}
  return Object.fromEntries(
    Object.entries(design).filter(([key, value]) => value !== undefined && !NON_CASCADING.has(key))
  ) as Partial<Design>
}

/**
 * The console preset carrying the operator's design.
 *
 * Returns the preset UNCHANGED when nothing of the operator's design reaches
 * the console. That identity is load-bearing: it keeps an undesigned
 * instance's console stylesheet, its compile-cache entry and its `immutable`
 * URL byte-identical.
 *
 * A key the preset itself declares (its zone map) is kept, since none of them
 * cascades; every cascading key is the operator's, in the one position there is.
 *
 * @param presetApp - the embedded console preset (mount-relative).
 * @param operatorApp - the operator's decoded config.
 */
export const withOperatorDesignCascade = (presetApp: App, operatorApp: App): App => {
  const projected = consoleDesignProjection(operatorApp.design)
  if (Object.keys(projected).length === 0) return presetApp
  return { ...presetApp, design: { ...presetApp.design, ...projected } } as App
}

/**
 * The compile identity of what the operator's design contributes to a console.
 *
 * Read off the RENDERING app, through the same projection, so it keys on what
 * the stylesheet was compiled from: every family that reaches the console,
 * sizes included, and those no emitter reads yet. Over-keying costs one cache
 * miss; under-keying serves one operator's `immutable`-cached console
 * stylesheet for another's document.
 *
 * Empty when nothing reaches the console, which preserves the byte-identity
 * above.
 */
export const designCascadeKey = (app?: App): string => {
  const projected = consoleDesignProjection(app?.design)
  if (Object.keys(projected).length === 0) return ''
  return `::design-cascade::${JSON.stringify(projected)}`
}

/**
 * The operator's app, projected down to what a SCOPED design layer may see.
 *
 * ─── BUILT FIELD BY FIELD, NEVER SPREAD ────────────────────────────────────
 *
 * `tables`, `env`, `auth`, `automations` and everything else stay behind, so
 * [internal ref] A2's confidentiality bound holds BY CONSTRUCTION rather than by a
 * redaction pass someone has to remember to extend. A spread with an omit list
 * is the same object one forgotten key later.
 *
 * ─── WHY EVERY MOUNTED SURFACE CARRIES IT, NOT JUST THE DESIGN SECTION ─────
 *
 * All of a mount's surfaces share ONE stylesheet identity — a per-surface hash
 * would be unresolvable from a route that sees only a hash — so the scope has to
 * be uniform across the family too. Attaching it only to the design-system pages
 * would split the mount into two stylesheet identities and leave the CSS route
 * guessing which one a hash meant. The cost is one inert token layer on pages
 * that draw no scope, inert because nothing outside a `[data-design-app-scope]`
 * subtree can match its selector.
 *
 * It moved here out of the console's own surface builders when that console
 * became config. Nothing about it was ever a page: it is a projection of one
 * app into another's stylesheet, which is what the rest of this module is
 * about.
 */
export const buildDesignSystemScopeApp = (operatorApp: App): App => {
  return {
    name: operatorApp.name,
    design: operatorApp.design,
    components: operatorApp.components,
    languages: operatorApp.languages,
    // A specimen is Sovrium's own documentation surface, not a generated app
    // page: no "Built with Sovrium" badge, and no auto-appended record palette
    // (which would mount a search island in a document that has no records).
    badge: false,
    palette: { enabled: false },
  } as App
}
