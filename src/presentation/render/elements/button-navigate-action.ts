/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The navigate action of a button: its type guard and the click it performs.
 * A sibling of `button-action-builders.ts`, which holds the attribute builders
 * of the actions the client runtime runs.
 */

import { mapStringsFillingAddresses } from '@/domain/kernel/url/action-url'
import { destinationOf, type RecordDestination } from '@/domain/kernel/url/record-destination'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import type { EndpointFill } from '@/domain/kernel/url/endpoint-value'

/** A navigation action: moves the reader to `path` (`$record.*` filled server-side). */
export type NavigateButtonAction = {
  readonly type: 'navigate'
  readonly path: string
  readonly openInNewTab?: boolean
  /**
   * Resolver-to-renderer marker: where `path`, as the config wrote it, leads
   * once a bound record's `$record.*` values are filled in — `null` when it
   * leads nowhere. Set by {@link fillNavigateActionPath}; absent when no record
   * was filled in.
   */
  readonly _destination?: RecordDestination | null
  /** Set beside a `null` {@link _destination} when a field the path reads is empty. */
  readonly _empty?: true
}

/** Returns true if the given action is a navigate action. */
export function isNavigateAction(action: unknown): action is NavigateButtonAction {
  const candidate = action as { type?: string; path?: unknown }
  return candidate?.type === 'navigate' && typeof candidate.path === 'string'
}

/**
 * A navigate action with `$record.*` filled into its `path` by `fill`, keeping
 * where the path the config wrote leads in `_destination` (the first one, when
 * a second record pass runs), or `undefined` for any value that is not a
 * navigate action. The page resolver's record pass fills a component's typed
 * fields long before the button is drawn; judged only then,
 * {@link buildNavigateClick} would read a record value as if the config had
 * written it.
 */
function fillNavigateActionPath(
  action: unknown,
  fill: EndpointFill
): NavigateButtonAction | undefined {
  if (!isNavigateAction(action)) return undefined
  // Returned whole, never walked: a blind walk would fill the marker.
  if (action._destination !== undefined || !action.path.includes('$record.')) return action
  const to = destinationOf(action.path, fill)
  return {
    ...action,
    path: to?.href ?? '',
    _destination: to ?? null,
    ...(to === undefined && readsEmptyValue(action.path, fill) && { _empty: true as const }),
  }
}

/** Does one of the values `template` reads fill with nothing? */
const readsEmptyValue = (template: string, fill: EndpointFill): boolean =>
  fill(template, (value) => (value === '' ? '' : 'x')) !== fill(template, () => 'x')

/**
 * What a navigate button says when the record it is drawn for leaves its path
 * with nowhere to lead, a field the path reads being empty: `aria-disabled`, so
 * a reader knows before pressing it. A path a value was REFUSED in says nothing.
 */
export const nowhereToLeadAttributes = (action: unknown): { readonly 'aria-disabled'?: 'true' } =>
  isNavigateAction(action) && action._empty === true ? { 'aria-disabled': 'true' } : {}

/**
 * One typed field of a component with `$record.*` filled into every string leaf
 * by `fill` — except a navigate `action`, whose path is filled under the
 * navigation rule and keeps where it leads beside it
 * ({@link fillNavigateActionPath}). An address a request is sent to (a fetch
 * action's `url`, a toast's `actionUrl`) and an `endpoint` take each value as
 * ONE value (`mapStringsFillingAddresses`).
 */
export function fillRecordIntoTypedField(
  key: string,
  value: unknown,
  fill: (value: string, encode?: (text: string) => string) => string
): unknown {
  return (
    (key === 'action' && fillNavigateActionPath(value, fill)) ||
    mapStringsFillingAddresses(value, fill)
  )
}

/**
 * The click a navigate button performs, in the shape the always-shipped click
 * enhancer reads (`data-click-navigate` / `data-click-open-url`), or `undefined`
 * when the destination is not one a page may send its reader to.
 *
 * `$record.*` is filled from the record the button is drawn for — here, or
 * already by the page resolver, which leaves where the configured path leads in
 * `_destination`. Either way the one navigation rule decides (`destinationOf`):
 * a value inside a path the config writes is one value of it, on the site the
 * config wrote; a record holding the whole address names a page of the app or
 * an address on another site; `mailto:` and `tel:` are the config's to write.
 *
 * A NEW tab is opened when the config asks for one, and always for an address
 * a record holds on another site: it leaves the app open behind it and is
 * opened with no handle on it (`noopener,noreferrer`). A new tab is opened
 * through `openUrl`, the only branch of the enhancer that honours
 * `openInNewTab`.
 */
export function buildNavigateClick(
  action: NavigateButtonAction,
  record: Readonly<Record<string, unknown>> | undefined
):
  | { readonly navigate?: string; readonly openUrl?: string; readonly openInNewTab?: boolean }
  | undefined {
  const to =
    action._destination === undefined
      ? destinationOf(action.path, (part, encode) =>
          record === undefined ? part : substituteRecordVars(part, record, encode)
        )
      : action._destination
  if (to === undefined || to === null) return undefined
  return to.apart === true || action.openInNewTab === true
    ? { openUrl: to.href, openInNewTab: true }
    : { navigate: to.href }
}
