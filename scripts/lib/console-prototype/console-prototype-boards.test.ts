/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The prototype, built from the console's committed canvas, read the way a
 * reviewer reads it: one board at a time, in one state and one role. A board's
 * text in a view is what its own logic class and `proto.css` leave visible —
 * computed here by running the board's emitted logic, the same way the smoke
 * check does, and applying the stylesheet's visibility rules to the tree.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'bun:test'
import consoleApp from '@/admin/app'
import { PLATFORM_TYPE_LADDER } from '@/domain/models/app/design/inherited-tokens'
import {
  CONSOLE_APP_PATH,
  CONSOLE_DESIGN_ENGINE_VERSION,
  designCliCommand,
  exportEnv,
} from '../console-design-reference'
import { pageOfBoard, type BuiltBoard } from './board'
import { attrJson, type Loose } from './board-parts'
import { buildBoards, consoleStrings } from './build'
import { nodeMapOf } from './gates'
import { decode, findAll as findAllEls, getAttr, hasAttr, parse, type El, type Node } from './html'
import { sampleOf } from './samples'

const CANVAS = join(import.meta.dir, '..', '..', '..', 'src', 'admin', 'design', 'canvas')

// ─── reading a board in one view ─────────────────────────────────────────────

/** The values a board's logic answers in `view` as `role`, after `act` presses some of them. */
const valuesOf = (html: string, props: Record<string, string>, act?: (v: Loose) => void): Loose => {
  const code = /data-dc-script[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] as string
  class DCLogic {
    props: Record<string, unknown>
    state: Record<string, unknown> = {}
    constructor(p: Record<string, unknown>) {
      this.props = p
    }
    setState(update: unknown): void {
      const patch =
        typeof update === 'function' ? (update as (s: Loose) => Loose)(this.state) : update
      this.state = { ...this.state, ...(patch as object) }
    }
  }
  const Component = new Function('DCLogic', `${code}; return Component`)(DCLogic) as new (
    p: Record<string, unknown>
  ) => { renderVals: () => Loose }
  const instance = new Component({ theme: 'light', ...props })
  if (act) act(instance.renderVals())
  return instance.renderVals()
}

const lookup = (scope: Loose, hole: string): Loose =>
  hole.split('.').reduce<Loose>((v, k) => (v === undefined || v === null ? undefined : v[k]), scope)

const holeOf = (raw: string | undefined): string | undefined =>
  raw === undefined ? undefined : /^\{\{\s*([\w.$]+)\s*\}\}$/.exec(decode(raw))?.[1]

/** An attribute's value, its `{{hole}}` resolved against `scope`. */
const resolve = (scope: Loose, raw: string | undefined): string | undefined => {
  const hole = holeOf(raw)
  return hole === undefined ? raw : String(lookup(scope, hole))
}

/** A size as a board prints it (`41.6 MB`), in bytes. */
const bytes = (s: string): number => {
  const [n, unit] = s.split(' ')
  return Number(n) * ({ KB: 1e3, MB: 1e6, GB: 1e9 }[unit as string] ?? 1)
}

/** A rendered view of a board: its visible text, and the visible elements. */
interface View {
  readonly text: string
  readonly elements: readonly El[]
  readonly values: Loose
}

