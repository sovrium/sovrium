/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the console's CONFIG says each page offers — every `href`, every
 * `action` / `actions` — and the join against what explore found in the live
 * DOM. The difference, both ways, is the coverage line of `behaviour.md`:
 * `declared, not in DOM` (permission-hidden, behind an empty state, or missing)
 * and `in DOM, not declared` (chrome, or rendered by an island).
 *
 * Imports the console app (`console-sources.ts`'s precedent). The join tries,
 * in order: href pathname, endpoint, `data-action-type` + `id`, then the label
 * resolved through the console's English string table. No stable per-action id
 * reaches the DOM, so the label rung is the fragile one, and said so.
 *
 * Pure over the tree and the census it is handed.
 */

import type { CensusItem } from './census'

export interface Declared {
  readonly kind: 'href' | 'action'
  readonly href?: string
  readonly endpoint?: string
  readonly actionType?: string
  readonly label?: string
}

export interface DeclaredCensus {
  readonly pages: number
  readonly hrefs: number
  readonly actions: number
  readonly byPage: ReadonlyMap<string, readonly Declared[]>
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const labelOf = (node: Record<string, unknown>): string | undefined => {
  for (const key of ['label', 'content', 'children', 'text'])
    if (typeof node[key] === 'string') return node[key]
  const props = isRecord(node.props) ? node.props : undefined
  const aria = props?.['aria-label']
  return typeof aria === 'string' ? aria : undefined
}

const fromAction = (action: unknown, label: string | undefined): readonly Declared[] => {
  if (!isRecord(action)) return []
  const endpoint =
    typeof action.url === 'string'
      ? action.url
      : typeof action.path === 'string'
        ? action.path
        : undefined
  return [
    {
      kind: 'action',
      ...(endpoint === undefined ? {} : { endpoint }),
      ...(typeof action.type === 'string' ? { actionType: action.type } : {}),
      ...(label === undefined ? {} : { label }),
    },
  ]
}

const collect = (node: unknown, out: Declared[]): void => {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out)
    return
  }
  if (!isRecord(node)) return
  const label = labelOf(node)
  if (typeof node.href === 'string')
    out.push({ kind: 'href', href: node.href, ...(label === undefined ? {} : { label }) })
  if (node.action !== undefined) out.push(...fromAction(node.action, label))
  if (Array.isArray(node.actions))
    for (const a of node.actions)
      if (isRecord(a))
        out.push(...fromAction(a.action ?? a, typeof a.label === 'string' ? a.label : label))
  for (const [key, value] of Object.entries(node))
    if (key !== 'action' && key !== 'actions') collect(value, out)
}

/** Every declared href and action, per static page path. */
export const declaredOf = (
  pages: readonly { readonly path?: unknown; readonly [key: string]: unknown }[]
): DeclaredCensus => {
  const byPage = new Map<string, readonly Declared[]>()
  for (const page of pages) {
    if (typeof page.path !== 'string') continue
    const out: Declared[] = []
    collect(page, out)
    byPage.set(page.path, out)
  }
  const all = [...byPage.values()].flat()
  return {
    pages: byPage.size,
    hrefs: all.filter((d) => d.kind === 'href').length,
    actions: all.filter((d) => d.kind === 'action').length,
    byPage,
  }
}

const pathnameOf = (href: string): string =>
  (URL.canParse(href, 'http://x') ? new URL(href, 'http://x').pathname : href).replace(
    /\/+$/,
    ''
  ) || '/'

/** `$t:admin.x` → the English string; anything else as is. */
export const resolveLabel = (
  label: string | undefined,
  strings: Readonly<Record<string, string>>
): string | undefined =>
  label === undefined ? undefined : label.startsWith('$t:') ? strings[label.slice(3)] : label

export interface Coverage {
  readonly declaredNotInDom: readonly string[]
  readonly inDomNotDeclared: readonly string[]
}

/**
 * Join one page's declarations with its census. `mount` is stripped from DOM
 * hrefs, which the console rewrites under its mount.
 */
export const coverageOf = (
  declared: readonly Declared[],
  census: readonly CensusItem[],
  strings: Readonly<Record<string, string>>,
  mount: string
): Coverage => {
  const domHref = (item: CensusItem): string | undefined =>
    item.href === undefined
      ? undefined
      : pathnameOf(item.href.startsWith(mount) ? item.href.slice(mount.length) || '/' : item.href)
  const matched = new Set<CensusItem>()
  const missing: string[] = []
  for (const d of declared) {
    const label = resolveLabel(d.label, strings)?.toLowerCase().trim()
    const hit = census.find(
      (item) =>
        (d.href !== undefined && domHref(item) === pathnameOf(d.href)) ||
        (d.endpoint !== undefined &&
          item.href !== undefined &&
          domHref(item) === pathnameOf(d.endpoint)) ||
        (d.actionType !== undefined &&
          item.actionType === d.actionType &&
          item.id !== undefined &&
          label === undefined) ||
        (label !== undefined && label !== '' && item.name.toLowerCase().trim() === label)
    )
    if (hit === undefined)
      missing.push(`${d.kind} ${d.href ?? d.endpoint ?? d.label ?? d.actionType ?? '?'}`)
    else matched.add(hit)
  }
  return {
    declaredNotInDom: [...new Set(missing)],
    inDomNotDeclared: census.filter((item) => !matched.has(item)).map((item) => item.key),
  }
}
