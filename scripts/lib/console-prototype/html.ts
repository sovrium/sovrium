/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A byte-preserving HTML tree for serializer output (the page export's boards).
 *
 * The boards are machine-written: every attribute is quoted, every non-void
 * element is closed. This reads them into a mutable tree and writes them back
 * byte-for-byte where nothing changed (an untouched element re-emits its
 * original open tag), so a transform only ever changes what it means to.
 */

export type Attr = [name: string, value: string | null] // value is the RAW (still-escaped) text
export interface El {
  kind: 'el'
  tag: string
  attrs: Attr[]
  children: Node[]
  parent?: El
  raw?: string // original open tag, kept while the element is untouched
  selfClosing?: boolean
  closed: boolean // had an end tag
}
export interface Text {
  kind: 'text'
  text: string // raw
  parent?: El
}
export type Node = El | Text

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])
const RAW_TEXT = new Set(['script', 'style'])

const ATTR_RE = /\s*([^\s=>/"']+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/y

export function parse(src: string): El {
  const root: El = { kind: 'el', tag: '#root', attrs: [], children: [], closed: true }
  const stack: El[] = [root]
  let i = 0
  const top = () => stack[stack.length - 1] as El
  const pushText = (text: string) => {
    if (text === '') return
    const node: Text = { kind: 'text', text, parent: top() }
    top().children.push(node)
  }
  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      pushText(src.slice(i))
      break
    }
    if (lt > i) pushText(src.slice(i, lt))
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt)
      pushText(src.slice(lt, end + 3))
      i = end + 3
      continue
    }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      const end = src.indexOf('>', lt)
      pushText(src.slice(lt, end + 1))
      i = end + 1
      continue
    }
    if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt)
      const name = src
        .slice(lt + 2, end)
        .trim()
        .toLowerCase()
      // close up to the matching element
      for (let k = stack.length - 1; k > 0; k--) {
        if ((stack[k] as El).tag.toLowerCase() === name) {
          ;(stack[k] as El).closed = true
          stack.length = k
          break
        }
      }
      i = end + 1
      continue
    }
    if (!/[A-Za-z]/.test(src[lt + 1] ?? '')) {
      pushText('<')
      i = lt + 1
      continue
    }
    // open tag
    let j = lt + 1
    while (j < src.length && /[^\s>/]/.test(src[j] as string)) j++
    const tag = src.slice(lt + 1, j)
    const attrs: Attr[] = []
    let k = j
    for (;;) {
      while (k < src.length && /\s/.test(src[k] as string)) k++
      if (src[k] === '>' || src.startsWith('/>', k) || k >= src.length) break
      ATTR_RE.lastIndex = k
      const m = ATTR_RE.exec(src)
      if (!m) {
        k++
        continue
      }
      const value =
        m[2] === undefined
          ? null
          : m[2].startsWith('"') || m[2].startsWith("'")
            ? m[2].slice(1, -1)
            : m[2]
      attrs.push([m[1] as string, value])
      k = ATTR_RE.lastIndex
    }
    const selfClosing = src.startsWith('/>', k)
    const end = selfClosing ? k + 2 : k + 1
    const el: El = {
      kind: 'el',
      tag,
      attrs,
      children: [],
      parent: top(),
      raw: src.slice(lt, end),
      selfClosing,
      closed: false,
    }
    top().children.push(el)
    i = end
    const lower = tag.toLowerCase()
    if (selfClosing || VOID.has(lower)) continue
    if (RAW_TEXT.has(lower)) {
      const close = src.toLowerCase().indexOf(`</${lower}`, i)
      const body = src.slice(i, close)
      if (body !== '') el.children.push({ kind: 'text', text: body, parent: el })
      const gt = src.indexOf('>', close)
      el.closed = true
      i = gt + 1
      continue
    }
    stack.push(el)
  }
  return root
}

const quoteFor = (value: string) => (value.includes('"') ? `'${value}'` : `"${value}"`)

export function openTag(el: El): string {
  if (el.raw !== undefined) return el.raw
  const attrs = el.attrs.map(([n, v]) => (v === null ? ` ${n}` : ` ${n}=${quoteFor(v)}`)).join('')
  return `<${el.tag}${attrs}${el.selfClosing ? '/>' : '>'}`
}

export function serialize(node: Node): string {
  if (node.kind === 'text') return node.text
  if (node.tag === '#root') return node.children.map(serialize).join('')
  const lower = node.tag.toLowerCase()
  if (node.selfClosing || VOID.has(lower)) return openTag(node)
  return `${openTag(node)}${node.children.map(serialize).join('')}${node.closed ? `</${node.tag}>` : ''}`
}