/** What a board shows in `view`, as `role`, after `act` (overlay presses and the like). */
const viewOf = (
  html: string,
  view: string,
  role = 'admin',
  act?: (v: Loose) => void,
  extra: Record<string, string> = {}
): View => {
  const values = valuesOf(html, { view, role, ...extra }, act)
  const rootClass: string = values.rootClass
  const shown = rootClass.match(/pv-(\w+)/)?.[1] as string
  const flag = (f: string) => rootClass.split(' ').includes(f)
  const elements: El[] = []
  const parts: string[] = []
  const hidden = (el: El, scope: Loose): boolean => {
    if (el.tag === 'script' || el.tag === 'style' || el.tag === 'svg') return true
    // a component instance (`<x-import>`) is rendered by the canvas runtime, which promises
    // nothing about the attributes on it: the prototype's state never hides one by itself
    if (el.tag.includes('-')) return false
    const cls = getAttr(el, 'class') ?? ''
    if (/\bproto-(bar|scrim|toast)\b/.test(cls)) return true
    if (hasAttr(el, 'data-proto-overlay') || hasAttr(el, 'data-proto-dialog'))
      if (resolve(scope, getAttr(el, 'data-open')) !== 'true') return true
    const when = getAttr(el, 'data-proto-when')
    if (when !== undefined && !when.split(' ').includes(shown === 'forbidden' ? 'loaded' : shown))
      return true
    if (resolve(scope, getAttr(el, 'data-proto-show')) === 'false') return true
    if (resolve(scope, getAttr(el, 'data-proto-col')) === 'hidden') return true
    if (resolve(scope, getAttr(el, 'data-proto-sample-hidden')) === 'true') return true
    const state = getAttr(el, 'data-proto-state')
    if (state !== undefined) {
      const on =
        (state === 'empty' && shown === 'empty' && flag('pe-page')) ||
        (state === 'error' && shown === 'error' && flag('px-page')) ||
        (state === 'forbidden' && shown === 'forbidden')
      if (!on) return true
    }
    if (
      hasAttr(el, 'data-proto-data') &&
      ((shown === 'empty' && flag('pe-page')) || (shown === 'error' && flag('px-page')))
    )
      return true
    if (
      shown === 'forbidden' &&
      (getAttr(el, 'data-proto') === 'content' || hasAttr(el, 'data-proto-trail'))
    )
      return true
    if (hasAttr(el, 'data-proto-data') && shown === 'forbidden') return true
    if (
      getAttr(el, 'data-slot') === 'empty' &&
      el.parent &&
      hasAttr(el.parent, 'data-proto-redrawn')
    )
      return true
    if (hasAttr(el, 'data-proto-panel') && resolve(scope, getAttr(el, 'data-active')) === 'false')
      return true
    if (hasAttr(el, 'data-proto-write') && role === 'readonly') return true
    if (hasAttr(el, 'data-proto-readonly-notice') && role !== 'readonly') return true
    if (hasAttr(el, 'data-proto-pending') && shown !== 'loading') return true
    if (hasAttr(el, 'data-proto-submit') && shown === 'loading') return true
    if (hasAttr(el, 'data-proto-field-error') && shown !== 'error') return true
    if (hasAttr(el, 'data-spa-offline-template') && shown !== 'offline') return true
    if (hasAttr(el, 'hidden') && !hasAttr(el, 'data-proto-panel')) return true
    return false
  }
  const visit = (node: Node, scope: Loose): void => {
    if (node.kind === 'text') {
      parts.push(
        decode(node.text).replace(/\{\{\s*([\w.$]+)\s*\}\}/g, (_m, h: string) =>
          String(lookup(scope, h) ?? '')
        )
      )
      return
    }
    if (hidden(node, scope)) return
    if (node.tag === 'sc-if') {
      if (resolve(scope, getAttr(node, 'value')) !== 'true') return
    }
    if (node.tag === 'sc-for') {
      const list = lookup(scope, holeOf(getAttr(node, 'list')) as string) ?? []
      const as = getAttr(node, 'as') as string
      for (const item of list as Loose[])
        for (const c of node.children) visit(c, { ...scope, [as]: item })
      return
    }
    elements.push(node)
    parts.push(' ')
    // a word the stylesheet draws from an attribute (`[data-proto-text]::before`)
    parts.push(decode(getAttr(node, 'data-proto-text') ?? ''))
    for (const c of node.children) visit(c, scope)
    parts.push(' ')
  }
  const root = parse(html)
  const xdc = root.children.length > 0 ? findX(root) : root
  visit(xdc, values)
  return { text: parts.join('').replace(/\s+/g, ' ').trim(), elements, values }
}

const findX = (root: El): El => {
  const stack: El[] = [root]
  while (stack.length > 0) {
    const el = stack.shift() as El
    if (el.tag === 'x-dc') return el
    stack.push(...el.children.filter((c): c is El => c.kind === 'el'))
  }
  return root
}

const textOfEl = (el: El): string =>
  (
    decode(getAttr(el, 'data-proto-text') ?? '') +
    el.children.map((c) => (c.kind === 'text' ? decode(c.text) : textOfEl(c))).join('')
  )
    .replace(/\s+/g, ' ')
    .trim()

/** The visible `h1` of a view, its text. */
const headingOf = (view: View): string | undefined => {
  const h1 = view.elements.find((e) => e.tag === 'h1')
  return h1 ? textOfEl(h1) : undefined
}

// ─── the built canvas ────────────────────────────────────────────────────────

let built: ReadonlyMap<string, BuiltBoard> = new Map()

const boardOf = (page: string): BuiltBoard => {
  const entry = [...built].find(([board]) => pageOfBoard(board) === page)
  if (!entry) throw new Error(`no board for ${page}`)
  return entry[1]
}
const htmlOf = (page: string): string => boardOf(page).html

