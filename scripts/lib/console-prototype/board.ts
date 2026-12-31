/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One board of the operator console's interactive prototype, built from the
 * board the page export drew (`adapters/claude-design/canvas/<page>/<Page>.dc.html`).
 *
 * THE ONE RULE: every node the export stamped (`data-kit`, `data-sovrium-id`,
 * the root's export stamp) stays exactly as exported — same type, same order,
 * same inline `style`, same literal copy. The prototype only ADDS: unstamped
 * markup, event and state attributes (`onClick`, `data-open`, `data-proto-*`,
 * `aria-*`), and removes `disabled`/`hidden` from unstamped controls. The one
 * text it rewrites is text the import never reads back — a bound value the
 * export drew as its field name (`states.ts`) — so
 * `sovrium design-system import <prototype>/project --pages --dry-run` reads the
 * prototype back as the export it came from.
 *
 * Pure over its inputs: the board's text and a {@link BoardContext}. Reading and
 * writing files is `build.ts`'s.
 */

import {
  attrJson,
  boardChrome,
  accountMenuItem,
  confirmOf,
  markupDialog,
  ROLE_LABELS,
  VIEW_LABELS,
  findFirst,
  key,
  type Cfg,
  type Loose,
} from './board-parts'
import { applyGates, markSampleHides, type MappedNode } from './gates'
import { drawGrids } from './grid'
import { drawToolbarIslands } from './grid-toolbar'
import {
  append,
  decode,
  delAttr,
  elChildren,
  esc,
  find,
  findAll,
  fragment,
  getAttr,
  hasAttr,
  insertAfter,
  parse,
  remove,
  serialize,
  setAttr,
  textOf,
  unstampedClone,
  wrap,
  type El,
} from './html'
import {
  drawDrawers,
  drawGraphIslands,
  drawKpis,
  drawNavChildren,
  drawOtherIslands,
} from './islands'
import { logic } from './logic'
import { drawRows } from './repeaters'
import { drawReportLinks } from './report'
import { ICON, PAGE_EMPTY, iconNodeSvg, matchRoute } from './routes'
import { INDEX_CHILD, PAGE_RECORDS, PAGE_VARIANTS, sampleValue } from './samples'
import {
  drawPageStates,
  drawPublicNotFound,
  drawRecordFailure,
  fillSampleText,
  markDataRegion,
  pageHeaderOf,
} from './states'

/** What every board of one canvas shares. */
export interface BoardContext {
  /** Each page's board path (`<page>/<Page>.dc.html`), from the canvas index. */
  readonly boardOfPage: ReadonlyMap<string, string>
  /** The console's own copy, flattened from `src/admin/config/i18n`. */
  readonly strings: Readonly<Record<string, string>>
  /**
   * What a member or a viewer is shown on any console address: the app's own
   * public 404, chromeless, with the ways on a signed-in caller is offered
   * (`rows-render.ts`). Absent, the board draws no such view.
   */
  readonly publicNotFound?: string
  /** The command palette's props, read off the first shell board (identical on all). */
  readonly command: { props: Loose }
  /** Each page's nodes from `pages/node-map.json` (their visibility rules and provenance). */
  readonly nodeMap?: ReadonlyMap<string, readonly MappedNode[]>
  /** The app's templates (`app.components`), whose own gated nodes carry no id. */
  readonly templates?: readonly Loose[]
  /** Each page's declared `query` properties at their defaults. */
  readonly queries?: ReadonlyMap<string, Readonly<Record<string, string>>>
  /** The rows the engine drew in each empty row box, by its stamped id (`rows-render.ts`). */
  readonly rows?: ReadonlyMap<string, string>
  /** The `format` each bound field is printed through (`$record.uptimeMs` → duration), by field. */
  readonly formats?: ReadonlyMap<string, string>
}

/** The islands that read data and draw their own read failure (`islands.ts`, `grid.ts`). */
const DATA_ISLANDS: ReadonlySet<string> = new Set([
  'table',
  'kpi',
  'list',
  'chart',
  'gallery',
  'api-key-manager',
  'admin-agent-conversations',
])

/** Whether an element sits in the rows the engine drew in a row box (`repeaters.ts`). */
const inRows = (el: El): boolean => {
  for (let up = el.parent; up; up = up.parent) if (hasAttr(up, 'data-proto-row')) return true
  return false
}

/** The page a board draws: the first segment of its path. */
export const pageOfBoard = (board: string): string => board.split('/')[0] as string

const surfaceOf = (doc: El) => find(doc, (e) => getAttr(e, 'id') === 'admin-surface-content')

/** One built board: its HTML, what was found on it, and anything left as exported. */
export interface BuiltBoard {
  readonly html: string
  readonly cfg: Cfg
  readonly notes: string[]
}

const COMMAND = (h: Loose, p: Loose, cfg: Cfg, pagesLabel: string, quick: string) =>
  `<div class="proto-modal" data-proto-overlay="cmd" data-open="{{ov.cmd}}" role="dialog" aria-modal="true" aria-label="${esc(h.title ?? 'Command palette')}"><button type="button" class="proto-modal-scrim" aria-label="Close" onClick="{{op.close}}"></button><div class="proto-dialog proto-command"><div class="proto-command-input">${ICON.search}<input type="text" aria-label="${esc(h.commandLabel ?? 'Search commands')}" placeholder="${esc(h.commandPlaceholder ?? 'Type a command or search…')}" onChange="{{cmd.onQuery}}" value="{{cmd.q}}"></div><div class="proto-command-list" role="listbox"><sc-if value="{{cmd.hasPages}}" hint-placeholder-val="{{true}}"><div class="proto-menu-label">${esc(pagesLabel)}</div><sc-for list="{{cmd.items}}" as="it" hint-placeholder-count="6"><a class="proto-menu-item" role="option" href="{{it.href}}">${ICON.file}<span>{{it.title}}</span></a></sc-for></sc-if><sc-if value="{{cmd.none}}" hint-placeholder-val="{{false}}"><div class="proto-command-empty">${esc(cfg.cmdEmpty)}</div></sc-if><div class="proto-menu-sep"></div><div class="proto-menu-label">${esc(quick)}</div><button type="button" class="proto-menu-item" onClick="{{th.toggleClose}}">${ICON.moon}<span>${esc(p.strings?.toggleDarkMode ?? 'Toggle dark mode')}</span></button></div></div></div>`

/** Build one board from its exported text. */
export function buildBoard(ctx: BoardContext, board: string, src: string): BuiltBoard {
  const page = pageOfBoard(board)
  const notes: string[] = []
  const doc = parse(src)
  const t = (k: string, fallback: string): string => ctx.strings[k] ?? fallback
  const relHref = (toPage: string): string | undefined => {
    const to = ctx.boardOfPage.get(INDEX_CHILD[toPage] ?? toPage)
    return to === undefined || to === board ? undefined : `../${to}`
  }
  const xdc = findFirst(doc, 'x-dc') as El
  const pageRoot = find(xdc, (e) => hasAttr(e, 'data-sovrium-page')) as El
  // The board's first DRAWN top-level component: `components/0` is not always
  // drawn — a query-gated page (`/reset-password` without a token) exports only
  // the variant its default query shows, which may be a later index.
  const topPrefix = `${page}:/components/`
  const isTop = (sid: string | undefined): boolean =>
    sid !== undefined && sid.startsWith(topPrefix) && /^\d+$/.test(sid.slice(topPrefix.length))
  const top = find(pageRoot, (e) => isTop(getAttr(e, 'data-sovrium-id')))
  if (top === undefined) throw new Error(`${board}: no top-level component is drawn on the board`)
  const surface = surfaceOf(pageRoot)
  const shell = surface !== undefined
  const index = INDEX_CHILD[page] !== undefined
  let uid = 0
  const id = (p: string) => `${p}${uid++}`
  const cfg: Cfg = {
    page,
    shell,
    views: ['loaded'],
    flags: { pl: false, pe: false, px: false },
    coll: [],
    tabs: [],
    overlays: [],
    grids: [],
    buttons: [],
    cmd: [],
    cmdEmpty: '',
    sheets: {},
    gates: [],
  }
  const overlay = (name: string) => {
    if (!cfg.overlays.includes(name)) cfg.overlays.push(name)
    return name
  }

  // ── 0. row boxes: what the engine draws in each box the export left empty
  drawRows(pageRoot, ctx.rows ?? new Map(), (path) => {
    const to = matchRoute(path)
    return to === undefined ? undefined : relHref(to)
  })

  // ── 1. links: an in-app link opens the board of the page it names ─────
  for (const a of findAll(pageRoot, (e) => e.tag === 'a')) {
    const target = getAttr(a, 'data-sovrium-page')
    const rel = target && relHref(decode(target))
    if (rel) setAttr(a, 'href', rel)
  }

  // ── 2. collapsibles: a sidebar group is open when it holds this page ───
  for (const c of findAll(pageRoot, (e) => getAttr(e, 'data-slot') === 'collapsible')) {
    const trigger = find(c, (e) => getAttr(e, 'data-slot') === 'collapsible-trigger')
    if (!trigger) continue
    const k = id('c')
    const holdsPage = find(c, (e) => getAttr(e, 'aria-current') === 'page') !== undefined
    cfg.coll.push({
      id: k,
      open: hasAttr(c, 'data-sidebar-collapsible')
        ? holdsPage
        : getAttr(c, 'data-state') === 'open',
    })
    setAttr(c, 'data-state', `{{c.${k}.s}}`)
    delAttr(trigger, 'disabled')
    setAttr(trigger, 'aria-expanded', `{{c.${k}.e}}`)
    setAttr(trigger, 'onClick', `{{c.${k}.t}}`)
    const content = getAttr(trigger, 'aria-controls')
    const panel = content && find(pageRoot, (e) => getAttr(e, 'id') === content)
    if (panel && hasAttr(panel, 'hidden')) {
      delAttr(panel, 'hidden')
      setAttr(panel, 'data-state', `{{c.${k}.s}}`)
    }
    for (const chev of findAll(trigger, (e) => e.tag === 'svg'))
      setAttr(chev, 'data-state', `{{c.${k}.s}}`)
  }

  // ── 3. sidebar fold, phone drawer, theme toggle, command menu, account ─
  const sidebar = find(pageRoot, (e) => getAttr(e, 'data-slot') === 'sidebar')
  if (sidebar) {
    setAttr(sidebar, 'data-state', '{{sb.state}}')
    setAttr(sidebar, 'data-collapsible', '{{sb.collapsible}}')
    for (const tr of findAll(
      pageRoot,
      (e) => getAttr(e, 'data-sidebar') === 'trigger' || getAttr(e, 'data-sidebar') === 'rail'
    )) {
      delAttr(tr, 'disabled')
      setAttr(tr, 'onClick', '{{sb.toggle}}')
      if (getAttr(tr, 'data-sidebar') === 'trigger') setAttr(tr, 'aria-expanded', '{{sb.e}}')
    }
    for (const tr of findAll(pageRoot, (e) => hasAttr(e, 'data-sidebar-drawer-trigger'))) {
      overlay('nav')
      delAttr(tr, 'disabled')
      setAttr(tr, 'onClick', '{{op.nav}}')
      setAttr(tr, 'aria-expanded', '{{ov.nav}}')
    }
    // the open drawer's own close button, top right, as live's drawer panel draws it
    const close = find(pageRoot, (e) => hasAttr(e, 'data-sidebar-drawer-close'))
    if (close && cfg.overlays.includes('nav')) {
      const copy = unstampedClone(close) as El
      delAttr(copy, 'disabled')
      delAttr(copy, 'data-sidebar-drawer-close')
      setAttr(copy, 'data-proto-drawer-close', '')
      setAttr(copy, 'onClick', '{{op.close}}')
      append(sidebar, [copy])
    }
  }
  for (const b of findAll(pageRoot, (e) => hasAttr(e, 'data-theme-toggle'))) {
    delAttr(b, 'disabled')
    setAttr(b, 'onClick', '{{th.toggle}}')
  }
  const cmdIsland = find(pageRoot, (e) => getAttr(e, 'data-island') === 'command')
  if (cmdIsland) {
    ctx.command.props ??= attrJson(cmdIsland, 'data-island-props')
    const p = attrJson(cmdIsland, 'data-island-props') ?? {}
    overlay('cmd')
    for (const b of findAll(pageRoot, (e) => hasAttr(e, 'data-command-palette-trigger'))) {
      delAttr(b, 'disabled')
      setAttr(b, 'onClick', '{{op.cmd}}')
      setAttr(b, 'aria-haspopup', 'dialog')
      setAttr(b, 'aria-expanded', '{{ov.cmd}}')
    }
    const pagesLabel = p.strings?.pages ?? 'Pages'
    for (const pg of p.pages ?? [])
      cfg.cmd.push({ title: pg.title, href: relHref(pg.name) ?? '#', group: pagesLabel })
    cfg.cmdEmpty = p.hints?.empty ?? 'No results found.'
    // at the board's root: inside the island's hidden host it could never show
    append(
      top,
      fragment(
        COMMAND(p.hints ?? {}, p, cfg, pagesLabel, p.strings?.quickActions ?? 'Quick actions')
      )
    )
  }
  const acct = find(pageRoot, (e) => getAttr(e, 'data-island') === 'dropdown-menu')
  if (acct) {
    const p = attrJson(acct, 'data-island-props') ?? {}
    const trigger = find(acct, (e) => e.tag === 'button')
    if (trigger) {
      delAttr(trigger, 'disabled')
      overlay('acct')
      setAttr(trigger, 'onClick', '{{op.acct}}')
      setAttr(trigger, 'aria-haspopup', 'menu')
      setAttr(trigger, 'aria-expanded', '{{ov.acct}}')
    }
    setAttr(acct, 'style', 'position:relative')
    const items = (p.menuItems ?? []).map((it: Loose) =>
      accountMenuItem(it, iconNodeSvg(it.iconNode), (path) => {
        const target = matchRoute(path)
        return target === undefined ? undefined : relHref(target)
      })
    )
    append(
      acct,
      fragment(
        `<div class="proto-popover" data-proto-overlay="acct" data-open="{{ov.acct}}" role="menu" aria-label="${esc(p.triggerLabel ?? 'Account')}" style="left:0;right:0;bottom:100%;margin-bottom:0.25rem">${items.join('')}</div>`
      )
    )
  }

  // ── 4. tabs: each trigger shows the panel it controls ──────────────────
  for (const tabs of findAll(pageRoot, (e) => getAttr(e, 'data-island') === 'tabs')) {
    const triggers = findAll(tabs, (e) => getAttr(e, 'role') === 'tab')
    if (triggers.length < 2) continue
    const k = id('t')
    const items = triggers.map((tr) => getAttr(tr, 'aria-controls') ?? '')
    const def =
      items[triggers.findIndex((tr) => getAttr(tr, 'aria-selected') === 'true')] ?? items[0]
    const panels = items.map((pid) => find(tabs, (e) => getAttr(e, 'id') === pid))
    if (panels.some((panel) => panel === undefined)) {
      notes.push(`tabs ${items.join(',')}: panels not all drawn`)
      continue
    }
    cfg.tabs.push({ id: k, items: items.map(key), def: key(def as string) })
    items.forEach((pid, i) => {
      const panel = panels[i] as El
      delAttr(panel, 'hidden')
      setAttr(panel, 'data-proto-panel', `${k}:${pid}`)
      setAttr(panel, 'data-active', `{{tb.${k}.${key(pid)}.a}}`)
      const trig = triggers[i] as El
      setAttr(trig, 'data-proto-tab', '')
      setAttr(trig, 'aria-selected', `{{tb.${k}.${key(pid)}.a}}`)
      setAttr(trig, 'data-active', `{{tb.${k}.${key(pid)}.a}}`)
      setAttr(trig, 'onClick', `{{tb.${k}.${key(pid)}.go}}`)
    })
  }

  // ── 5. dialogs opened by a button (data-click-modal) ───────────────────
  const writeDialogs = new Set<string>()
  for (const d of findAll(pageRoot, (e) => getAttr(e, 'data-island') === 'dialog')) {
    const p = attrJson(d, 'data-island-props') ?? {}
    const did = p.id as string
    if (!did) continue
    overlay(did)
    setAttr(d, 'data-proto-dialog', did)
    setAttr(d, 'data-open', `{{ov.${key(did)}}}`)
    const box = elChildren(d).find((c) => getAttr(c, 'role') === 'dialog')
    const holder = elChildren(d).find((c) => hasAttr(c, 'hidden'))
    // a dialog whose body the island receives as markup (`childrenHtml`), drawn at the board's
    // root: the island sits inside a template whose drawing an import compares, so it stays as is
    if (!holder && typeof p.childrenHtml === 'string') {
      append(top, fragment(markupDialog(p, did)))
      continue
    }
    if (!box || !holder) {
      notes.push(`dialog ${did}: unexpected shape`)
      continue
    }
    setAttr(box, 'class', 'proto-dialog')
    for (const c of [...box.children]) remove(c) // the island's "Loading…" placeholder (unstamped)
    append(
      box,
      fragment(
        `<div class="proto-dialog-header"><h2 class="proto-dialog-title">${esc(p.title ?? '')}</h2>${p.description ? `<p class="proto-dialog-description">${esc(p.description)}</p>` : ''}</div>`
      )
    )
    remove(holder)
    delAttr(holder, 'hidden')
    append(box, [holder])
    const form = find(holder, (e) => e.tag === 'form')
    if (form) writeDialogs.add(did)
    const submit = form && find(form, (e) => e.tag === 'button' && getAttr(e, 'type') === 'submit')
    const endpoint = form && attrJson(form, 'data-endpoint-config')
    if (submit) {
      delAttr(submit, 'disabled')
      setAttr(submit, 'type', 'button')
      cfg.buttons.push({ kind: 'close-toast', overlay: did, toast: endpoint?.onSuccess?.message })
      setAttr(submit, 'onClick', `{{bt.b${cfg.buttons.length - 1}}}`)
      remove(submit)
    }
    append(
      box,
      fragment(
        `<div class="proto-dialog-footer"><button type="button" class="proto-btn" data-variant="outline" onClick="{{op.close}}">${esc(p.cancelLabel ?? 'Cancel')}</button></div>`
      )
    )
    if (submit)
      append(find(box, (e) => getAttr(e, 'class') === 'proto-dialog-footer') as El, [submit])
    append(
      box,
      fragment(
        `<button type="button" class="proto-btn" data-variant="ghost" data-size="icon-sm" aria-label="${esc(p.closeLabel ?? 'Close')}" onClick="{{op.close}}" style="position:absolute;top:0.5rem;right:0.5rem">${ICON.x}</button>`
      )
    )
    setAttr(box, 'style', 'position:fixed')
  }

  // ── 6. visibility: one branch per state (before the sample text fills
  //       the `[field]` names template gates are found by) ────────────────
  const gated = applyGates({
    pageRoot,
    page,
    nodes: ctx.nodeMap?.get(page) ?? [],
    templates: ctx.templates ?? [],
    strings: ctx.strings,
    query: ctx.queries?.get(page) ?? {},
  })
  cfg.gates = gated.gates
  const variants = PAGE_VARIANTS[page]
  if (variants)
    cfg.variants = {
      label: variants.label,
      options: variants.options.map((o) => ({ key: o.key, label: o.label })),
    }
  if (variants) markSampleHides(pageRoot, variants.options)
  notes.push(...gated.notes)

  // ── 7. record drawers, and the buttons that open an overlay ────────────
  const islandCtx = {
    pageRoot,
    page,
    board,
    relHref,
    t,
    grids: cfg.grids,
    sheetIds: new Set<string>(),
    notes,
    id,
  }
  const sheetIds = new Set<string>()
  const sheetFields = drawDrawers(islandCtx, top, overlay, sheetIds)
  const withSheets = { ...islandCtx, sheetIds }
  for (const b of findAll(pageRoot, (e) => hasAttr(e, 'data-click-modal'))) {
    const target = decode(getAttr(b, 'data-click-modal') as string)
    if (!cfg.overlays.includes(target)) {
      notes.push(`button opens ${target}: no such overlay drawn`)
      continue
    }
    delAttr(b, 'disabled')
    setAttr(b, 'onClick', `{{op.${key(target)}}}`)
    setAttr(b, 'aria-haspopup', 'dialog')
    if (writeDialogs.has(target) || sheetIds.has(target)) setAttr(b, 'data-proto-write', '')
  }

  // ── 8. action buttons: destructive confirmations and fetch actions ─────
  for (const b of findAll(
    pageRoot,
    (e) =>
      e.tag === 'button' && (hasAttr(e, 'data-confirm-config') || hasAttr(e, 'data-action-config'))
  )) {
    const action = attrJson(b, 'data-action-config') ?? {}
    const toast: string | undefined = action.onSuccess?.message
    const conf = attrJson(b, 'data-confirm-config')
    delAttr(b, 'disabled')
    if (conf)
      cfg.buttons.push({
        kind: 'confirm',
        confirm: confirmOf(conf, toast, getAttr(b, 'data-variant') === 'destructive'),
      })
    else if (toast) cfg.buttons.push({ kind: 'toast', toast })
    else continue
    setAttr(b, 'onClick', `{{bt.b${cfg.buttons.length - 1}}}`)
    if (conf || /^(POST|PUT|PATCH|DELETE)$/i.test(action.method ?? ''))
      setAttr(b, 'data-proto-write', '')
  }

  // ── 9. data islands: sample data over the export's empty drawing ───────
  drawGrids(withSheets)
  drawToolbarIslands(pageRoot, t)
  drawKpis(withSheets)
  drawOtherIslands(withSheets)
  drawGraphIslands(withSheets)
  drawReportLinks(pageRoot, String(PAGE_RECORDS[page]?.['id'] ?? 'run_4821'))
  drawNavChildren(withSheets, cfg.coll)
  for (const [sid, fields] of Object.entries(sheetFields)) {
    const grid = cfg.grids.find((g) => g.rowClick?.kind === 'sheet' && g.rowClick.sheet === sid)
    const rows = grid?.rows.length ?? 3
    cfg.sheets[sid] = {
      titles: Array.from(
        { length: rows },
        (_, r) => grid?.rows[r]?.cells[0] || sampleValue('name', r, page)
      ),
      fields: Array.from({ length: rows }, (_, r) =>
        fields.map((f) => grid?.rows[r]?.raw[f] ?? sampleValue(f, r, page))
      ),
    }
  }

  // ── 10. auth flows: a submit moves the prototype on ─────────────────────
  for (const af of findAll(pageRoot, (e) => getAttr(e, 'data-island') === 'auth-form')) {
    const p = attrJson(af, 'data-island-props') ?? {}
    const submit = find(af, (e) => e.tag === 'button' && getAttr(e, 'type') === 'submit')
    if (!submit) continue
    const redirect = p.redirectUrl ? matchRoute(p.redirectUrl) : undefined
    const href = redirect ? relHref(redirect) : undefined
    if (p.pendingLabel) {
      const pending = unstampedClone(submit) as El
      setAttr(pending, 'disabled', null)
      setAttr(pending, 'data-proto-pending', '')
      pending.children = fragment(esc(p.pendingLabel))
      insertAfter(submit, [pending])
      if (!cfg.views.includes('loading')) cfg.views.push('loading')
    }
    delAttr(submit, 'disabled')
    setAttr(submit, 'data-proto-submit', '')
    if (href) {
      submit.tag = 'a'
      submit.raw = undefined
      delAttr(submit, 'type')
      setAttr(submit, 'href', href)
      setAttr(submit, 'role', 'button')
    } else if (p.successToast?.message) {
      cfg.buttons.push({ kind: 'toast', toast: p.successToast.message })
      setAttr(submit, 'type', 'button')
      setAttr(submit, 'onClick', `{{bt.b${cfg.buttons.length - 1}}}`)
    }
    for (const f of p.fields ?? []) {
      if (!f.rule || !f.errorId) continue
      const slot = find(af, (e) => getAttr(e, 'id') === f.errorId)
      if (!slot) continue
      setAttr(slot, 'data-proto-field-error', '')
      slot.children = fragment(esc(f.rule))
      for (const c of slot.children) c.parent = slot
      if (!cfg.views.includes('error')) cfg.views.push('error')
    }
  }
  if (
    !shell &&
    gated.gates.some((g) => g.show.includes('error|admin') !== g.show.includes('loaded|admin'))
  )
    if (!cfg.views.includes('error')) cfg.views.push('error')

  // ── 11. the content area: its states keep the page header ─────────────
  if (shell && page !== 'dashboard-not-found') {
    const content = elChildren(surface).find((c) => c.tag !== 'header') as El
    const header = pageHeaderOf(content)
    setAttr(content, 'data-proto', 'content')
    markDataRegion(content, header)
    const label = (() => {
      const h1 = find(content, (e) => e.tag === 'h1')
      const txt = h1 ? decode(textOf(h1)).trim() : ''
      return txt && !/^\[|^1$/.test(txt)
        ? txt
        : ((ctx.command.props?.pages ?? []).find((x: Loose) => x.name === page)?.title ??
            'This page')
    })()
    // a data island draws its own read failure; a page whose data is rows or its record draws the page's
    // (an island inside a row box is part of that box's rows, and fails with the page)
    const hasIslands =
      findAll(pageRoot, (e) => DATA_ISLANDS.has(getAttr(e, 'data-island') ?? '') && !inRows(e))
        .length > 0
    const emptyGates = cfg.gates.some(
      (g) => g.show.includes('empty|admin') !== g.show.includes('loaded|admin')
    )
    const pe = PAGE_EMPTY[page]
    cfg.flags = { pl: true, pe: pe !== undefined, px: !hasIslands }
    drawPageStates({
      content,
      header,
      label,
      empty: pe
        ? (pe.map((k) => (k ? ctx.strings[k] : undefined)) as [string, string, string])
        : undefined,
      pageError: !hasIslands,
      t,
      retry: t('admin.offline.retry', 'Retry'),
    })
    drawRecordFailure(content, page, t)
    const shellHeader = elChildren(surface).find((c) => c.tag === 'header')
    if (ctx.publicNotFound !== undefined)
      drawPublicNotFound(top, ctx.publicNotFound, relHref('dashboard-login') ?? '#')
    const hasEmpty = pe !== undefined || hasIslands || emptyGates
    cfg.views = [
      ...(index ? [] : ['loaded']),
      'loading',
      ...(hasEmpty || index ? ['empty'] : []),
      'error',
      'offline',
      'forbidden',
      ...(gated.declares ? ['undeclared'] : []),
    ]
    if (index) cfg.views = ['empty', ...cfg.views.filter((v) => v !== 'empty')]
    // the read-only notice, where the console's header-end draws it
    const notice = t(
      'admin.shell.readOnly',
      'You can read, not change[ — your role is $session.roleLabel]'
    )
      .replace(/\[(.*?)\]/, '$1')
      .replace('$session.roleLabel', 'Admin (read-only)')
    if (shellHeader)
      insertAfter(
        shellHeader,
        fragment(
          `<div class="proto-readonly" data-proto-readonly-notice role="status">${ICON.lock}<span>${esc(notice)}</span></div>`
        )
      )
  }

  // ── 12. sample text in place of the field names bound values were drawn as
  fillSampleText(pageRoot, page, ctx.formats)

  // ── 13. board-level overlays: scrim, confirm, toast, the prototype bar ──
  append(top, fragment(boardChrome(cfg.views, shell, cfg.variants)))

  // ── 14. the wrapper, the stylesheet, the logic ─────────────────────────
  wrap(pageRoot, '<div class="{{rootClass}}">')
  const head = findFirst(doc, 'head') as El
  const cssLink = find(head, (e) => e.tag === 'link' && getAttr(e, 'href') === '../pages.css')
  if (cssLink) insertAfter(cssLink, fragment('\n<link rel="stylesheet" href="../proto.css">'))
  const script = find(doc, (e) => e.tag === 'script' && hasAttr(e, 'data-dc-script')) as El
  const preview = JSON.parse(decode(getAttr(script, 'data-props') ?? '{}')).$preview
  const props = {
    // the props panel offers each state and role by the words the bar uses, never by its key
    view: {
      editor: 'enum',
      options: cfg.views.map((v) => VIEW_LABELS[v] ?? v),
      default: VIEW_LABELS[cfg.views[0] as string] ?? cfg.views[0],
      section: 'Prototype',
    },
    theme: { editor: 'enum', options: ['light', 'dark'], default: 'light', section: 'Prototype' },
    ...(shell
      ? {
          role: {
            editor: 'enum',
            options: Object.values(ROLE_LABELS),
            default: ROLE_LABELS['admin'],
            section: 'Prototype',
          },
        }
      : {}),
    ...(cfg.variants
      ? {
          sample: {
            editor: 'enum',
            options: cfg.variants.options.map((o) => o.label),
            default: cfg.variants.options[0]?.label,
            section: 'Prototype',
          },
        }
      : {}),
    $preview: preview,
  }
  setAttr(script, 'data-props', JSON.stringify(props).replace(/&/g, '&amp;').replace(/'/g, '&#39;'))
  script.children = [{ kind: 'text', text: `\n${logic(cfg)}\n`, parent: script }]

  return { html: serialize(doc), cfg, notes }
}
