/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The explore record: what each console page's links, buttons and forms did
 * when they were used, per role — `behaviour/<page-slug>.json` in the run
 * folder and the `explore` block of the manifest. Pure.
 */

import {
  addRequestCounts,
  NO_REQUESTS,
  type ActionSignals,
  type RequestCounts,
  type SignalReason,
} from './action-signals'
import type { Coverage } from './declared-actions'
import type { Verdict } from './dom-diff'
import type { DenyReason } from './explore-safety'
import type { InvalidClass } from './value-picker'

export interface ObservedRequest {
  readonly method: string
  readonly path: string
  readonly status: number
}

export interface ItemOutcome {
  readonly key: string
  readonly role: string
  readonly name: string
  /** `parent > child` for an item inside a menu or dialog the parent opened. */
  readonly parent?: string
  readonly repeatCount?: number
  /** Explored on the first page that shows it, referenced from the rest. */
  readonly chrome?: boolean
  readonly verdict: Verdict
  readonly notExecuted?: DenyReason | 'failed-to-act'
  readonly detail?: string
  readonly nav?: { readonly from: string; readonly to: string; readonly status: number | null }
  readonly opened: readonly string[]
  readonly toast?: { readonly text: string; readonly variant: string }
  readonly focus?: string
  readonly requests: readonly ObservedRequest[]
  readonly errors: { readonly console: readonly string[]; readonly page: readonly string[] }
  /** Relative to the run folder; PNGs under the gitignored `captures/`. */
  readonly evidence?: { readonly before: string; readonly after: string }
  /**
   * What the action did that the landmark diff cannot see, and `why` — every
   * signal that was not quiet. Absent on items that were not executed.
   */
  readonly signals?: ItemSignals
  readonly durationMs: number
}

export interface ItemSignals extends ActionSignals {
  readonly why: readonly SignalReason[]
}

export interface FormRun {
  readonly form: string
  readonly run: 'valid' | InvalidClass
  readonly field?: string
  readonly verdict: Verdict
  readonly notExecuted?: DenyReason | 'failed-to-act'
  /** Why a run failed to act (`failed-to-act`): the first line of the error. */
  readonly detail?: string
  readonly refusedBy?: 'native' | 'client' | 'server'
  readonly fieldErrors: readonly string[]
  readonly alerts: readonly string[]
  readonly request?: ObservedRequest
  readonly toast?: { readonly text: string; readonly variant: string }
  /** For a form that can change the signed-in account: whether its name and language were put back. */
  readonly restored?: boolean
  /**
   * The same evidence as a clicked item (`ItemOutcome.signals`), around the
   * submission only. Absent on runs that were not executed.
   */
  readonly signals?: ItemSignals
}

export interface RoleBehaviour {
  readonly role: string
  /**
   * The host and dataset this role was explored on. Absent on version 1 records,
   * which hold one host × dataset per file — read those through {@link scopeOf}
   * (the page's own `host` / `dataset`).
   */
  readonly host?: string
  readonly dataset?: string
  readonly items: readonly ItemOutcome[]
  readonly forms: readonly FormRun[]
  readonly coverage: Coverage
}

export interface PageBehaviour {
  /**
   * `2`: every role entry carries its `host` and `dataset`, and one file holds
   * the page as explored on every host × dataset of the run. Absent (version 1):
   * one host × dataset per file, named below.
   */
  readonly schema?: 2
  readonly page: string
  /** The FIRST host explored; per entry, read {@link scopeOf}. */
  readonly host: string
  /** The FIRST dataset explored; per entry, read {@link scopeOf}. */
  readonly dataset: string
  readonly roles: readonly RoleBehaviour[]
}

/** Where one role entry was explored, for a version-1 or version-2 page file. Pure. */
export const scopeOf = (
  page: Pick<PageBehaviour, 'host' | 'dataset'>,
  role: Pick<RoleBehaviour, 'host' | 'dataset'>
): { readonly host: string; readonly dataset: string } => ({
  host: role.host ?? page.host,
  dataset: role.dataset ?? page.dataset,
})

const entryKeyOf = (page: PageBehaviour, role: RoleBehaviour): string => {
  const { host, dataset } = scopeOf(page, role)
  return `${host}\u0000${dataset}\u0000${role.role}`
}

/** Whether the page already holds `role` explored on `host` × `dataset` (the resume test). Pure. */
export const hasEntry = (
  page: PageBehaviour,
  scope: { readonly role: string; readonly host: string; readonly dataset: string }
): boolean =>
  page.roles.some((r) => {
    const at = scopeOf(page, r)
    return r.role === scope.role && at.host === scope.host && at.dataset === scope.dataset
  })

export interface ExploreTotals {
  readonly pages: number
  readonly roles: readonly string[]
  readonly items: number
  readonly executed: number
  readonly notExecuted: number
  readonly nothing: number
  readonly errors: number
  readonly formRuns: number
  /** Requests the executed items caused, by bucket; absent on records without signals. */
  readonly requestsByType?: RequestCounts
}

/** The requests a set of items caused, by bucket; `undefined` when none of them carries signals. */
export const requestsByTypeOf = (items: readonly ItemOutcome[]): RequestCounts | undefined => {
  const measured = items.flatMap((i) => (i.signals === undefined ? [] : [i.signals.requestsByType]))
  return measured.length === 0 ? undefined : measured.reduce(addRequestCounts, NO_REQUESTS)
}

/**
 * Merge a role's behaviour into a page file, replacing the entry of that role
 * on the same host × dataset only. Every entry is written with its scope, so
 * the file becomes `schema: 2`.
 */
export const withRole = (page: PageBehaviour, role: RoleBehaviour): PageBehaviour => {
  const scoped = (r: RoleBehaviour): RoleBehaviour => ({ ...r, ...scopeOf(page, r) })
  const incoming = scoped(role)
  const key = entryKeyOf(page, incoming)
  return {
    ...page,
    schema: 2,
    roles: [
      ...page.roles.map(scoped).filter((r) => entryKeyOf(page, r) !== key),
      incoming,
    ].toSorted((a, b) => entryKeyOf(page, a).localeCompare(entryKeyOf(page, b))),
  }
}

export const exploreTotalsOf = (pages: readonly PageBehaviour[]): ExploreTotals => {
  const roles = pages.flatMap((p) => p.roles)
  const items = roles.flatMap((r) => r.items)
  const requestsByType = requestsByTypeOf(items)
  return {
    pages: pages.length,
    roles: [...new Set(roles.map((r) => r.role))].toSorted(),
    items: items.length,
    executed: items.filter((i) => i.notExecuted === undefined).length,
    notExecuted: items.filter((i) => i.notExecuted !== undefined).length,
    nothing: items.filter((i) => i.verdict === 'nothing').length,
    errors: items.filter((i) => i.verdict === 'error').length,
    formRuns: roles.flatMap((r) => r.forms).length,
    ...(requestsByType === undefined ? {} : { requestsByType }),
  }
}
