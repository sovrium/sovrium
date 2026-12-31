/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure checks of `round-trip.ts` — no browser, no server, no process.
 *
 * - **G5** — the `data-sovrium-id` stamps of an exported `pages/<name>.page.html`
 *   against that page's design tree (`pages/<name>.tree.json`): the same SET of
 *   ids, each stamped once, each inside its tree parent, and in tree order —
 *   compared PER PARENT AND PER SLOT. A placement's slotted components are tree
 *   children in a fixed order (the default slot first, then each named slot,
 *   CLI-DESIGN-SYSTEM-PAGES-EXPORT-012), but the template draws its slots where
 *   its own markup puts them, so two slots of one parent may come in either
 *   order in the document. Within one slot, and among a parent's plain
 *   children, the document order is the tree's.
 * - **The null import** — a page-import report on the UNCHANGED tool file must
 *   carry no move, addition, removal, change, refusal, off-scale value or
 *   translation edit, and its `--write` must write 0 bytes.
 * - **The byte check** — sha256 per file of the config tree, before and after.
 *
 * Reading the stamps uses Bun's `HTMLRewriter`, which streams the document in
 * order: a stamped element is pushed on its start tag and popped on its end tag,
 * so its parent is the nearest OPEN stamped element. A void or self-closing
 * stamped element is never pushed (it can hold nothing).
 */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/** One stamped element of a document, in document order. */
export interface StampedNode {
  readonly id: string
  /** The nearest enclosing stamped element's id; null at the top. */
  readonly parent: string | null
}

/** A design-tree node, as `*.tree.json` writes it (only what G5 reads). */
export interface TreeNode {
  readonly id: string
  readonly type?: string
  readonly children?: readonly TreeNode[]
}

/** One element `matchedTreeOf` found, with its parent by document index. */
export interface MatchedNode {
  /** The value of the naming attribute. */
  readonly name: string
  /** Index of the nearest enclosing matched element; null at the top. */
  readonly parentIndex: number | null
}

/**
 * Every element matching `selector`, in document order, with the nearest
 * enclosing matched element as its parent.
 *
 * `attribute` is the value each one is named by (`data-sovrium-id`); an element
 * matching the selector without it is skipped and not pushed.
 */
export const matchedTreeOf = (
  html: string,
  selector: string,
  attribute: string
): readonly MatchedNode[] => {
  const found: MatchedNode[] = []
  const open: number[] = []
  new HTMLRewriter()
    .on(selector, {
      element(element) {
        const name = element.getAttribute(attribute)
        if (name === null) return
        found.push({ name, parentIndex: open.at(-1) ?? null })
        if (element.selfClosing || !element.canHaveContent) return
        open.push(found.length - 1)
        element.onEndTag(() => {
          open.pop()
        })
      },
    })
    .transform(html)
  return found
}

/** The `data-sovrium-id` stamps of an exported page drawing. */
export const stampedIdsOf = (html: string): readonly StampedNode[] => {
  const matched = matchedTreeOf(html, '[data-sovrium-id]', 'data-sovrium-id')
  return matched.map((node) => ({
    id: node.name,
    parent: node.parentIndex === null ? null : (matched[node.parentIndex]?.name ?? null),
  }))
}

/** The tree flattened to `{ id, parent }`, pre-order (the tree's own order). */
export const flattenTree = (
  nodes: readonly TreeNode[],
  parent: string | null = null
): readonly StampedNode[] =>
  nodes.flatMap((node) => [{ id: node.id, parent }, ...flattenTree(node.children ?? [], node.id)])

/**
 * Which ordered group of its parent a child belongs to, read off the path id.
 *
 * `home:/components/2` under no parent → `components`; `…/children/1` →
 * `children`; `…/slots/actions/0` → `slots/actions`. An id that does not extend
 * its parent's (never written by the exporter) is its own group, so it is
 * compared with nothing rather than mis-ordered against its siblings.
 */
export const slotGroupOf = (parent: string | null, child: string): string => {
  const tail =
    parent === null
      ? child.slice(child.indexOf(':') + 1)
      : child.startsWith(`${parent}/`)
        ? child.slice(parent.length)
        : undefined
  if (tail === undefined) return `foreign:${child}`
  const segments = tail.split('/').filter((s) => s !== '')
  return segments[0] === 'slots' ? `slots/${segments[1] ?? ''}` : (segments[0] ?? '')
}

/** One G5 finding. A clean page has none. */
export interface IdOrderFinding {
  readonly kind: 'missing' | 'extra' | 'duplicate' | 'parent' | 'order'
  readonly id: string
  readonly detail: string
}

const groupKey = (parent: string | null, child: string): string =>
  `${parent ?? '<page>'} ${slotGroupOf(parent, child)}`

/** Ids grouped by (parent, slot), each group in the order the list gives. */
const groupsOf = (nodes: readonly StampedNode[]): ReadonlyMap<string, readonly string[]> => {
  const groups = new Map<string, string[]>()
  for (const node of nodes) {
    const key = groupKey(node.parent, node.id)
    groups.set(key, [...(groups.get(key) ?? []), node.id])
  }
  return groups
}

