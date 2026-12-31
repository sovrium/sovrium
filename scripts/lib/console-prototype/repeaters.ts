/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The row boxes of a board: a container whose `dataSource: { system }` repeats
 * its children once per row of a console read. The page export draws each as
 * an EMPTY, locked box (`data-kit-locked="island"`), because a specimen reads
 * no instance — so the account header, the decision body or the token grid are
 * absent from the board while live draws them.
 *
 * The prototype does not redraw them by hand. It renders each box's own config
 * node through the ENGINE (`rows-render.ts`), with a rows reader answering the
 * prototype's sample (`rows.ts`), and adds what the engine drew inside the
 * exported box: the same rows, markup and classes live draws. The box itself,
 * and every stamped node, stays as exported.
 *
 * This module is the pure half: which boxes a board holds, the page that
 * renders them, and the rows read back out of that render.
 */

import {
  append,
  decode,
  delAttr,
  elChildren,
  find,
  findAll,
  fragment,
  getAttr,
  hasAttr,
  ownBox,
  parse,
  serialize,
  setAttr,
  walk,
  type El,
} from './html'
import type { Loose } from './board-parts'

/** One empty row box of a board: its stamped id and the config node it draws. */
export interface RowBox {
  readonly id: string
  readonly node: Loose
}

/** The attribute the render page tags each box's host with. */
export const ROWS_HOST = 'data-proto-rows-host'

/** The node a stamped id names, by its JSON pointer into the page config. */
export const nodeAt = (page: Loose, id: string): Loose => {
  const pointer = id.slice(id.indexOf(':') + 1)
  return pointer
    .split('/')
    .filter(Boolean)
    .reduce<Loose>(
      (node, step) => (node === undefined || node === null ? undefined : node[step]),
      page
    )
}

/** Whether a config node repeats its children over a console read. */
const isRowTemplate = (node: Loose): boolean =>
  typeof node?.dataSource?.system?.endpoint === 'string' &&
  Array.isArray(node.children) &&
  node.children.length > 0 &&
  node.dataSource.mode !== 'single'

/** Whether an element repeats over its page record (`repeat: { record }`), outermost only. */
const isOuterRepeat = (el: El): boolean => {
  if (!hasAttr(el, 'data-repeat-record')) return false
  for (let up = el.parent; up; up = up.parent) if (hasAttr(up, 'data-repeat-record')) return false
  return true
}

/**
 * The boxes of a board whose rows the engine draws: every box the export drew
 * empty over a console read, and every repeat over the page's own record (the
 * steps of a run), which the export draws as ONE instance.
 */
export const rowBoxesOf = (boardText: string, page: Loose): readonly RowBox[] =>
  findAll(
    parse(boardText),
    (e) =>
      (hasAttr(e, 'data-sovrium-source') &&
        !hasAttr(e, 'data-island') &&
        getAttr(e, 'data-kit-locked') === 'island' &&
        elChildren(e).length === 0) ||
      isOuterRepeat(e)
  ).flatMap((el) => {
    const id = decode(getAttr(el, 'data-sovrium-id') ?? '')
    const node = id === '' ? undefined : nodeAt(page, id)
    return isRowTemplate(node) || node?.repeat?.record !== undefined ? [{ id, node }] : []
  })

/**
 * The page that renders a board's boxes: each box's own config node, alone,
 * in a host tagged with its index — at the board's own path, so a `$param`
 * the rows compare against resolves as it does live.
 */
export const rowsPageOf = (page: Loose, boxes: readonly RowBox[]): Loose => ({
  name: `${page.name}-rows`,
  path: page.path,
  // the page's own record, which a record repeat reads
  ...(page.dataSource === undefined ? {} : { dataSource: page.dataSource }),
  components: boxes.map((box, i) => ({
    type: 'container',
    props: { [ROWS_HOST]: String(i) },
    children: [box.node],
  })),
})

/** The page export's stamps, which a node the import must never read carries none of. */
const STAMP = /^(data-kit|data-kit-.*|data-sovrium-.*)$/

/** Strip every page stamp below `root`, keeping islands, ids and everything else live draws. */
const unstamp = (root: El): void => {
  for (const el of walk(root)) {
    const kept = el.attrs.filter(([name]) => !STAMP.test(name))
    if (kept.length === el.attrs.length) continue
    el.attrs = kept
    el.raw = undefined
  }
}

/**
 * What each box drew in a render of {@link rowsPageOf}: the markup of its rows,
 * unstamped, keyed by the box's id. A box that drew no row is left out.
 */
export const drawnRowsOf = (
  html: string,
  boxes: readonly RowBox[]
): ReadonlyMap<string, string> => {
  const root = parse(html)
  return new Map(
    boxes.flatMap((box, i) => {
      const host = find(root, (e) => getAttr(e, ROWS_HOST) === String(i))
      const drawn = host && elChildren(host)[0]
      if (drawn) unstamp(drawn)
      const rows = drawn ? drawn.children.map(serialize).join('') : ''
      return rows.trim() === '' ? [] : [[box.id, rows] as const]
    })
  )
}

/** The states a box's rows show in: all of them for a box holding the page heading. */
const DATA_VIEWS = 'loaded offline undeclared'
const ROW_VIEWS = `${DATA_VIEWS} loading`
const HEADING_VIEWS = `${ROW_VIEWS} empty error`

/**
 * Add each box's rows inside the box the export drew empty, shown in the
 * states a loaded page shows (every state, for the box holding the page's
 * heading). The rows are live markup: a button awaiting its script is enabled,
 * and a console link opens the board of the page it names.
 */
export const drawRows = (
  pageRoot: El,
  rows: ReadonlyMap<string, string>,
  linkOf: (path: string) => string | undefined
): void => {
  if (rows.size === 0) return
  const idOf = (el: El): string => decode(getAttr(el, 'data-sovrium-id') ?? '')
  for (const box of findAll(pageRoot, (e) => rows.has(idOf(e)))) {
    const html = rows.get(idOf(box)) as string
    const heading = box.tag === 'header' || /<h1[\s>]/.test(html)
    // a record repeat: the one instance the export drew stands for its rows while loading
    const exported = elChildren(box)
    const repeat = hasAttr(box, 'data-repeat-record')
    for (const child of exported) setAttr(ownBox(child), 'data-proto-when', 'loading')
    const drawn = fragment(html)
    append(box, drawn)
    for (const child of drawn)
      if (child.kind === 'el') {
        setAttr(child, 'data-proto-when', repeat ? DATA_VIEWS : heading ? HEADING_VIEWS : ROW_VIEWS)
        setAttr(child, 'data-proto-row', '')
      }
    for (const el of walk(box)) {
      if (hasAttr(el, 'data-awaits-script')) {
        delAttr(el, 'data-awaits-script')
        delAttr(el, 'disabled')
      }
      const href = el.tag === 'a' ? getAttr(el, 'href') : undefined
      if (href?.startsWith('/')) setAttr(el, 'href', linkOf(decode(href)) ?? '#')
    }
  }
}
