/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The islands a prototype board draws itself. In a design-system specimen the
 * export draws a data island as its EMPTY state (`specimen-island-states.tsx`):
 * a table's "No records found", a KPI's dash, a chart's "No data to chart yet."
 * The prototype keeps that drawing, hides it, and adds, per state:
 *
 * - loaded (and offline, and not declared): sample data in the island's shape;
 * - loading: a skeleton shaped like the island;
 * - empty: the island's own empty message, as its config words it;
 * - error: the island's read failure.
 *
 * Each added branch says which states it is drawn in (`data-proto-when`), and
 * `proto.css` shows it only there.
 */

import { attrJson, fill, key, type Grid, type Loose } from './board-parts'
import {
  append,
  elChildren,
  esc,
  find,
  findAll,
  fragment,
  getAttr,
  hasAttr,
  ownBox,
  insertAfter,
  setAttr,
  textOf,
  type El,
} from './html'
import { reportedFailure, SAMPLE_REQUEST_ID } from './report'
import { ICON, matchRoute } from './routes'
import {
  API_KEYS,
  INDEX_CHILD,
  CONVERSATIONS,
  FILE_NAMES,
  LIST_TITLES,
  NAV_CHILDREN,
  RECORD_COLUMNS,
  sampleKpi,
} from './samples'

/** The states a loaded drawing shows in. */
export const DATA = 'loaded offline undeclared'

/** A branch drawn only in `views`. */
export const when = (views: string, html: string, tag = 'div', cls = ''): string =>
  `<${tag}${cls ? ` class="${cls}"` : ''} data-proto-when="${views}">${html}</${tag}>`

/** A skeleton of `rows` bars, the shape a list or a grid loads in. */
export const skeletonRows = (rows: number, height = '1.25rem'): string =>
  `<div class="proto-skeleton-stack">${Array.from({ length: rows }, (_, i) => `<div class="proto-skeleton" style="height:${height};width:${[100, 92, 96, 84, 90][i % 5]}%"></div>`).join('')}</div>`

/** A message where an island has nothing (or failed) to show. */
export const message = (text: string, error = false): string =>
  `<div class="proto-island-message${error ? ' proto-grid-error' : ''}" role="${error ? 'alert' : 'status'}">${esc(text)}</div>`

/** What one board's islands need from the board. */
export interface IslandContext {
  readonly pageRoot: El
  readonly page: string
  readonly board: string
  readonly relHref: (toPage: string) => string | undefined
  readonly t: (k: string, fallback: string) => string
  readonly grids: Grid[]
  readonly sheetIds: ReadonlySet<string>
  readonly notes: string[]
  readonly id: (prefix: string) => string
}

/** Mark an island the prototype redraws: its exported empty drawing is then never shown. */
export const redrawn = (island: El): void => setAttr(island, 'data-proto-redrawn', '')

// ─── KPIs ──────────────────────────────────────────────────────────────────

/** Every KPI: a sample value in its format over the exported dash. */
export const drawKpis = (ctx: IslandContext): void => {
  findAll(ctx.pageRoot, (e) => getAttr(e, 'data-island') === 'kpi').forEach((k, i) => {
    const p = attrJson(k, 'data-island-props') ?? {}
    const path: string =
      p.dataSource?.system?.valuePath ?? p.dataSource?.valuePath ?? p.label ?? 'value'
    const header = find(k, (e) => getAttr(e, 'data-slot') === 'card-header')
    const dash = header && elChildren(header).find((c) => textOf(c).trim() === '—')
    if (!dash) {
      ctx.notes.push(`kpi ${path}: no value slot`)
      return
    }
    setAttr(ownBox(dash), 'data-proto-when', 'error')
    insertAfter(
      dash,
      fragment(
        `${when(DATA, esc(sampleKpi(path, p.kpiFormat?.type, i, p.label)), 'span', 'proto-kpi-value')}${when('empty', '0', 'span', 'proto-kpi-value')}${when('loading', '', 'span', 'proto-skeleton proto-kpi-skeleton')}`
      )
    )
  })
}

// ─── lists, charts, galleries and the console's own islands ───────────────

