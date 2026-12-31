/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The landmark snapshot explore takes before and after an action, the diff
 * between the two, and the verdict it implies. Pure.
 *
 * A disclosure that opens in place — the kit column's "Expand …" buttons, an
 * accordion, a `details` — flips `aria-expanded`, `open` or `hidden` and adds
 * nodes without opening an overlay or sending a request; that is `inline`, not
 * `nothing`.
 *
 * The verdict is what turns "a button that does nothing" from an impression
 * into a fact: `nothing` means no navigation, no overlay, no toast, no request,
 * no inline change and no error — AND none of the signals the DOM cannot show
 * (`action-signals.ts`: pixels, a tab, a file chooser, the clipboard, a
 * download) — the control was pressed and the page did not move.
 */

import { pagePathOf, searchOf, withoutFragment, type SignalReason } from './action-signals'

export interface Landmarks {
  readonly url: string
  readonly dialogs: readonly string[]
  readonly menus: number
  readonly alerts: readonly string[]
  readonly toasts: readonly { readonly text: string; readonly variant: string }[]
  readonly rows: number
  readonly forms: number
  readonly invalidFields: readonly string[]
  readonly activeElement: string
  /** Elements with `aria-expanded="true"`. */
  readonly expanded: number
  /** `details[open]` elements. */
  readonly open: number
  /** Elements carrying `hidden`. */
  readonly hidden: number
  /** Every element under `body`: a disclosure that renders its group adds nodes. */
  readonly nodes: number
}

/**
 * The one-word outcome. `popup`, `download`, `file-chooser`, `clipboard` and
 * `focus` come from the action signals.
 */
export type Verdict =
  | 'nav'
  | 'popup'
  | 'download'
  | 'file-chooser'
  | 'dialog'
  | 'toast'
  | 'clipboard'
  | 'focus'
  | 'inline'
  | 'nothing'
  | 'error'
  | 'not-executed'

export interface LandmarkDiff {
  /** The page path changed: beyond its `?search` and `#fragment`. */
  readonly navigated: boolean
  /** Only the `#fragment` changed (a skip link, an in-page anchor). */
  readonly fragmentChanged: boolean
  /** Same path, another `?search` (a tab or filter written to the URL): in place. */
  readonly searchChanged: boolean
  readonly opened: readonly string[]
  readonly closed: readonly string[]
  readonly menusOpened: number
  readonly toast?: { readonly text: string; readonly variant: string }
  readonly alerts: readonly string[]
  readonly rowsDelta: number
  readonly formsDelta: number
  readonly invalidFields: readonly string[]
  readonly focusMoved: boolean
  /** Attribute flips: `aria-expanded`, `open`, `hidden` — a disclosure opening or closing. */
  readonly disclosureChanged: boolean
  readonly nodesDelta: number
}

const added = (before: readonly string[], after: readonly string[]): readonly string[] =>
  after.filter((x, i) => after.indexOf(x) === i && !before.includes(x))

export const diffLandmarks = (before: Landmarks, after: Landmarks): LandmarkDiff => {
  const newToast = after.toasts.find((t) => !before.toasts.some((b) => b.text === t.text))
  return {
    navigated: pagePathOf(before.url) !== pagePathOf(after.url),
    fragmentChanged:
      before.url !== after.url && withoutFragment(before.url) === withoutFragment(after.url),
    searchChanged:
      pagePathOf(before.url) === pagePathOf(after.url) &&
      searchOf(before.url) !== searchOf(after.url),
    opened: added(before.dialogs, after.dialogs),
    closed: added(after.dialogs, before.dialogs),
    menusOpened: Math.max(0, after.menus - before.menus),
    ...(newToast === undefined ? {} : { toast: newToast }),
    alerts: added(before.alerts, after.alerts),
    rowsDelta: after.rows - before.rows,
    formsDelta: after.forms - before.forms,
    invalidFields: added(before.invalidFields, after.invalidFields),
    focusMoved: before.activeElement !== after.activeElement,
    disclosureChanged:
      before.expanded !== after.expanded ||
      before.open !== after.open ||
      before.hidden !== after.hidden,
    nodesDelta: after.nodes - before.nodes,
  }
}

/**
 * The one-word outcome of an action, from its diff, its traffic, its errors
 * and the non-DOM signals that were not quiet (`signalReasonsOf`). Errors
 * first, then the strongest movement: leaving the page, opening a tab, a
 * download, a chooser, an overlay, a toast, the clipboard, a skip link's
 * focus, and anything else in place.
 */
export const verdictOf = (input: {
  readonly diff: LandmarkDiff
  readonly requests: number
  readonly serverErrors: number
  readonly pageErrors: number
  readonly reasons?: readonly SignalReason[]
}): Verdict => {
  const { diff } = input
  const reasons = new Set(input.reasons ?? [])
  if (input.pageErrors > 0 || input.serverErrors > 0) return 'error'
  if (diff.navigated || reasons.has('url') || reasons.has('document')) return 'nav'
  if (reasons.has('popup')) return 'popup'
  if (reasons.has('download')) return 'download'
  if (reasons.has('file-chooser')) return 'file-chooser'
  if (diff.opened.length > 0 || diff.menusOpened > 0) return 'dialog'
  if (diff.toast !== undefined) return 'toast'
  if (reasons.has('clipboard')) return 'clipboard'
  if (reasons.has('focus')) return 'focus'
  if (
    reasons.has('pixels') ||
    reasons.has('requests') ||
    reasons.has('url-search') ||
    diff.fragmentChanged ||
    diff.searchChanged ||
    diff.alerts.length > 0 ||
    diff.invalidFields.length > 0 ||
    diff.rowsDelta !== 0 ||
    diff.formsDelta !== 0 ||
    diff.closed.length > 0 ||
    diff.disclosureChanged ||
    diff.nodesDelta !== 0 ||
    input.requests > 0
  )
    return 'inline'
  return 'nothing'
}
