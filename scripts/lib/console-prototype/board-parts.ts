/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `board.ts` records about a board, the JSON helpers it reads the export's
 * island props with, and the board-level chrome every prototype board gains
 * (scrim, confirmation, toast, the prototype bar). Split from `board.ts` along
 * the seam between FINDING things on a board and the fixed markup it appends.
 */

import { decode, esc, find, getAttr, type El } from './html'
import { ICON } from './routes'

/**
 * An island's props, as parsed off `data-island-props`: untyped JSON whose shape
 * belongs to each island in `src/presentation/islands/`. The transform reads it
 * defensively (every access optional-chained, every value defaulted), so one
 * loose alias stands for it rather than a restated copy of forty prop types.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped island-props JSON, read defensively; see above
export type Loose = any

export interface Grid {
  id: string
  /** The grid's accessible name (its `ariaLabel`), which keys its own column samples. */
  label: string
  cols: {
    label: string
    field: string
    /** `styled` paints the cell with its `cellStyle` classes; `badge` is a sample status's dot. */
    kind: 'text' | 'badge' | 'styled' | 'actions'
    align?: string
    sortable: boolean
    values?: [string, string][]
    cellStyle?: unknown[]
    /** Hidden until the reader shows it from the View menu (`visible: 'hidden'`). */
    hidden?: boolean
    width?: number
    minWidth?: number
    truncate?: boolean
    capability?: string
    actions?: Action[]
  }[]
  rowClick?: { kind: 'link'; href: string } | { kind: 'sheet'; sheet: string }
  pageSize: number
  total: number
  rows: { raw: Record<string, string>; cells: string[]; tones: string[]; classes?: string[] }[]
  empty: string
  noMatch: string
  error: string
  retry: string
  /** Whether the grid draws the View menu (`viewOptions: toolbar`). */
  viewMenu?: boolean
  /** Whether the grid declares its row height, which the View menu then does not offer. */
  rowHeightDeclared?: boolean
}
export interface Action {
  label: string
  kind: 'link' | 'confirm' | 'toast' | 'none'
  href?: string
  confirm?: Confirm
  toast?: string
  destructive: boolean
  write: boolean
  when?: { field: string; eq: unknown }
}
export interface Confirm {
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  destructive: boolean
  inputLabel?: string
  toast?: string
}
export interface Cfg {
  page: string
  shell: boolean
  views: string[]
  flags: { pl: boolean; pe: boolean; px: boolean }
  coll: { id: string; open: boolean }[]
  tabs: { id: string; items: string[]; def: string }[]
  overlays: string[]
  grids: Grid[]
  buttons: (
    | { kind: 'confirm'; confirm: Confirm }
    | { kind: 'toast'; toast: string }
    | { kind: 'close-toast'; overlay: string; toast?: string }
  )[]
  cmd: { title: string; href: string; group: string }[]
  cmdEmpty: string
  sheets: Record<string, { titles: string[]; fields: string[][] }>
  /** Each gated node's `view|role` contexts that show it (`gates.ts`). */
  gates: { id: string; show: readonly string[] }[]
  /** The samples the page can be drawn on (`PAGE_VARIANTS`), offered in the prototype bar. */
  variants?: { label: string; options: { key: string; label: string }[] }
}

export const findFirst = (root: El, tag: string) => find(root, (e) => e.tag === tag)
export const attrJson = (el: El, name: string): Loose => {
  const raw = getAttr(el, name)
  if (raw === undefined) return undefined
  try {
    return JSON.parse(decode(raw))
  } catch {
    return undefined
  }
}
export const fill = (s: string, vars: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m)

/** An overlay or tab id as a hole-safe key. */
export const key = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '_')

/**
 * A dialog whose body its island receives as markup (`childrenHtml`, the
 * keyboard shortcuts), as a modal at the board's root: its title and
 * description, that body, Cancel and the close control.
 */
export const markupDialog = (p: Loose, id: string): string =>
  `<div class="proto-modal" data-proto-overlay="${esc(id)}" data-open="{{ov.${key(id)}}}" role="dialog" aria-modal="true" aria-label="${esc(p.title ?? '')}"><button type="button" class="proto-modal-scrim" aria-label="${esc(p.closeLabel ?? 'Close')}" onClick="{{op.close}}"></button><div class="proto-dialog"><div class="proto-dialog-header"><h2 class="proto-dialog-title">${esc(p.title ?? '')}</h2>${p.description ? `<p class="proto-dialog-description">${esc(p.description)}</p>` : ''}</div><div class="proto-dialog-body">${p.childrenHtml}</div><div class="proto-dialog-footer"><button type="button" class="proto-btn" data-variant="outline" onClick="{{op.close}}">${esc(p.cancelLabel ?? 'Cancel')}</button></div><button type="button" class="proto-btn" data-variant="ghost" data-size="icon-sm" aria-label="${esc(p.closeLabel ?? 'Close')}" onClick="{{op.close}}" style="position:absolute;top:0.5rem;right:0.5rem">${ICON.x}</button></div></div>`