const chartSvg = (series: number, label: string): string => {
  const pts = (s: number) =>
    Array.from({ length: 12 }, (_, i) => {
      const y = 70 - s * 14 - 22 * Math.sin((i + s * 2) / 2.2) - i * 1.5
      return `${(i * 400) / 11},${Math.max(4, Math.min(116, y)).toFixed(1)}`
    })
  const lines = Array.from({ length: Math.min(series, 3) }, (_, s) => {
    const p = pts(s)
    return `<path d="M0,120 L${p.join(' L')} L400,120 Z" fill="var(--chart-${s + 1}, var(--primary))" fill-opacity="0.12"></path><polyline points="${p.join(' ')}" fill="none" stroke="var(--chart-${s + 1}, var(--primary))" stroke-width="2"></polyline>`
  }).join('')
  return `<svg class="proto-chart" viewBox="0 0 400 120" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${[30, 60, 90].map((y) => `<line x1="0" x2="400" y1="${y}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3"></line>`).join('')}${lines}</svg>`
}

const listItems = (items: readonly (readonly [string, string?])[]): string =>
  `<ul class="proto-list">${items.map(([title, sub]) => `<li><span class="proto-list-title">${esc(title)}</span>${sub ? `<span class="proto-list-sub">${esc(sub)}</span>` : ''}</li>`).join('')}</ul>`

/** Lists, charts, galleries, conversations and API keys: sample content in place of the empty drawing. */
export const drawOtherIslands = (ctx: IslandContext): void => {
  // a failed read, as the console reports one: what failed, its request id, the report and Retry
  const retry = ctx.t('admin.offline.retry', 'Retry')
  const failure = (sentence: string): string =>
    reportedFailure({ sentence, requestId: SAMPLE_REQUEST_ID, retry })
  const failedIn = (what: string | undefined): string =>
    fill(ctx.t('sovrium.datatable.loadFailedIn', '{table} couldn’t load.'), {
      table: what ?? 'This list',
    })
  for (const island of findAll(ctx.pageRoot, (e) => hasAttr(e, 'data-island'))) {
    const kind = getAttr(island, 'data-island')
    const p = attrJson(island, 'data-island-props') ?? {}
    const endpoint: string = p.dataSource?.system?.endpoint ?? ''
    let loaded: string | undefined
    let empty = ''
    let rows = 3
    switch (kind) {
      case 'list': {
        const titles =
          LIST_TITLES[endpoint] ??
          [1, 2, 3].map((n) => `${p.itemTemplate?.title?.replace(/[{}]/g, '') ?? 'Item'} ${n}`)
        loaded = listItems(titles.map((title) => [title] as const))
        empty = p.emptyMessage ?? ''

        break
      }
      case 'chart': {
        loaded = chartSvg((p.series ?? []).length || 1, p.ariaLabel ?? 'Chart')
        empty = p.emptyState?.title ?? ''
        rows = 0

        break
      }
      case 'gallery': {
        loaded = `<div class="proto-gallery">${FILE_NAMES.map((name) => `<div class="proto-gallery-card"><div class="proto-gallery-thumb">${ICON.file}</div><p>${esc(name)}</p></div>`).join('')}</div>`
        empty = p.emptyMessage ?? ''

        break
      }
      case 'admin-agent-conversations':
      case 'api-key-manager': {
        for (const child of elChildren(island)) setAttr(ownBox(child), 'data-proto-when', 'loading')
        loaded =
          kind === 'api-key-manager'
            ? listItems(API_KEYS.map(([name, k, used]) => [name, `${k} · ${used}`] as const))
            : listItems(CONVERSATIONS.map(([who, text]) => [text, who] as const))
        empty =
          kind === 'api-key-manager'
            ? ctx.t('sovrium.apiKeys.empty', 'No API keys yet')
            : ctx.t('admin.agents.conversations.empty', 'No conversations yet')
        append(
          island,
          fragment(
            `${when(DATA, loaded)}${when('empty', message(empty))}${when('error', failure(kind === 'api-key-manager' ? ctx.t('sovrium.apiKeys.loadFailed', 'Your API keys couldn’t load.') : ctx.t('sovrium.agentConversations.loadFailedBody', 'Conversations couldn’t load.')))}`
          )
        )
        continue

        break
      }
      // No default
    }
    if (loaded === undefined) continue
    redrawn(island)
    append(
      island,
      fragment(
        `${when(DATA, loaded)}${when('loading', rows > 0 ? skeletonRows(rows) : '<div class="proto-skeleton" style="height:10rem"></div>')}${when('empty', message(empty))}${when('error', failure(failedIn(p.ariaLabel ?? p.title)))}`
      )
    )
  }
}

/**
 * The organisation's grant matrix and map, which the export draws degraded (no
 * graph to read): a sample matrix and map in the loaded view, the degraded
 * notice in the error view.
 */
