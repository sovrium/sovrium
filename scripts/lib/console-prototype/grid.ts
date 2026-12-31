/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data grids of a board, redrawn with sample rows from the SAME column
 * configuration live draws them from: a column hidden by default
 * (`visible: 'hidden'`) starts hidden, its width and its truncation are the
 * column's own, a `cellStyle` paints a cell with the classes live's
 * `evaluateCellStyle` gives it, several action columns are one row menu, and
 * a grid that asks for it (`viewOptions: toolbar`) gets the View menu at the
 * end of its toolbar.
 */

import { evaluateCellStyle } from '@/presentation/islands/data-table/column-presentation'
import { attrJson, type Grid, type Loose } from './board-parts'
import { viewMenu } from './grid-toolbar'
import { esc, find, findAll, fragment, getAttr, insertAt, setAttr } from './html'
import { DATA, message, redrawn, skeletonRows, when, type IslandContext } from './islands'
import { reportedFailure, SAMPLE_REQUEST_ID } from './report'
import { ICON, matchRoute } from './routes'
import { CRUMB_LABELS, GRID_ROWS, RECORD_COLUMNS, sampleValue } from './samples'

type Col = Grid['cols'][number]

const gridColumns = (ctx: IslandContext, p: Loose): Grid['cols'] => {
  const cols: Grid['cols'] = []
  for (const c of p.columns ?? []) {
    if (c.type === 'actions') {
      cols.push({
        label: c.label ?? '',
        field: 'actions',
        kind: 'actions',
        sortable: false,
        capability: c.capability,
        actions: (c.actions ?? []).map((a: Loose) => gridAction(ctx, a, c.capability)),
      })
      continue
    }
    const values = c.valueLabels ? (Object.entries(c.valueLabels) as [string, string][]) : undefined
    const styled = Array.isArray(c.cellStyle) && c.cellStyle.length > 0
    cols.push({
      label: c.label ?? c.field,
      field: c.field,
      kind: styled ? 'styled' : 'text',
      align: c.align,
      sortable: c.sortable !== false,
      values,
      ...(styled ? { cellStyle: c.cellStyle } : {}),
      ...(c.visible === 'hidden' ? { hidden: true } : {}),
      ...(typeof c.width === 'number' ? { width: c.width } : {}),
      ...(typeof c.minWidth === 'number' ? { minWidth: c.minWidth } : {}),
      ...(c.truncate === true ? { truncate: true } : {}),
    })
  }
  if (cols.length > 0) return mergeActionColumns(cols)
  const meta = p.fieldMeta ?? {}
  const named: string[] = Array.isArray(p.tableFields)
    ? p.tableFields.map((f: Loose) => (typeof f === 'string' ? f : f.name))
    : Object.keys(meta)
  const fields =
    named.length > 0
      ? named.slice(0, 6).map((n) => [n, meta[n]?.label ?? n] as const)
      : RECORD_COLUMNS
  return fields.map(([field, label]) => ({
    label,
    field,
    kind: field === 'status' ? ('badge' as const) : ('text' as const),
    sortable: true,
  }))
}

/**
 * A row has ONE menu, as live draws it (`merge-action-columns.ts`): several
 * action columns become one, in the place of the first, items in column order,
 * under the last column's label. Each action keeps the capability its own
 * column asked for, so a read-only admin still sees Open and not Delete.
 */
const mergeActionColumns = (cols: Grid['cols']): Grid['cols'] => {
  const actions = cols.filter((c) => c.kind === 'actions')
  if (actions.length < 2) return cols
  const merged = { ...(actions.at(-1) as Col) }
  merged.actions = actions.flatMap((c) => c.actions ?? [])
  const first = cols.indexOf(actions[0] as Col)
  return cols.flatMap((c, i) => (i === first ? [merged] : c.kind === 'actions' ? [] : [c]))
}

const ACTION_WRITE = /^(POST|PUT|PATCH|DELETE)$/i

/** A dot tone a status-like sample value reads as, in a records grid whose column paints none. */
const toneOfValue = (v: string): string =>
  /^(succeeded|success|completed|active|sent|delivered|ok|enabled)$/i.test(v)
    ? 'success'
    : /^(failed|error|expired|banned|disabled|churned)$/i.test(v)
      ? 'destructive'
      : /^(running|pending|queued|waiting|retrying|lead)$/i.test(v)
        ? 'warning'
        : 'neutral'

