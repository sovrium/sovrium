/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fetchCoalesced } from '../../runtime/coalesced-read'
import { usePlannedQuery } from '../../runtime/planned-query'
import { seededQueryOptions, takeSeededRefusal } from '../../runtime/seed-page-data'
import type { ViewLayout } from './view-layout'
import type { ViewSection } from '@/domain/models/app/tables/views/section'

/** One view of the table, as `GET /api/tables/:table/views` lists it. */
export interface ListedView extends ViewLayout {
  readonly id: string | number
  readonly name: string
  readonly isDefault?: boolean
  /** The view's filter node, as the reader may see it. */
  readonly filters?: unknown
  /** The heading the switcher lists the view under, when it names one. */
  readonly section?: ViewSection
}

/** The default view first, then the others in the order they come. */
const defaultFirst = (views: readonly ListedView[]): readonly ListedView[] => [
  ...views.filter((view) => view.isDefault === true),
  ...views.filter((view) => view.isDefault !== true),
]

/** One section of the switcher: its heading and its views, the default one first. */
export interface SwitcherSection {
  readonly name: string
  readonly views: readonly ListedView[]
}

/**
 * The views as the switcher lists them: those naming no section, the default
 * one first; then each section in the order it first appears among the
 * declared views, its default view first. Built from the views the reader may
 * open, so a section none of whose views she may open never appears.
 */
export function sectionedViews(declared: readonly ListedView[]): {
  readonly unsectioned: readonly ListedView[]
  readonly sections: readonly SwitcherSection[]
} {
  const names = [
    ...new Set(declared.flatMap((view) => (view.section === undefined ? [] : [view.section]))),
  ]
  return {
    unsectioned: defaultFirst(declared.filter((view) => view.section === undefined)),
    sections: names.map((name) => ({
      name,
      views: defaultFirst(declared.filter((view) => view.section === name)),
    })),
  }
}

/** The address of a table's views list, the key the page's data block carries it under. */
const viewsAddress = (table: string): string => `/api/tables/${encodeURIComponent(table)}/views`

/** A views list's body as the switcher keeps it: the listed views, or none. */
const listedViewsOf = (listed: unknown): readonly ListedView[] =>
  Array.isArray(listed) ? (listed as readonly ListedView[]) : []

/** The table's views the reader may open, in declaration order. */
async function fetchViews(table: string, signal: AbortSignal): Promise<readonly ListedView[]> {
  // A refusal the page's data block carries answers the list: none, and nothing is sent.
  if (takeSeededRefusal(viewsAddress(table)) !== undefined) return []
  const response = await fetchCoalesced(viewsAddress(table), signal)
  if (!response.ok) return []
  return listedViewsOf((await response.json()) as unknown)
}

/**
 * The table's views, read once per visit and shared by every reader of them on
 * the page: the switcher draws them, and a grid the server could not tell its
 * default view waits on them before its first read (`useAwaitingDefaultView`).
 * Not read at all when `enabled` is false.
 */
export function useTableViews(table: string, enabled = true) {
  return usePlannedQuery({
    queryKey: ['data-table-views', table],
    // The views a table declares are its config, not its rows: no write changes them.
    meta: { reads: [], class: 'derived' },
    queryFn: ({ signal }) => fetchViews(table, signal),
    staleTime: Infinity,
    enabled,
    // The page's data block lists the views when the plan read them.
    ...seededQueryOptions(enabled ? viewsAddress(table) : undefined, listedViewsOf, Infinity),
  })
}

/**
 * Whether a grid that opens on its table's DEFAULT view must still hold its
 * first read: it draws a switcher, reads through no configured view, the reader
 * picked none, and either the view list has not answered yet or it names a
 * default the switcher is about to select. Reading the table-wide page in that
 * window would be a read the grid immediately throws away for the view's.
 */
export function useAwaitingDefaultView(params: {
  readonly table: string
  readonly hasSwitcher: boolean
  readonly opensOnDefault: boolean
  /** The default the server already resolved (`null`: none): nothing to wait for. */
  readonly listedDefault: string | null | undefined
}): boolean {
  const waits =
    params.hasSwitcher &&
    params.table !== '' &&
    params.opensOnDefault &&
    params.listedDefault === undefined
  const views = useTableViews(params.table, waits)
  if (!waits) return false
  if (views.isPending) return true
  return (views.data ?? []).some((view) => view.isDefault === true)
}