export const drawGraphIslands = (ctx: IslandContext): void => {
  for (const island of findAll(
    ctx.pageRoot,
    (e) =>
      ['matrix', 'graph'].includes(getAttr(e, 'data-kit') ?? '') &&
      getAttr(e, 'data-kit-locked') === 'island'
  )) {
    for (const child of elChildren(island)) setAttr(ownBox(child), 'data-proto-when', 'error')
    const matrix = getAttr(island, 'data-kit') === 'matrix'
    const roles = ['Admin', 'Member', 'Viewer', 'Everyone']
    const rows: readonly (readonly [string, readonly string[]])[] = [
      ['customers', ['Read · write', 'Read · write', 'Read', '']],
      ['invoices', ['Read · write', 'Read', '', '']],
      ['posts', ['Read · write', 'Read · write', 'Read', 'Read']],
    ]
    const loaded = matrix
      ? `<div class="proto-grid-wrap"><div class="proto-grid" role="table" aria-label="Grant matrix"><div class="proto-thead" role="rowgroup"><div class="proto-tr" role="row"><div class="proto-th" role="columnheader">Resource</div>${roles.map((r) => `<div class="proto-th" role="columnheader">${r}</div>`).join('')}</div></div><div class="proto-tbody" role="rowgroup">${rows.map(([res, grants]) => `<div class="proto-tr" role="row"><div class="proto-td" role="cell">${res}</div>${grants.map((g) => `<div class="proto-td" role="cell">${g ? `<span class="proto-badge" data-tone="${g === 'Read' ? 'muted' : 'success'}">${g}</span>` : ''}</div>`).join('')}</div>`).join('')}</div></div></div>`
      : `<svg class="proto-chart" viewBox="0 0 400 160" role="img" aria-label="Organisation map">${[
          ['Admin', 40, 30],
          ['Member', 40, 80],
          ['Viewer', 40, 130],
          ['customers', 300, 40],
          ['invoices', 300, 90],
          ['posts', 300, 140],
        ]
          .map(
            ([label, x, y]) =>
              `<g><rect x="${Number(x) - 36}" y="${Number(y) - 13}" width="92" height="26" rx="6" fill="var(--card)" stroke="var(--border)"></rect><text x="${Number(x) + 10}" y="${Number(y) + 4}" text-anchor="middle" font-size="11" fill="var(--foreground)">${label}</text></g>`
          )
          .join('')}${[
          [30, 40],
          [30, 90],
          [80, 40],
          [80, 140],
          [130, 140],
        ]
          .map(
            ([y1, y2]) =>
              `<line x1="96" y1="${y1}" x2="264" y2="${y2}" stroke="var(--muted-foreground)" stroke-opacity="0.5"></line>`
          )
          .join('')}</svg>`
    append(
      island,
      fragment(
        `${when(DATA, loaded)}${when('loading', '<div class="proto-skeleton" style="height:10rem"></div>')}${when('empty', message(ctx.t('admin.organisation.empty', 'Nothing to show yet.')))}`
      )
    )
  }
}

// ─── the sidebar's listed children (tables, forms, buckets, agents) ───────

/**
 * Each sidebar entry that lists its children from an endpoint: sample children
 * linking to the board that draws them, in a sub-list its chevron opens.
 */
export const drawNavChildren = (
  ctx: IslandContext,
  coll: { id: string; open: boolean }[]
): void => {
  for (const d of findAll(
    ctx.pageRoot,
    (e) => getAttr(e, 'data-island') === 'sidebar-disclosure'
  )) {
    const p = attrJson(d, 'data-island-props') ?? {}
    const template: string | undefined = p.source?.hrefTemplate
    const button = find(d, (e) => e.tag === 'button')
    if (!template || !button) continue
    const target = matchRoute(template.replace(/\{\w+\}/g, 'x'))
    const names = target === undefined ? undefined : NAV_CHILDREN[target]
    if (!target || !names) continue
    const k = ctx.id('c')
    const open = getAttr(button, 'aria-expanded') === 'true'
    coll.push({ id: k, open })
    setAttr(button, 'aria-expanded', `{{c.${k}.e}}`)
    setAttr(button, 'onClick', `{{c.${k}.t}}`)
    const href = ctx.relHref(target) ?? '#'
    const items = names
      .map(
        (name, i) =>
          `<li><a class="proto-nav-sub-link" href="${href}"${i === 0 && ctx.page === target ? ' data-active="true" aria-current="page"' : ''}>${esc(name)}</a></li>`
      )
      .join('')
    // on the index page itself, the empty view is the app declaring none: the list says so too
    const emptyHere = INDEX_CHILD[ctx.page] === target
    const shown = emptyHere ? `${DATA} error` : `${DATA} empty error`
    const none = emptyHere
      ? `<li data-proto-when="empty" class="proto-nav-sub-empty">${esc(p.source?.emptyLabel ?? 'No items')}</li>`
      : ''
    const existing = find(d, (e) => getAttr(e, 'data-slot') === 'sidebar-menu-sub')
    if (existing) {
      setAttr(existing, 'data-proto-sub', '')
      setAttr(existing, 'data-state', `{{c.${k}.s}}`)
      for (const li of elChildren(existing)) setAttr(li, 'data-proto-when', 'loading')
      append(existing, fragment(items.replace(/<li>/g, `<li data-proto-when="${shown}">`) + none))
    } else
      append(
        d,
        fragment(
          `<ul class="proto-nav-sub" data-proto-sub data-state="{{c.${k}.s}}" id="${esc(getAttr(button, 'aria-controls') ?? '')}">${items.replace(/<li>/g, `<li data-proto-when="${shown} loading">`)}${none}</ul>`
        )
      )
  }
}