const gridAction = (ctx: IslandContext, a: Loose, capability: unknown) => {
  const url: string | undefined = a.action?.url ?? a.action?.path
  const target =
    url && url.startsWith('/') && !url.startsWith('/api/') ? matchRoute(url) : undefined
  const href = target ? ctx.relHref(target) : undefined
  const destructive = a.variant === 'destructive'
  const write =
    ACTION_WRITE.test(a.action?.method ?? '') ||
    a.confirm !== undefined ||
    (url?.startsWith('/api/') === true && a.action?.method !== undefined)
  const base = {
    label: a.label,
    destructive,
    write: write || capability !== undefined,
    when:
      a.visibleWhen && 'eq' in a.visibleWhen
        ? { field: a.visibleWhen.field, eq: a.visibleWhen.eq }
        : undefined,
  }
  if (a.confirm)
    return {
      ...base,
      kind: 'confirm' as const,
      confirm: {
        title: a.confirm.title ?? 'Are you sure?',
        message: a.confirm.message ?? '',
        confirmLabel: a.confirm.confirmLabel ?? 'Confirm',
        cancelLabel: a.confirm.cancelLabel ?? 'Cancel',
        destructive: destructive || /delete|revoke|ban|disconnect/i.test(a.label),
        inputLabel: a.confirm.input?.label,
        toast: a.action?.onSuccess?.message,
      },
    }
  if (href) return { ...base, kind: 'link' as const, href }
  if (a.action?.onSuccess?.message)
    return { ...base, kind: 'toast' as const, toast: a.action.onSuccess.message }
  return { ...base, kind: 'none' as const }
}

/**
 * Sample rows for a grid: each cell from the column's value labels (its stored
 * value, then the label live prints for it), else the field's sample; a styled
 * column's cell carries the classes live paints that value with.
 */
const gridRows = (page: string, label: string, cols: Grid['cols'], total: number): Grid['rows'] =>
  Array.from({ length: total }, (_, r) => {
    const raw: Record<string, string> = {}
    const tones: string[] = []
    const classes: string[] = []
    const cells = cols.map((c, i) => {
      tones[i] = 'neutral'
      classes[i] = ''
      if (c.kind === 'actions') return ''
      const [stored, shown] =
        c.values && c.values.length > 0
          ? (c.values[r % c.values.length] as [string, string])
          : [sampleValue(c.field, r, page, label), undefined]
      raw[c.field] = stored
      if (c.kind === 'styled') classes[i] = evaluateCellStyle(stored, c.cellStyle as never)
      if (c.kind === 'badge') tones[i] = toneOfValue(stored)
      return shown ?? stored
    })
    return { raw, cells, tones, classes }
  })

/** A right-aligned column, as live aligns it. */
const right = (c: Col): string =>
  c.align === 'right' || c.align === 'end' ? ' data-align="right"' : ''

/** A column's width, as live sizes it. */
const widthOf = (c: Col): string =>
  c.width !== undefined
    ? `width:${c.width}px;min-width:${c.width}px`
    : c.minWidth !== undefined
      ? `min-width:${c.minWidth}px`
      : ''