/**
 * One item of the account menu, doing what live's item does: a page opens its
 * board (`linkOf`), a dialog opens over the board, a theme item sets the
 * theme, signing out leads to the sign-in board; a heading and a separator
 * are drawn as such.
 */
export const accountMenuItem = (
  it: Loose,
  icon: string,
  linkOf: (path: string) => string | undefined
): string => {
  if (it.separator) return '<div class="proto-menu-sep" role="separator"></div>'
  if (it.heading) return `<div class="proto-menu-label">${esc(it.label)}</div>`
  const action = it.action ?? {}
  const variant = it.variant === 'destructive' ? ' data-variant="destructive"' : ''
  const inner = `${icon}<span>${esc(it.label)}</span>`
  const run = (hole: string) =>
    `<button type="button" class="proto-menu-item" role="menuitem"${variant} onClick="{{${hole}}}">${inner}</button>`
  if (action.action === 'openDialog' && typeof action.component === 'string')
    return run(`op.${key(action.component)}`)
  if (action.type === 'theme' && /^(light|dark|system)$/.test(action.value))
    return run(`th.${action.value}`)
  const path: string | undefined =
    action.type === 'navigate' ? action.path : action.onSuccess?.navigate
  const href = (path?.startsWith('/') ? linkOf(path) : undefined) ?? '#'
  const tab = action.openInNewTab ? ' target="_blank" rel="noopener noreferrer"' : ''
  return `<a class="proto-menu-item" role="menuitem" href="${href}"${tab}${variant}>${inner}</a>`
}

/** A confirmation, from an island's `confirm` props. */
export const confirmOf = (c: Loose, fallbackToast?: string, destructive = false): Confirm => ({
  title: c.title ?? 'Are you sure?',
  message: c.message ?? '',
  confirmLabel: c.confirmLabel ?? 'Confirm',
  cancelLabel: c.cancelLabel ?? 'Cancel',
  destructive,
  inputLabel: c.input?.label,
  toast: fallbackToast,
})

export const VIEW_LABELS: Record<string, string> = {
  loaded: 'Loaded',
  loading: 'Loading',
  empty: 'Empty',
  error: 'Error',
  offline: 'Offline',
  forbidden: '404 (no access)',
  undeclared: 'Not declared',
}

/** The roles a shell board is shown as, by the words the prototype bar offers them under. */
export const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  readonly: 'Admin (read-only)',
  member: 'Member',
  viewer: 'Viewer',
}

const seg = (label: string, options: readonly (readonly [string, string])[]): string =>
  `<div class="proto-bar-group" data-label="${label}" role="group" aria-label="${label}"><div class="proto-seg">${options
    .map(
      ([v, l]) =>
        `<input type="button" value="${l}" aria-pressed="{{bar.p_${v}}}" onClick="{{bar.s_${v}}}">`
    )
    .join('')}</div></div>`

/** The board-level overlays every board gains: scrim, confirmation, toast and the prototype bar. */
export const boardChrome = (
  views: readonly string[],
  shell: boolean,
  variants?: Cfg['variants']
): string => {
  const confirm = `<div class="proto-modal" data-proto-overlay="confirm" data-open="{{cf.open}}" role="alertdialog" aria-modal="true" aria-label="{{cf.title}}"><div class="proto-dialog"><div class="proto-dialog-header"><h2 class="proto-dialog-title">{{cf.title}}</h2><p class="proto-dialog-description">{{cf.message}}</p></div><sc-if value="{{cf.hasInput}}" hint-placeholder-val="{{false}}"><label class="proto-field"><span>{{cf.inputLabel}}</span><input class="proto-input" type="text"></label></sc-if><div class="proto-dialog-footer"><button type="button" class="proto-btn" data-variant="outline" onClick="{{cf.cancel}}">{{cf.cancelLabel}}</button><button type="button" class="proto-btn" data-variant="{{cf.variant}}" onClick="{{cf.ok}}">{{cf.confirmLabel}}</button></div></div></div>`
  const toast = `<div class="proto-toast" role="status" aria-live="polite">${ICON.check}<span>{{toast}}</span></div>`
  const bar = `<div class="proto-bar"><div class="proto-bar-panel" role="region" aria-label="Prototype controls">${seg(
    'State',
    views.map((v) => [v, VIEW_LABELS[v] as string] as const)
  )}${seg('Theme', [
    ['light', 'Light'],
    ['dark', 'Dark'],
  ])}${
    shell
      ? seg('Role', [
          ['admin', 'Admin'],
          ['readonly', 'Admin (read-only)'],
          ['member', 'Member'],
          ['viewer', 'Viewer'],
        ])
      : ''
  }${
    variants === undefined
      ? ''
      : seg(
          variants.label,
          variants.options.map((o) => [`v_${o.key}`, o.label] as const)
        )
  }</div><input type="button" class="proto-bar-toggle" value="Prototype" aria-expanded="{{bar.open}}" onClick="{{bar.toggle}}"></div>`
  return `<button type="button" class="proto-scrim" aria-label="Close" onClick="{{op.close}}"></button>${confirm}${toast}${bar}`
}