// ─── record drawers (a sheet, at the board's root) ─────────────────────────

/** The record drawers of the board, as sheets the board's overlay layer holds; returns each one's field names. */
export const drawDrawers = (
  ctx: IslandContext,
  host: El,
  overlay: (name: string) => string,
  sheetIds: Set<string>
): Record<string, string[]> => {
  const drawn: Record<string, string[]> = {}
  for (const d of findAll(ctx.pageRoot, (e) => getAttr(e, 'data-island') === 'record-drawer')) {
    const p = attrJson(d, 'data-island-props') ?? {}
    const sid = p.id as string
    if (!sid) continue
    sheetIds.add(sid)
    overlay(sid)
    const L = p.builtInLabels ?? {}
    let fields: { label: string; name: string }[] = (p.recordFields ?? []).map((f: Loose) => ({
      label: f.label ?? f.name,
      name: f.name,
    }))
    if (fields.length === 0) fields = RECORD_COLUMNS.map(([name, label]) => ({ name, label }))
    const dl = fields
      .map((f, i) => `<div class="proto-field"><dt>${esc(f.label)}</dt><dd>{{sh.f${i}}}</dd></div>`)
      .join('')
    const nav = p.navigation?.siblings
      ? `<div style="display:flex;gap:0.5rem"><button type="button" class="proto-btn" data-variant="outline" onClick="{{sh.prev}}" disabled="{{sh.prevDis}}">${esc(L.previous ?? 'Previous')}</button><button type="button" class="proto-btn" data-variant="outline" onClick="{{sh.next}}" disabled="{{sh.nextDis}}">${esc(L.next ?? 'Next')}</button></div>`
      : '<span></span>'
    const save = p.canEdit
      ? `<button type="button" class="proto-btn" data-proto-write onClick="{{sh.save}}">${esc(p.saveLabel ?? 'Save')}</button>`
      : ''
    const title =
      p.titleFromRecord || /^\[/.test(p.title ?? '')
        ? '{{sh.title}}'
        : esc(p.title ?? 'Record details')
    const tabs = `<div class="proto-sheet-tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-active="true">Details</button><button type="button" role="tab" aria-selected="false" data-active="false">Activity</button></div>`
    append(
      host,
      fragment(
        `<div data-proto-overlay="${esc(sid)}" data-open="{{ov.${key(sid)}}}"><button type="button" class="proto-scrim" data-dim aria-label="${esc(p.closeLabel ?? 'Close')}" onClick="{{op.close}}" style="display:block"></button><div class="proto-sheet" role="dialog" aria-modal="true" aria-label="${esc(p.title ?? 'Record details')}"><div class="proto-sheet-header"><h2 class="proto-dialog-title">${title}</h2><p class="proto-dialog-description">{{sh.position}}</p><div class="proto-sheet-actions"><button type="button" class="proto-btn" data-variant="outline" data-size="sm" onClick="{{sh.copy}}">Copy link</button><button type="button" class="proto-btn" data-variant="ghost" data-size="icon-sm" aria-label="${esc(p.closeLabel ?? 'Close')}" onClick="{{op.close}}">${ICON.x}</button></div>${tabs}</div><dl class="proto-sheet-body">${dl}</dl><div class="proto-sheet-footer">${nav}<div style="display:flex;gap:0.5rem"><button type="button" class="proto-btn" data-variant="outline" onClick="{{op.close}}">${esc(p.closeLabel ?? L.cancel ?? 'Close')}</button>${save}</div></div></div></div>`
      )
    )
    drawn[sid] = fields.map((f) => f.name)
  }
  return drawn
}