const gridMarkup = (grid: Grid, paged: boolean, ariaLabel: string, menu: string): string => {
  const gid = grid.id
  // a column the reader may hide carries its shown state: hidden by default where live hides it
  const col = (c: Col, i: number) =>
    c.kind === 'actions' ? '' : ` data-proto-col="{{g.${gid}.v${i}}}"`
  const head = grid.cols
    .map((c, i) => {
      const style = widthOf(c) ? ` style="${widthOf(c)}"` : ''
      if (c.kind === 'actions')
        return `<div class="proto-th" role="columnheader"${right(c)}><span class="sr-only">${esc(c.label || 'Actions')}</span></div>`
      if (!c.sortable)
        return `<div class="proto-th" role="columnheader"${right(c)}${col(c, i)}${style}>${esc(c.label)}</div>`
      return `<div class="proto-th" role="columnheader"${right(c)}${col(c, i)}${style} aria-sort="{{g.${gid}.s${i}.aria}}"><button type="button" class="proto-sort" data-sort="{{g.${gid}.s${i}.dir}}" onClick="{{g.${gid}.s${i}.go}}">${esc(c.label)}${ICON.up}${ICON.down}${ICON.both}</button></div>`
    })
    .join('')
  const cell = (c: Col, i: number) => {
    if (c.kind === 'actions') {
      const actions = `<sc-for list="{{row.a${i}}}" as="a" hint-placeholder-count="2"><sc-if value="{{a.isLink}}" hint-placeholder-val="{{false}}"><a class="proto-menu-item" role="menuitem" href="{{a.href}}" data-variant="{{a.variant}}">{{a.label}}</a></sc-if><sc-if value="{{a.isButton}}" hint-placeholder-val="{{true}}"><button type="button" class="proto-menu-item" role="menuitem" data-variant="{{a.variant}}" onClick="{{a.run}}">{{a.label}}</button></sc-if></sc-for>`
      return `<div class="proto-td" role="cell"${right(c)}><sc-if value="{{row.hasA${i}}}" hint-placeholder-val="{{true}}"><div class="proto-row-menu"><button type="button" class="proto-btn" data-variant="ghost" data-size="icon-sm" aria-label="${esc(c.label || 'Actions')}" aria-haspopup="menu" aria-expanded="{{row.m${i}open}}" onClick="{{row.m${i}}}">${ICON.more}</button><sc-if value="{{row.m${i}is}}" hint-placeholder-val="{{false}}"><div class="proto-popover" role="menu">${actions}</div></sc-if></div></sc-if></div>`
    }
    const inner =
      c.kind === 'styled'
        ? `<span class="{{row.k${i}}}">{{row.c${i}}}</span>`
        : c.kind === 'badge'
          ? `<span class="proto-badge" data-tone="{{row.t${i}}}">{{row.c${i}}}</span>`
          : `{{row.c${i}}}`
    // a truncated column holds one line, cut at its width, the whole value in its tooltip
    const bound = c.minWidth ?? c.width ?? 320
    const attrs = `${right(c)}${col(c, i)}${c.truncate ? ` data-truncate style="max-width:${bound}px;overflow:hidden;text-overflow:ellipsis" title="{{row.c${i}}}"` : ''}`
    if (i === 0 && grid.rowClick?.kind === 'link')
      return `<div class="proto-td" role="cell"${attrs}><a class="proto-cell-link" href="{{row.href}}">${inner}</a></div>`
    if (i === 0 && grid.rowClick?.kind === 'sheet')
      return `<div class="proto-td" role="cell"${attrs}><button type="button" class="proto-cell-link" onClick="{{row.open}}">${inner}</button></div>`
    return `<div class="proto-td" role="cell"${attrs}>${inner}</div>`
  }
  const foot = paged
    ? when(
        DATA,
        `<span>{{g.${gid}.range}}</span><button type="button" class="proto-btn" data-variant="outline" onClick="{{g.${gid}.prev}}" disabled="{{g.${gid}.prevDis}}">Previous</button><button type="button" class="proto-btn" data-variant="outline" onClick="{{g.${gid}.next}}" disabled="{{g.${gid}.nextDis}}">Next</button>`,
        'div',
        'proto-grid-foot'
      )
    : ''
  // a grid with no toolbar of its own draws the View menu in a row above its rows
  const ownBar = menu
    ? `<div data-slot="data-table-toolbar" class="border-border bg-card flex items-center justify-end gap-2 border-b p-2">${menu}</div>`
    : ''
  const table = `${ownBar}<div class="proto-grid-wrap"><div class="proto-grid" role="table" aria-label="${esc(ariaLabel)}"><div class="proto-thead" role="rowgroup"><div class="proto-tr" role="row">${head}</div></div><div class="proto-tbody" role="rowgroup"><sc-for list="{{g.${gid}.rows}}" as="row" hint-placeholder-count="3"><div class="proto-tr" role="row">${grid.cols.map(cell).join('')}</div></sc-for></div></div></div>`
  const failure = reportedFailure({
    sentence: grid.error,
    requestId: SAMPLE_REQUEST_ID,
    retry: grid.retry,
  })
  return `<div data-proto-grid="${gid}">${when(DATA, `${table}<sc-if value="{{g.${gid}.noMatch}}" hint-placeholder-val="{{false}}"><div class="proto-island-message" role="status">{{g.${gid}.noMatchText}}</div></sc-if>`)}${when('loading', skeletonRows(4, '2rem'))}${when('empty', message(grid.empty))}${when('error', failure)}${foot}</div>`
}

/**
 * A grid's own copy with the route parameter the export drew as `1` named, as
 * the breadcrumb names it (`Records 1 couldn’t load.` → `Records Customers …`).
 */
