/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Build the operator console's interactive Claude Design prototype from a
 * design-system bundle export (`sovrium design-system <app> --format bundle --pages`).
 *
 * Reads   <bundle>/adapters/claude-design/canvas/**   the boards, index, pages.css, ds/
 *         <bundle>/pages/node-map.json                each node's visibility rule and provenance
 *         src/admin/app.ts                            its templates and page query defaults
 *         src/admin/config/i18n                       the console's own copy (empty/error/notice)
 * Writes  <out>/project/**                            a Design canvas project, ready to publish
 *         <out>/build-report.json                     what each board gained, and what it left
 *
 * Deterministic: the one instant the prototype records (`createdOnFiles.at`, the
 * design system's `copiedAt`) is the caller's `clock`, never the wall clock, so
 * a rebuild from the same export is byte-identical and `Console Design Reference
 * Drift` can compare it.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import consoleApp from '@/admin/app'
import chrome from '@/admin/config/i18n/chrome'
import common from '@/admin/config/i18n/common'
import consoleCopy from '@/admin/config/i18n/console'
import data from '@/admin/config/i18n/data'
import designSystem from '@/admin/config/i18n/design-system'
import developers from '@/admin/config/i18n/developers'
import engineVoice from '@/admin/config/i18n/engine-voice'
import surfaces from '@/admin/config/i18n/surfaces'
import { buildBoard, pageOfBoard, type BoardContext, type BuiltBoard } from './board'
import { renderPublicNotFound, renderRows } from './rows-render'
import type { Loose } from './board-parts'
import type { MappedNode } from './gates'

/** The prototype's stylesheet, copied beside `pages.css` into every project. */
export const PROTO_CSS = join(import.meta.dir, 'proto.css')

/** The namespace of the console's design system in the canvas index. */
export const CONSOLE_DS_NAMESPACE = 'sovrium-admin-dashboard'

/** The console's English copy, flattened: every module the boards draw a string from. */
export const consoleStrings = (): Readonly<Record<string, string>> =>
  Object.fromEntries(
    [chrome, common, consoleCopy, data, developers, surfaces, engineVoice, designSystem].flatMap(
      (module) =>
        Object.entries(module as Readonly<Record<string, unknown>>).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
    )
  )

export interface PrototypeOptions {
  /** The bundle export's root directory. */
  readonly bundle: string
  /** The prototype root to write (`project/` and `build-report.json` go under it). */
  readonly out: string
  /** The console's copy (see {@link consoleStrings}). */
  readonly strings: Readonly<Record<string, string>>
  /** The published copy of the design system the canvas names, and its version; `null` for none. */
  readonly dsArtifact: string | null
  readonly dsVersion: string | null
  /** The ISO instant recorded as the project's creation and the design system's copy time. */
  readonly clock: string
  /** The app the bundle was exported from (its templates and page queries); the console by default. */
  readonly app?: Loose
}

/**
 * The `format` a bound field is printed through, wherever the config pairs a
 * lone `$record.<field>` (a `detail` or a `content`) with one: the uptime row's
 * `format: duration`. The export draws the field's name; the prototype fills
 * its sample through that format.
 */
export const fieldFormatsOf = (app: Loose): ReadonlyMap<string, string> => {
  const formats = new Map<string, string>()
  const visit = (node: Loose): void => {
    if (Array.isArray(node)) node.forEach(visit)
    else if (node !== null && typeof node === 'object') {
      const bound = /^\$record\.(\w+)$/.exec(String(node.detail ?? node.content ?? ''))?.[1]
      if (bound !== undefined && typeof node.format === 'string') formats.set(bound, node.format)
      Object.values(node).forEach(visit)
    }
  }
  visit([app?.pages ?? [], app?.components ?? []])
  return formats
}

/** Each page's declared `query` properties at their defaults. */
export const queryDefaults = (app: Loose): ReadonlyMap<string, Readonly<Record<string, string>>> =>
  new Map(
    (app?.pages ?? []).map((p: Loose) => [
      p.name,
      Object.fromEntries(
        Object.entries(p.query ?? {}).map(([name, q]) => [
          name,
          String((q as Loose)?.default ?? ''),
        ])
      ),
    ])
  )

/** Each page's nodes in the bundle's `pages/node-map.json` (none when the bundle has no map). */
export const readNodeMap = (bundle: string): ReadonlyMap<string, readonly MappedNode[]> => {
  const path = join(bundle, 'pages', 'node-map.json')
  if (!existsSync(path)) return new Map()
  const map = JSON.parse(readFileSync(path, 'utf8')) as {
    pages?: { name: string; nodes: MappedNode[] }[]
  }
  return new Map((map.pages ?? []).map((p) => [p.name, p.nodes]))
}