/** Every sample cell of a board's grid, by the grid's accessible name. */
const cellsOf = (page: string, label: string): readonly string[] =>
  boardOf(page)
    .cfg.grids.filter((g) => g.label === label)
    .flatMap((g) => g.rows.flatMap((r) => r.cells))

/** The people the samples name, who are never a technology, a place or a setting. */
const PEOPLE = new Set(['Camille Martin', 'Jonas Weber', 'Inès Duarte'])

/** A KPI's loaded value on a board, by the label above it. */
const kpiOf = (page: string, label: string): string => {
  const text = viewOf(htmlOf(page), 'loaded').text
  // the last figure printed right after the label (it also names a tab, a card or a link)
  const figures = [...text.matchAll(/\d[\d.,%]*/g)].filter((m) =>
    text.slice(0, m.index).endsWith(`${label} `)
  )
  return figures.at(-1)?.[0] ?? ''
}

/** A figure as a board prints it, as a number. */
const num = (s: string): number => Number(s.replace(/[,%]/g, ''))

/** The visible elements that read as an alert naming a failure. */
const alerts = (view: View) =>
  view.elements.filter(
    (e) => getAttr(e, 'data-slot') === 'alert' || /\bproto-alert\b/.test(getAttr(e, 'class') ?? '')
  )

/** The Runs board's run history grid. */
const runs = () =>
  boardOf('dashboard-data-automations').cfg.grids.find((g) => g.label === 'Run history')

/**
 * The period filter inside the Runs board's Filters panel (DEC-1329). The panel
 * is the popover island's `childrenHtml`: the trigger is drawn, the panel is
 * markup the island receives, read here as live will draw it once opened.
 */
const periodFilterInRunsPanel = (): El => {
  const root = parse(htmlOf('dashboard-data-automations'))
  const filters = findAllEls(
    root,
    (e) =>
      getAttr(e, 'data-island') === 'popover' &&
      attrJson(e, 'data-island-props')?.triggerLabel === 'Filters'
  )
  expect(filters).toHaveLength(1)
  const panel = parse(String(attrJson(filters[0] as El, 'data-island-props')?.childrenHtml ?? ''))
  const pickers = findAllEls(panel, (e) => getAttr(e, 'data-island') === 'date-range-picker')
  expect(pickers).toHaveLength(1)
  // and only there: the page itself draws no second period filter
  expect(findAllEls(root, (e) => getAttr(e, 'data-island') === 'date-range-picker')).toEqual([])
  return pickers[0] as El
}

/** A board's heading, in its loaded view. */
const heading = (page: string): string | undefined => headingOf(viewOf(htmlOf(page), 'loaded'))