// ─── helpers ───────────────────────────────────────────────────────────────

export const getAttr = (el: El, name: string): string | undefined => {
  const a = el.attrs.find(([n]) => n === name)
  return a === undefined ? undefined : (a[1] ?? '')
}
export const hasAttr = (el: El, name: string) => el.attrs.some(([n]) => n === name)
export function setAttr(el: El, name: string, value: string | null) {
  const a = el.attrs.find(([n]) => n === name)
  if (a) a[1] = value
  else el.attrs.push([name, value])
  el.raw = undefined
}
export function delAttr(el: El, name: string) {
  const before = el.attrs.length
  el.attrs = el.attrs.filter(([n]) => n !== name)
  if (el.attrs.length !== before) el.raw = undefined
}
export const decode = (raw: string) =>
  raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function* walk(node: El): Generator<El> {
  for (const c of node.children) {
    if (c.kind === 'el') {
      yield c
      yield* walk(c)
    }
  }
}
export const find = (node: El, pred: (e: El) => boolean): El | undefined => {
  for (const e of walk(node)) if (pred(e)) return e
  return undefined
}
export const findAll = (node: El, pred: (e: El) => boolean): El[] => [...walk(node)].filter(pred)
export const elChildren = (el: El): El[] => el.children.filter((c): c is El => c.kind === 'el')
export function textOf(node: Node): string {
  return node.kind === 'text' ? node.text : node.children.map(textOf).join('')
}
export function fragment(html: string): Node[] {
  const root = parse(html)
  for (const c of root.children) c.parent = undefined
  return root.children
}
export function insertAt(parent: El, index: number, nodes: Node[]) {
  for (const n of nodes) n.parent = parent
  parent.children.splice(index, 0, ...nodes)
}
export const append = (parent: El, nodes: Node[]) => insertAt(parent, parent.children.length, nodes)
export function insertAfter(ref: Node, nodes: Node[]) {
  const p = ref.parent as El
  insertAt(p, p.children.indexOf(ref) + 1, nodes)
}
export function insertBefore(ref: Node, nodes: Node[]) {
  const p = ref.parent as El
  insertAt(p, p.children.indexOf(ref), nodes)
}
export function remove(node: Node) {
  const p = node.parent as El
  p.children.splice(p.children.indexOf(node), 1)
  node.parent = undefined
}
/** Wrap a node in a new element (given as an open tag string). */
export function wrap(node: Node, open: string): El {
  const w = fragment(`${open}</${/^<([\w-]+)/.exec(open)?.[1]}>`)[0] as El
  insertBefore(node, [w])
  remove(node)
  append(w, [node])
  return w
}
/** A deep copy with every page stamp removed, for an unstamped duplicate. */
export function unstampedClone(node: Node): Node {
  if (node.kind === 'text') return { kind: 'text', text: node.text }
  const STRIP =
    /^(data-kit|data-kit-.*|data-sovrium-.*|data-testid|id|data-island|data-island-props|data-island-ssr)$/
  const el: El = {
    kind: 'el',
    tag: node.tag,
    attrs: node.attrs.filter(([n]) => !STRIP.test(n)).map(([n, v]) => [n, v] as Attr),
    children: [],
    selfClosing: node.selfClosing,
    closed: node.closed,
  }
  el.children = node.children.map((c) => {
    const k = unstampedClone(c)
    k.parent = el
    return k
  })
  return el
}

/**
 * Whether `el` carries no attribute of its own: nothing but `data-proto-*`
 * markers and handlers. The import reads such an element as the prototype's
 * own markup and sets it aside (`claude-design-canvas-digest.ts`), so an
 * exported element left that way by a state attribute would read as removed.
 */
const isBare = (el: El): boolean =>
  el.attrs.every(([name]) => name.startsWith('data-proto') || name.startsWith('on'))

/**
 * The element a state attribute goes on for `el`: `el` itself, or an unstamped
 * `display: contents` wrapper the runtime draws as itself (one per element,
 * reused by every later attribute) — for a component instance (`<x-import>`),
 * which the canvas runtime renders as the component with no promise about the
 * attributes written on it, and for a bare element ({@link isBare}), which the
 * attribute would turn into the prototype's own markup in the import's eyes.
 */
export const ownBox = (el: El): El => {
  if (!el.tag.includes('-') && !isBare(el)) return el
  const up = el.parent
  if (up && hasAttr(up, 'data-proto-box')) return up
  return wrap(el, '<span data-proto-box>')
}