/** What one build wrote, for the caller's summary. */
export interface PrototypeBuild {
  readonly boards: number
  readonly notes: number
}

export interface CanvasIndex {
  order: string[]
  boards: Record<string, Record<string, unknown>>
  createdOnFiles?: unknown
  title?: string
  designSystems?: { title: string; namespace: string }[]
}

const write = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** What {@link buildBoards} reads: a canvas folder, its node map and the app it was exported from. */
export interface BoardsInput {
  /** The export's canvas folder (`canvas.json` and one folder per board). */
  readonly canvas: string
  readonly strings: Readonly<Record<string, string>>
  readonly nodeMap: ReadonlyMap<string, readonly MappedNode[]>
  readonly app?: Loose
}

/** Every board of a canvas, built, in the canvas index's order. */
export const buildBoards = async (
  input: BoardsInput
): Promise<{ readonly index: CanvasIndex; readonly boards: ReadonlyMap<string, BuiltBoard> }> => {
  const { canvas } = input
  const index = JSON.parse(readFileSync(join(canvas, 'canvas.json'), 'utf8')) as CanvasIndex
  const texts = new Map(
    index.order.map((board) => [board, readFileSync(join(canvas, board), 'utf8')])
  )
  const boardOfPage = new Map(index.order.map((board) => [pageOfBoard(board), board]))
  const app = input.app ?? consoleApp
  const pages = new Map(((app as Loose)?.pages ?? []).map((p: Loose) => [p.name, p]))
  const rows = await renderRows(
    app,
    index.order.flatMap((board) => {
      const page = pages.get(pageOfBoard(board))
      return page === undefined ? [] : [{ page, text: texts.get(board) as string }]
    })
  )
  const ctx: BoardContext = {
    boardOfPage,
    strings: input.strings,
    publicNotFound: await renderPublicNotFound(app, input.strings),
    command: { props: null },
    nodeMap: input.nodeMap,
    templates: (app as Loose)?.components ?? [],
    queries: queryDefaults(app),
    formats: fieldFormatsOf(app),
    rows,
  }
  const boards = new Map(
    index.order.map((board) => [board, buildBoard(ctx, board, texts.get(board) as string)])
  )
  return { index, boards }
}

/** Build the prototype of `options.bundle` into `options.out`. */
export const buildPrototype = async (options: PrototypeOptions): Promise<PrototypeBuild> => {
  const canvas = join(options.bundle, 'adapters', 'claude-design', 'canvas')
  const project = join(options.out, 'project')
  const { index, boards } = await buildBoards({
    canvas,
    strings: options.strings,
    nodeMap: readNodeMap(options.bundle),
    ...(options.app === undefined ? {} : { app: options.app }),
  })
  const report: Record<string, unknown> = {}
  const notes = index.order.map((board) => {
    const built = boards.get(board) as BuiltBoard
    write(join(project, board), built.html)
    report[built.cfg.page] = {
      views: built.cfg.views,
      collapsibles: built.cfg.coll.length,
      tabs: built.cfg.tabs.length,
      overlays: built.cfg.overlays,
      grids: built.cfg.grids.length,
      gates: built.cfg.gates.length,
      actionButtons: built.cfg.buttons.length,
      notes: built.notes,
    }
    return built.notes.length
  })
  // The index: the export's boards, pages, launch and titles, made interactive,
  // with the design system it is drawn in and the published copy of it, if any.
  for (const board of index.order)
    index.boards[board] = { ...index.boards[board], is_interactive: true }
  index.createdOnFiles = { v: 1, at: options.clock }
  index.title = 'Sovrium operator console — interactive prototype'
  index.designSystems = (index.designSystems ?? []).map((ds) =>
    ds.namespace === CONSOLE_DS_NAMESPACE
      ? {
          title: ds.title,
          namespace: ds.namespace,
          artifact: options.dsArtifact,
          version: options.dsVersion,
          copiedAt: options.clock,
        }
      : ds
  )
  write(join(project, 'canvas.json'), JSON.stringify(index, null, 1))
  cpSync(join(canvas, 'pages.css'), join(project, 'pages.css'))
  cpSync(PROTO_CSS, join(project, 'proto.css'))
  cpSync(join(canvas, 'ds'), join(project, 'ds'), { recursive: true })
  write(join(options.out, 'build-report.json'), JSON.stringify(report, null, 1))
  return { boards: index.order.length, notes: notes.reduce((sum, n) => sum + n, 0) }
}