const named = (page: string, text: string): string => {
  const crumb = CRUMB_LABELS[page]
  return crumb === undefined ? text : text.replace(/(^|\s)1(?=$|[\s.,’'])/g, `$1${crumb}`)
}

/**
 * The toolbar a grid's View menu joins, as live finds it: the `role="toolbar"`
 * row holding a control that publishes on the grid's channel.
 */
const toolbarOf = (ctx: IslandContext, channel: string | undefined) => {
  if (channel === undefined) return undefined
  const publisher = find(ctx.pageRoot, (e) => getAttr(e, 'data-publishes-bind-to') === channel)
  for (let up = publisher?.parent; up; up = up.parent)
    if (getAttr(up, 'role') === 'toolbar') return up
  return undefined
}

/** Every data grid of the board, redrawn with sample rows. */
export const drawGrids = (ctx: IslandContext): void => {
  for (const g of findAll(ctx.pageRoot, (e) => getAttr(e, 'data-island') === 'table')) {
    const p = attrJson(g, 'data-island-props') ?? {}
    const gid = ctx.id('g')
    const cols = gridColumns(ctx, p)
    if ((p.columns ?? []).length === 0) ctx.notes.push(`grid ${p.ariaLabel}: sample columns`)
    let rowClick: Grid['rowClick']
    const orc = p.onRowClick
    if (orc?.type === 'navigate' && orc.path) {
      const tp = matchRoute(orc.path)
      const href = tp && ctx.relHref(tp)
      if (href) rowClick = { kind: 'link', href }
    } else if (orc?.action === 'openSheet' && ctx.sheetIds.has(orc.component))
      rowClick = { kind: 'sheet', sheet: orc.component }
    else if (ctx.sheetIds.size > 0 && (p.columns ?? []).length === 0)
      rowClick = { kind: 'sheet', sheet: [...ctx.sheetIds][0] as string }
    if (!rowClick) {
      const open = cols.flatMap((c) => c.actions ?? []).find((a) => a.kind === 'link')
      if (open?.href) rowClick = { kind: 'link', href: open.href }
    }
    const paged = p.pagination !== undefined
    // a read narrowed to the page's own object by its route parameter (drawn as `1`): that one row
    const own =
      !paged && CRUMB_LABELS[ctx.page] !== undefined && p.dataSource?.system?.query?.q === '1'
    const label = named(ctx.page, p.ariaLabel ?? '')
    const total = paged ? 6 : own ? 1 : (GRID_ROWS[label] ?? 3)
    const grid: Grid = {
      id: gid,
      label,
      cols,
      rowClick,
      pageSize: 3,
      total,
      rows: gridRows(ctx.page, label, cols, total),
      empty: named(ctx.page, p.emptyMessage ?? p.tableReadFailure?.notFound ?? ''),
      noMatch: named(ctx.page, p.noMatchMessage ?? p.emptyMessage ?? ''),
      error: named(
        ctx.page,
        p.tableReadFailure?.loadFailed ?? `Couldn’t load ${label || 'this list'}.`
      ),
      retry: ctx.t('admin.offline.retry', 'Retry'),
      ...(p.viewOptions === 'toolbar' ? { viewMenu: true } : {}),
      ...(p.rowHeight === undefined ? {} : { rowHeightDeclared: true }),
    }
    ctx.grids.push(grid)
    if (p.searchSourceId) {
      const input = find(
        ctx.pageRoot,
        (e) => e.tag === 'input' && getAttr(e, 'aria-controls') === p.searchSourceId
      )
      if (input) setAttr(input, 'onChange', `{{g.${gid}.onSearch}}`)
    }
    const menu = grid.viewMenu ? viewMenu(grid, ctx.t) : ''
    const toolbar = menu ? toolbarOf(ctx, p.dataSource?.system?.bindTo) : undefined
    if (toolbar !== undefined) {
      const pushed = toolbar.children.some(
        (c) => c.kind === 'el' && /(^|[\s:])ml-auto(\s|$)/.test(getAttr(c, 'class') ?? '')
      )
      insertAt(
        toolbar,
        toolbar.children.length,
        fragment(
          `<div data-slot="data-table-toolbar-view-options" class="${pushed ? 'flex items-center' : 'ml-auto flex items-center'}">${menu}</div>`
        )
      )
    }
    redrawn(g)
    insertAt(
      g,
      g.children.length,
      fragment(gridMarkup(grid, paged, p.ariaLabel ?? 'Data', toolbar === undefined ? menu : ''))
    )
  }
}