describe.skipIf(!existsSync(CANVAS))('the prototype built from the committed canvas', () => {
  beforeAll(async () => {
    built = (
      await buildBoards({
        canvas: CANVAS,
        strings: consoleStrings(),
        nodeMap: nodeMapOf(consoleApp),
      })
    ).boards
  }, 60_000)

  describe('samples (#381)', () => {
    test('no grid column and no bound value falls back to its name and a number', () => {
      const misses: string[] = []
      for (const [board, b] of built) {
        const page = pageOfBoard(board)
        for (const grid of b.cfg.grids)
          for (const col of grid.cols) {
            if (col.kind === 'actions' || (col.values?.length ?? 0) > 0) continue
            if (sampleOf(col.field, 0, page, grid.label).fallback)
              misses.push(`${page} grid "${grid.label}": ${col.field}`)
          }
        // every bound value the export drew as its field name, as `fillPlaceholders` reads it
        const exported = readFileSync(join(CANVAS, board), 'utf8')
          // a code block's `[record]` + `.path`, split over two highlighted spans
          .replace(/\[record\](<\/span><span[^>]*>)\.(\w+)/g, '[$2]$1')
        for (const text of exported.match(/>[^<]+</g) ?? [])
          for (const m of text.matchAll(/\[([a-z]\w*(?:\.\w+)*)\](?:\.(\w+))?/g)) {
            const field = m[2] !== undefined && m[1] === 'record' ? m[2] : (m[1] as string)
            if (sampleOf(field, 0, page).fallback) misses.push(`${page} text: ${m[0]}`)
          }
      }
      expect(misses).toEqual([])
    })

    test('a grid never draws a person where its rows are technologies, places or settings', () => {
      for (const label of [
        'Device types',
        'Browsers',
        'Operating systems',
        'Storage consumers',
        'Eco levers',
      ])
        expect(cellsOf('dashboard-data-pages', label).filter((c) => PEOPLE.has(c))).toEqual([])
      expect(cellsOf('dashboard-data-link-detail', 'Devices').filter((c) => PEOPLE.has(c))).toEqual(
        []
      )
    })

    test("each detail board's heading names its own sample object", () => {
      expect(heading('dashboard-data-forms-form')).toBe('Contact us')
      expect(heading('dashboard-data-buckets-bucket')).toBe('Uploads')
      expect(heading('dashboard-data-buckets-system')).toBe('System')
      expect(heading('dashboard-data-tables-table')).toBe('Customers')
      expect(heading('dashboard-data-user-account')).toBe('Jonas Weber')
      expect(heading('dashboard-data-template-preview')).toBe('Welcome email')
    })

    test('the user account board draws the identity header, the action row and the facts card', () => {
      const { text } = viewOf(htmlOf('dashboard-data-user-account'), 'loaded')
      for (const part of ['Jonas Weber', 'jonas.weber@acme.example', 'Member', 'Active'])
        expect(text).toContain(part)
      for (const action of [
        'Change role',
        'Change groups',
        'End all sessions',
        'Ban',
        'Delete account',
      ])
        expect(text).toContain(action)
      for (const fact of ['Email', 'Role', 'Groups', 'Support, Billing'])
        expect(text).toContain(fact)
    })

    test('one bucket is never larger than all buckets together', () => {
      for (const page of ['dashboard-data-buckets-bucket', 'dashboard-data-buckets-system']) {
        const { text } = viewOf(htmlOf(page), 'loaded')
        const one = /This bucket\s*([\d.]+ [KMG]B)/.exec(text)?.[1] as string
        const all = /All buckets\s*([\d.]+ [KMG]B)/.exec(text)?.[1] as string
        expect(bytes(one)).toBeLessThanOrEqual(bytes(all))
      }
    })

    test('the overview instance card lists the rows live shows, Database included', () => {
      const { text } = viewOf(htmlOf('dashboard-overview'), 'loaded')
      expect(text).toMatch(/Database\s+SQLite/)
      expect(text).not.toContain('PostgreSQL')
      expect(text).toMatch(/File storage\s+local/i)
      expect(text).toMatch(/AI provider\s+ollama/i)
      // a healthy instance: its verdict, no Degraded badge, an uptime as live's formatter prints it (3 d 4 h of sample uptime)
      const from = text.indexOf('What your app runs on')
      const to = text.indexOf('What this app declares')
      // both headings drawn, in order: a missing one would slice the verdict out of the card
      expect(from).toBeGreaterThan(-1)
      expect(to).toBeGreaterThan(from)
      const card = text.slice(from, to)
      expect(card).toContain('Healthy')
      expect(card).not.toContain('Degraded')
      // live's description-list prints `format: duration` through formatRecordValue: "76 h"
      expect(card).toMatch(/Up for 76 h/)
      expect(card).not.toContain('273600000')
    })

    test('the integrated grids and filters read as samples, never as field names', () => {
      for (const page of [
        'dashboard-data-forms-form',
        'dashboard-audit-log',
        'dashboard-data-automations',
      ]) {
        const { text } = viewOf(htmlOf(page), 'loaded')
        expect(text).not.toMatch(/\b_admin\.\w+/)
        expect(text).not.toMatch(/\[[a-z]\w*(\.\w+)*\]/)
      }
    })
  })

  describe('one branch per state (#382)', () => {
    test('the Links board draws exactly one Actions column', () => {
      const grid = boardOf('dashboard-data-links').cfg.grids.find((g) => g.label === 'Link catalog')
      expect(grid?.cols.filter((c) => c.kind === 'actions')).toHaveLength(1)
      const actions = grid?.cols.find((c) => c.kind === 'actions')?.actions ?? []
      expect(actions.map((a) => a.label)).toEqual(['Open', 'Delete'])
    })

    test('the Link detail Definition describes only that link', () => {
      const grid = boardOf('dashboard-data-link-detail').cfg.grids.find(
        (g) => g.label === 'Link definition'
      )
      expect(grid?.rows).toHaveLength(1)
      expect(grid?.rows[0]?.cells.join(' ')).toContain('spring-sale')
    })

    test('the Templates board has a loaded view listing sample templates', () => {
      const html = htmlOf('dashboard-data-templates')
      expect(boardOf('dashboard-data-templates').cfg.views[0]).toBe('loaded')
      const { text } = viewOf(html, 'loaded')
      expect(text).toContain('emails/welcome.html')
      expect(text).toContain('emails/invoice-reminder.html')
      expect(text).not.toContain('No templates')
    })

    test('a run that failed at a step draws the Failed badge, the callout, Retry, its id and every step', () => {
      const view = viewOf(htmlOf('dashboard-data-automation-run'), 'loaded')
      const badges = view.elements.filter((e) => getAttr(e, 'data-slot') === 'badge')
      const failed = badges.filter((b) => textOfEl(b) === 'Failed')
      expect(failed).toHaveLength(1)
      expect(getAttr(failed[0] as El, 'data-variant')).toBe('destructive')
      expect(badges.some((b) => textOfEl(b) === 'failed')).toBe(false)
      expect(view.text).toContain('Step 2 failed · Send the invoice email')
      expect(view.text).toContain('Open connections')
      expect(view.text).toContain('Retry')
      expect(view.text).toContain('Run ID')
      expect(view.text).toContain('run_4821')
      expect(view.elements.some((e) => getAttr(e, 'aria-label') === 'Copy run ID')).toBe(true)
      for (const step of ['Find invoices due today', 'Send the invoice email', 'Mark them as sent'])
        expect(view.text).toContain(step)
      expect(view.text).not.toContain('Sovrium stopped this run with an internal error')
    })

    test('a run stopped by an internal error draws the internal-error callout instead', () => {
      const html = htmlOf('dashboard-data-automation-run')
      const view = viewOf(html, 'loaded', 'admin', undefined, { sample: 'defect' })
      expect(view.text).toContain('Sovrium stopped this run with an internal error')
      expect(view.text).toContain('Report on GitHub')
      expect(view.text).not.toContain('Step 2 failed')
    })
  })

  describe('interactive content (#383)', () => {
    const KINDS: Readonly<Record<string, readonly string[]>> = {
      'Page sections': ['section-header', 'invoice-hero'],
      Cards: ['stat-card', 'customer-card', 'invoice-summary'],
      Forms: ['contact-fields', 'invoice-request-fields'],
      Navigation: ['public-nav', 'public-footer', 'account-menu'],
      'Data views': ['invoice-table', 'customer-board'],
    }

    test('Foundations draws the colour grid with contrast, and filled Faces and Ladder', () => {
      const { text } = viewOf(htmlOf('design-system-foundations'), 'loaded')
      expect(text).toMatch(/on background · [\d.]+:1 AAA/)
      expect(text).toMatch(/Faces sans · Geist/)
      // the console declares no design of its own (DEC-1689: it takes the host app's design
      // whole), so the Ladder says no scale is declared and draws the engine's platform
      // ladder in force, every rung at its size and leading, in the engine's order
      expect('design' in consoleApp).toBe(false)
      const ladder = text.slice(text.indexOf('Ladder '), text.indexOf('Emphasis '))
      expect(ladder).toContain('This app declares no type scale')
      expect(ladder).toContain('Platform ladder, in force')
      expect(PLATFORM_TYPE_LADDER.length).toBeGreaterThan(0)
      const at = PLATFORM_TYPE_LADDER.map(([utility, sizePx, leadingPx]) => {
        const row = `${utility} ${sizePx} / ${leadingPx} The quick brown fox jumps over the lazy dog`
        expect(ladder).toContain(row)
        return ladder.indexOf(row)
      })
      expect(at).toEqual([...at].sort((a, b) => a - b))
    })

    test('the Design system overview draws every page thumbnail and lists its declarations', () => {
      const { text } = viewOf(htmlOf('design-system-overview'), 'loaded')
      // the Components thumbnail names the sample components, the Brand one the mark
      expect(text).toMatch(/Components .*section-header .*stat-card/)
      expect(text).toMatch(/What you have declared .*colours 18 .*documented components 12/)
    })

    test('Components lists every category with its components, and the index rail lists them', () => {
      const { text } = viewOf(htmlOf('design-system-components'), 'loaded')
      const order = Object.entries(KINDS)
      order.forEach(([kind, names], i) => {
        const next = order[i + 1]?.[0]
        const section = text.slice(
          text.indexOf(`${kind} `),
          next ? text.indexOf(`${next} `) : undefined
        )
        for (const name of names) expect(section).toContain(name)
      })
      const rail = text.slice(text.lastIndexOf('Overview'))
      for (const name of Object.values(KINDS).flat()) expect(rail).toContain(name)
    })

    test('Component detail and Decision detail draw their body', () => {
      const detail = viewOf(htmlOf('design-system-component-detail'), 'loaded').text
      expect(detail).toContain('Used on 2 pages')
      expect(detail).toContain('One number and what it counts.')
      expect(detail).toContain('/dashboard')
      const decision = viewOf(htmlOf('dashboard-decision'), 'loaded').text
      for (const part of ['ADR-003', 'Keep the read model on SQLite', 'Context', 'Consequences'])
        expect(decision).toContain(part)
    })
  })

  describe('grids (#384)', () => {
    test('the Runs grid hides the columns live hides by default and bounds the Error column', () => {
      const view = viewOf(htmlOf('dashboard-data-automations'), 'loaded')
      const headers = view.elements
        .filter((e) => getAttr(e, 'role') === 'columnheader')
        .map((e) => textOfEl(e))
      expect(headers).toContain('Error')
      expect(headers).not.toContain('Steps')
      expect(headers).not.toContain('Attempt')
      const error = runs()?.cols.find((c) => c.field === 'error')
      expect(error?.truncate).toBe(true)
      const cell = view.elements.find(
        (e) =>
          getAttr(e, 'role') === 'cell' &&
          hasAttr(e, 'data-truncate') &&
          getAttr(e, 'data-proto-col') ===
            `{{g.${runs()?.id}.v${runs()?.cols.indexOf(error as never)}}}`
      )
      expect(getAttr(cell as El, 'style')).toContain('max-width:220px')
    })

    test('every grid whose config asks for it draws the View menu', () => {
      const missing: string[] = []
      for (const [board, b] of built) {
        const page = pageOfBoard(board)
        const wanted = (b.html.match(/viewOptions&quot;:&quot;toolbar/g) ?? []).length
        const drawn = (b.html.match(/data-slot="data-table-view-options"/g) ?? []).length
        if (drawn < wanted) missing.push(`${page}: ${drawn} of ${wanted}`)
      }
      expect(missing).toEqual([])
      const view = viewOf(htmlOf('dashboard-data-automations'), 'loaded')
      const trigger = view.elements.find(
        (e) => getAttr(e, 'data-slot') === 'data-table-view-options'
      )
      expect(trigger && textOfEl(trigger)).toBe('View')
    })

    test('the date range filter reads "Any time"', () => {
      // drawn on the page (the audit log), its trigger reads the placeholder: no period chosen
      const view = viewOf(htmlOf('dashboard-audit-log'), 'loaded')
      const trigger = view.elements.find((e) => hasAttr(e, 'data-date-range-trigger'))
      expect(trigger && textOfEl(trigger)).toBe('Any time')
      // on Runs it sits inside the Filters panel (DEC-1329), with the same placeholder
      const picker = periodFilterInRunsPanel()
      expect(attrJson(picker, 'data-island-props')?.placeholder).toBe('Any time')
    })

    test('a status column draws each status with live’s label and tone', () => {
      const grid = runs()
      const status = grid?.cols.findIndex((c) => c.field === 'status') ?? -1
      const failed = grid?.rows.find((r) => r.cells[status] === 'Failed')
      expect(failed?.classes?.[status]).toContain('text-destructive')
      const success = grid?.rows.find((r) => r.cells[status] === 'Success')
      expect(success?.classes?.[status]).toContain('before:bg-success-solid')
      const links = boardOf('dashboard-data-links').cfg.grids[0]
      const state = links?.cols.findIndex((c) => c.field === 'state') ?? -1
      expect(links?.rows.some((r) => (r.classes?.[state] ?? '').includes('before:'))).toBe(true)
    })
  })

  describe('state and role switchers (#385)', () => {
    test('the Overview draws skeletons while loading, its empty state, and an error alert', () => {
      const html = htmlOf('dashboard-overview')
      const loading = viewOf(html, 'loading')
      const row = loading.elements.find((e) => textOfEl(e) === 'Required variables unset')
      let inData = false
      for (let up = row?.parent; up; up = up.parent)
        if (hasAttr(up, 'data-proto-data')) inData = true
      expect(inData).toBe(true)
      const empty = viewOf(html, 'empty')
      expect(empty.text).toContain('Nothing needs attention right now.')
      expect(empty.text).not.toContain('Required variables unset')
      const error = viewOf(html, 'error')
      const alert = alerts(error)
      expect(alert).toHaveLength(1)
      const said = textOfEl(alert[0] as El)
      expect(said).toContain('Retry')
      expect(said).toContain('Report on GitHub')
      // the alert's own title, whole, drawn under the section heading whose body it replaces
      const title = findAllEls(
        alert[0] as El,
        (e) => getAttr(e, 'data-slot') === 'alert-title'
      ).map((e) => textOfEl(e))
      expect(title).toEqual(['What needs you couldn’t load.'])
      const section = error.text.indexOf('Needs you')
      expect(section).toBeGreaterThan(-1)
      expect(error.text.indexOf(title[0] as string)).toBeGreaterThan(section)
    })

    test('every board draws its error view as an alert naming what failed, with Retry', () => {
      const bare: string[] = []
      for (const [board, b] of built) {
        if (!b.cfg.views.includes('error') || !b.cfg.shell) continue
        const view = viewOf(b.html, 'error')
        const found = alerts(view)
        if (found.length === 0 || !found.some((a) => textOfEl(a).includes('Retry')))
          bare.push(`${pageOfBoard(board)}: no alert with Retry`)
        if (view.elements.some((e) => /\bproto-grid-error\b/.test(getAttr(e, 'class') ?? '')))
          bare.push(`${pageOfBoard(board)}: a bare red line`)
      }
      expect(bare).toEqual([])
      const keys = alerts(viewOf(htmlOf('dashboard-api-keys'), 'error'))
      expect(keys.map((a) => textOfEl(a)).join(' ')).toContain('API keys')
    })

    test('a member or a viewer meets the chromeless 404 live shows', () => {
      for (const role of ['member', 'viewer']) {
        const view = viewOf(htmlOf('dashboard-data-users'), 'loaded', role)
        const page = view.elements.find((e) => hasAttr(e, 'data-proto-public-not-found'))
        expect(page).toBeDefined()
        const said = textOfEl(page as El)
        for (const part of ['404', 'Page not found', 'Go back home', 'Go to the app', 'Sign out'])
          expect(said).toContain(part)
      }
      const props = /data-props='([^']*)'/.exec(htmlOf('dashboard-data-users'))?.[1] ?? ''
      const options = JSON.parse(decode(props)).view.options as string[]
      expect(options).toContain('404 (no access)')
      expect(options).not.toContain('forbidden')
    })

    test('accept invitation shows the join form, and a control switches admin and member wording', () => {
      const html = htmlOf('dashboard-accept-invitation')
      const member = viewOf(html, 'loaded').text
      expect(member).toContain('Set password and join')
      expect(member).not.toContain('This invitation link no longer works')
      expect(member).toContain('The console is for admins.')
      const admin = viewOf(html, 'loaded', 'admin', undefined, { sample: 'admin' }).text
      expect(admin).toContain('After you join, you land in the console.')
      expect(admin).not.toContain('The console is for admins.')
    })

    test('sign-in shows the page with and without a declared Sovrium Cloud sign-in', () => {
      const html = htmlOf('dashboard-login')
      expect(viewOf(html, 'loaded').text).toContain('Sign in with Sovrium Cloud')
      const email = viewOf(html, 'loaded', 'admin', undefined, { sample: 'email' }).text
      expect(email).not.toContain('Sign in with Sovrium Cloud')
      expect(email).not.toContain('Or with your email')
      expect(email).toContain('Email address')
    })
  })

  describe('overlays (#386)', () => {
    const css = readFileSync(join(import.meta.dir, 'proto.css'), 'utf8')

    test('account menu items sit above the backdrop and each runs its action', () => {
      expect(css).toMatch(/\.po-acct \[data-slot=.sidebar.\][^{]*\{[^}]*z-index: 5\d/)
      const html = htmlOf('dashboard-overview')
      const menu = parse(html)
      const items = findAllEls(menu, (e) => getAttr(e, 'role') === 'menuitem')
      const by = (label: string) => items.find((e) => textOfEl(e) === label) as El
      expect(getAttr(by('My profile'), 'href')).toContain('dashboard-profile')
      expect(getAttr(by('Keyboard shortcuts'), 'onClick')).toBe('{{op.admin_shortcuts_dialog}}')
      expect(getAttr(by('Dark'), 'onClick')).toBe('{{th.dark}}')
      expect(getAttr(by('Sign out'), 'href')).toContain('dashboard-login')
    })

    test('Keyboard shortcuts opens the shortcuts dialog', () => {
      for (const b of built.values())
        expect(b.notes.filter((n) => n.includes('admin-shortcuts-dialog'))).toEqual([])
      const html = htmlOf('dashboard-overview')
      const view = viewOf(html, 'loaded', 'admin', (v) => v.op.admin_shortcuts_dialog())
      expect(view.text).toContain('Keyboard shortcuts')
      expect(view.text).toContain('Search everything')
    })

    test('at phone width the drawer has its own close button and covers the header toggle', () => {
      expect(css).toMatch(/\.po-nav \[data-sidebar-drawer-trigger\][^{]*\{[^}]*visibility: hidden/)
      const root = parse(htmlOf('dashboard-overview'))
      const sidebar = findAllEls(root, (e) => getAttr(e, 'data-slot') === 'sidebar')[0] as El
      const close = findAllEls(sidebar, (e) => hasAttr(e, 'data-proto-drawer-close'))
      expect(close).toHaveLength(1)
      expect(getAttr(close[0] as El, 'onClick')).toBe('{{op.close}}')
      expect(getAttr(close[0] as El, 'aria-label')).toBe('Close menu')
    })
  })

  describe('live re-verification', () => {
    test("the period filter's label stays for screen readers only, as live's wrapper keeps it", () => {
      // drawn on the page (the audit log): the redraw puts the label where live's island does
      const view = viewOf(htmlOf('dashboard-audit-log'), 'loaded')
      const labels = view.elements.filter(
        (e) => e.tag === 'span' && textOfEl(e) === 'Filter by period'
      )
      expect(labels.length).toBeGreaterThan(0)
      for (const label of labels) {
        const root = label.parent as El
        const host = root.parent as El
        expect(root.tag).toBe('div')
        expect(root.children.find((c) => c.kind === 'el')).toBe(label)
        expect(decode(getAttr(host, 'class') ?? '')).toContain('[&>div>span:first-child]:sr-only')
      }
      // inside the runs page's Filters panel (DEC-1329) the island keeps its label, and its
      // wrapper the same rule, so the hydrated label stays for screen readers only there too
      const picker = periodFilterInRunsPanel()
      expect(attrJson(picker, 'data-island-props')?.label).toBe('Filter by period')
      expect(decode(getAttr(picker, 'class') ?? '')).toContain('[&>div>span:first-child]:sr-only')
    })

    test('KPI samples agree with each other and with the grids beside them', () => {
      const runs = num(kpiOf('dashboard-data-automations', 'Runs (24h)'))
      const failures = num(kpiOf('dashboard-data-automations', 'Failures (24h)'))
      const rate = num(kpiOf('dashboard-data-automations', 'Success rate'))
      expect(Math.abs(rate - (1 - failures / runs) * 100)).toBeLessThan(0.1)
      const catalogue = boardOf('dashboard-data-automations').cfg.grids.find(
        (g) => g.label === 'Automations'
      )
      expect(num(kpiOf('dashboard-data-automations', 'Automations'))).toBe(
        catalogue?.rows.length ?? -1
      )
      expect(kpiOf('dashboard-overview', 'Users')).toBe(kpiOf('dashboard-data-users', 'Accounts'))
      expect(kpiOf('dashboard-overview', 'Roles')).toBe('3')
    })
  })

  describe('gates the canvas runtime honours', () => {
    test('no component instance carries a state attribute of its own', () => {
      const carried: string[] = []
      for (const [board, b] of built)
        for (const el of findAllEls(parse(b.html), (e) => e.tag.includes('-')))
          for (const [name] of el.attrs)
            if (/^data-proto-(show|data|when|sample-hidden|col)$/.test(name))
              carried.push(`${pageOfBoard(board)}: <${el.tag}> ${name}`)
      expect(carried).toEqual([])
    })

    test('the import reads every board back as the config already draws it', () => {
      const dir = mkdtempSync(join(tmpdir(), 'sovrium-console-prototype-'))
      try {
        cpSync(join(CANVAS, 'canvas.json'), join(dir, 'canvas.json'))
        for (const [board, b] of built) {
          mkdirSync(join(dir, board, '..'), { recursive: true })
          writeFileSync(join(dir, board), b.html)
        }
        const run = Bun.spawnSync(
          [
            ...designCliCommand([
              'import',
              dir,
              '--pages',
              '--config',
              CONSOLE_APP_PATH,
              '--dry-run',
            ]),
          ],
          {
            cwd: join(import.meta.dir, '..', '..', '..'),
            // the same environment the export ran under: clock and platform sign-in pinned
            env: { ...exportEnv(process.env) },
          }
        )
        const said = `${run.stdout.toString()}${run.stderr.toString()}`
        expect(said.match(/No change: the config already draws this page/g)?.length).toBe(
          built.size
        )
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 120_000)

    test('a board prints the pinned engine version, so a release rewrites none', () => {
      const printed = [...built.values()].flatMap((b) =>
        [...b.html.matchAll(/>Sovrium v([^<]+)</g)].map((match) => match[1])
      )
      expect(printed.length).toBeGreaterThan(0)
      expect(new Set(printed)).toEqual(new Set([CONSOLE_DESIGN_ENGINE_VERSION]))
    })
  })
})