/**
 * G5 for one page: the document's stamps against its design tree.
 *
 * The order check runs only over ids both sides carry, under the parent both
 * agree on, so one missing or misplaced node is reported once, as itself, and
 * never again as an order difference of every sibling after it.
 */
export const checkIdOrder = (
  tree: readonly TreeNode[],
  stamped: readonly StampedNode[]
): readonly IdOrderFinding[] => {
  const expected = flattenTree(tree)
  const parentInTree = new Map(expected.map((n) => [n.id, n.parent]))
  const counts = new Map<string, number>()
  for (const node of stamped) counts.set(node.id, (counts.get(node.id) ?? 0) + 1)
  const findings: IdOrderFinding[] = []
  for (const node of expected)
    if (!counts.has(node.id))
      findings.push({ kind: 'missing', id: node.id, detail: 'in the tree, not stamped' })
  for (const [id, count] of counts) {
    if (!parentInTree.has(id))
      findings.push({ kind: 'extra', id, detail: 'stamped, not in the tree' })
    if (count > 1)
      findings.push({ kind: 'duplicate', id, detail: `stamped ${String(count)} times` })
  }
  const firstStamps = stamped.filter(
    (node, index) => stamped.findIndex((other) => other.id === node.id) === index
  )
  for (const node of firstStamps) {
    const wanted = parentInTree.get(node.id)
    if (wanted !== undefined && wanted !== node.parent)
      findings.push({
        kind: 'parent',
        id: node.id,
        detail: `inside ${node.parent ?? 'the page'}, the tree puts it under ${wanted ?? 'the page'}`,
      })
  }
  const agreed = (node: StampedNode): boolean =>
    counts.get(node.id) === 1 && parentInTree.get(node.id) === node.parent
  const treeGroups = groupsOf(expected.filter((n) => counts.get(n.id) === 1))
  const docGroups = groupsOf(firstStamps.filter(agreed))
  for (const [key, docIds] of docGroups) {
    const treeIds = (treeGroups.get(key) ?? []).filter((id) => docIds.includes(id))
    const firstDiff = docIds.findIndex((id, index) => treeIds[index] !== id)
    if (firstDiff >= 0)
      findings.push({
        kind: 'order',
        id: docIds[firstDiff] ?? key,
        detail: `${key}: document ${docIds.join(', ')}; tree ${treeIds.join(', ')}`,
      })
  }
  return findings
}

/** A page entry of `sovrium.design-system.page-import-report` (the fields read here). */
export interface PageImportEntry {
  readonly name: string
  readonly [field: string]: unknown
}

/** The fields that must be empty for an unchanged tool file. `ignored` and `matched` are not. */
export const NULL_IMPORT_FIELDS = [
  'moved',
  'added',
  'removed',
  'changes',
  'refused',
  'offScale',
  'translations',
] as const

/** Every non-empty change field of an import report, as `<page>.<field> (<n>)`. */
export const importChangesOf = (report: unknown): readonly string[] => {
  const pages = (report as { pages?: unknown } | null)?.pages
  if (!Array.isArray(pages)) return ['the report has no `pages` array']
  return (pages as readonly PageImportEntry[]).flatMap((page) =>
    NULL_IMPORT_FIELDS.flatMap((field) => {
      const value = page[field]
      return Array.isArray(value) && value.length > 0
        ? [`${page.name}.${field} (${String(value.length)})`]
        : []
    })
  )
}

/** `written.bytes` of a `--write` report; undefined when the report names none. */
export const writtenBytesOf = (report: unknown): number | undefined => {
  const bytes = (report as { written?: { bytes?: unknown } } | null)?.written?.bytes
  return typeof bytes === 'number' ? bytes : undefined
}

/**
 * Every file under `dir`, dot-files included: a write the import should never
 * make is a write anywhere, so nothing is excluded the way the drift walk
 * excludes `.`-directories.
 */
const filesUnder = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : entry.isFile() ? [path] : []
  })

/** sha256 of every file under `root`, keyed by its path relative to `root`. */
export const hashTree = (root: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    filesUnder(root)
      .map((file) => [
        relative(root, file),
        createHash('sha256').update(readFileSync(file)).digest('hex'),
      ])
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
  )

/** The files added, removed or changed between two {@link hashTree} readings. */
export const changedFiles = (
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((file) => before[file] !== after[file])
    .sort()
    .map((file) =>
      before[file] === undefined
        ? `+ ${file}`
        : after[file] === undefined
          ? `- ${file}`
          : `~ ${file}`
    )

/** The tool file a bundle hands each round-trip tool. */
export const TOOLS = ['claude-design', 'figma', 'penpot'] as const
export type Tool = (typeof TOOLS)[number]

/**
 * Where the bundle writes the page file a tool opens: the Claude Design canvas
 * folder, the Figma page documents folder, the one Penpot file.
 */
export const toolFileOf = (
  bundle: string,
  tool: Tool,
  penpotFiles: readonly string[]
): string | undefined => {
  if (tool === 'claude-design') return join(bundle, 'adapters', 'claude-design', 'canvas')
  if (tool === 'figma') return join(bundle, 'adapters', 'figma', 'pages')
  const penpot = penpotFiles.filter((f) => f.endsWith('.penpot'))
  return penpot.length === 1 ? join(bundle, 'adapters', 'penpot', penpot[0] as string) : undefined
}
