/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The covers half of the page script ([internal ref] D6): before a picture, find
 * every element of the page that shows a value typed as a secret, paint a
 * cover over it, and after the picture tell whether the page still shows it
 * where the covers are.
 *
 * Sent to the page as its own source, so it references nothing outside its
 * body; it adds its methods to the object the finding and input halves
 * installed, and reads their `norm`, `documents` and document stamp.
 *
 * A value is compared in two forms: as typed (raw, or with its whitespace runs
 * collapsed), and flattened: in Unicode form NFC, with every whitespace and
 * zero-width character removed. Case is kept. The page's text is flattened the
 * same way, one text node at a time, and searched in one pass per document or
 * open shadow root: each place the flattened value starts is covered by the
 * smallest element whose text spans the whole of it, so a value drawn one
 * character per element is covered by the element holding them all, and a
 * value inside one paragraph of a long article covers that paragraph only.
 *
 * Fields hold no text: a field is covered when its own value holds the value,
 * and the fields of one form (or of the page outside any form), joined in
 * page order however each is wrapped (a field of an open component joins its
 * host's form; `form=` names the form a field belongs to), are covered by the shortest run of
 * consecutive fields whose values hold it (each field holding a part of it,
 * and no other; a field that never shows its value, hidden or a box, is left
 * out of the join). A field still holding exactly a plain text the engine
 * typed into it (marked `data-sovrium-own`, its value one of `own`) is neither
 * searched nor joined: it ends a run, as a form's edge does. No value is ever answered: every method answers a count
 * or a yes or no.
 */

/* eslint-disable max-lines-per-function, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- runs in the page, sent as its own source: one self-contained imperative script reading the global the other halves installed */
/** Add the cover methods to `window.__sovrium`. Self-contained: sent to the page as its own source. */
export function installPageCovers(): void {
  const core = (window as unknown as Record<string, unknown>)['__sovrium'] as Record<
    string,
    unknown
  >
  if (core['mask'] !== undefined) return
  const norm = core['norm'] as (s: string | null | undefined) => string
  const documents = core['documents'] as () => {
    docs: { doc: Document; x: number; y: number }[]
  }
  const flatten = (s: string): string => s.normalize('NFC').replace(/[\s\u200B-\u200D\uFEFF]/g, '')
  /** Elements whose text is never drawn: their text is not searched. */
  const UNDRAWN = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'])
  const isField = (el: Element): boolean => el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
  /** Input kinds that never draw their value as text: never part of a joined group. */
  const UNDRAWN_INPUTS = new Set([
    'hidden',
    'checkbox',
    'radio',
    'button',
    'submit',
    'reset',
    'image',
    'file',
    'color',
    'range',
  ])
  const drawsValue = (el: Element): boolean =>
    el.tagName === 'TEXTAREA' ||
    !UNDRAWN_INPUTS.has(String((el as HTMLInputElement).type ?? 'text').toLowerCase())

  /**
   * A tree to walk: a document, or an open shadow root and its host. `group`
   * is the form its fields outside any form of their own join (the host's, or
   * the document's fields outside any form); `order` places the tree in the
   * page, so the fields of a form spread over several trees join in page order.
   */
  type Tree = {
    root: Node
    host: Element | undefined
    group: object
    order: number[]
    x: number
    y: number
  }
  /** The fields that show their value, per form, each with its place in the page; `own` ends a run. */
  type FieldGroups = Map<object, { el: Element; order: number[]; own: boolean }[]>
  /** Page order of two places: compared step by step, a tree's own place before its fields. */
  const byPlace = (a: number[], b: number[]): number => {
    for (let k = 0; k < a.length && k < b.length; k += 1) {
      if (a[k] !== b[k]) return (a[k] as number) - (b[k] as number)
    }
    return a.length - b.length
  }
  /** The elements of every reachable document to cover, with their frame's offset. */
  const findCovered = (
    secrets: string[],
    own: string[] = []
  ): { el: Element; x: number; y: number }[] => {
    /**
     * A field still holding exactly a plain text the engine typed into it: not
     * searched, and a break in any run of fields. The reader already knows it.
     */
    const isOwn = (el: Element): boolean =>
      el.hasAttribute('data-sovrium-own') &&
      !el.hasAttribute('data-sovrium-sensitive') &&
      own.includes(String((el as HTMLInputElement).value ?? ''))
    const typed = [...new Set(secrets.flatMap((s) => [s, norm(s)]))].filter((s) => s !== '')
    const flat = [...new Set(secrets.map((s) => flatten(s)))].filter((s) => s !== '')
    const holds = (text: string): boolean => {
      if (text === '') return false
      const collapsed = norm(text)
      if (typed.some((s) => text.includes(s) || collapsed.includes(s))) return true
      const flatText = flatten(text)
      return flat.some((s) => flatText.includes(s))
    }
    const found: { el: Element; x: number; y: number }[] = []
    const seen = new Set<Element>()
    const cover = (el: Element, x: number, y: number): void => {
      if (seen.has(el)) return
      seen.add(el)
      found.push({ el, x, y })
    }
    /**
     * Fields of one form, their values joined in page order: for each place
     * the value is found, the run of fields holding a part of it is covered,
     * and only those. Only the fields from the first one ending past a place
     * are visited, so the cost stays one pass over the joined values.
     */
    const coverJoinedFields = (kids: Element[], x: number, y: number): void => {
      const values = kids.map((kid) => flatten(String((kid as HTMLInputElement).value ?? '')))
      const ends: number[] = []
      let joined = ''
      for (const value of values) {
        joined += value
        ends.push(joined.length)
      }
      /** The first field whose value ends past `at`. */
      const firstEndingPast = (at: number): number => {
        let low = 0
        let high = kids.length - 1
        while (low < high) {
          const mid = (low + high) >> 1
          if ((ends[mid] as number) <= at) low = mid + 1
          else high = mid
        }
        return low
      }
      /** Cover each non-empty field over `[at, end)`. */
      const coverOver = (at: number, end: number): void => {
        for (let k = firstEndingPast(at); k < kids.length; k += 1) {
          const start = (ends[k] as number) - (values[k] as string).length
          if (start >= end) return
          if (start < (ends[k] as number)) cover(kids[k] as Element, x, y)
        }
      }
      for (const s of flat) {
        for (let at = joined.indexOf(s); at !== -1; at = joined.indexOf(s, at + 1)) {
          coverOver(at, at + s.length)
        }
      }
    }
    /**
     * One walk of a tree (a document or an open shadow root): the flattened
     * text of its text nodes in page order, which element owns each piece of
     * it, and where each element's text ends. Fields, marks and own text are
     * judged on the way; the open shadow roots met are queued in `roots`.
     */
    const walkRoot = (tree: Tree, roots: Tree[], groups: FieldGroups) => {
      const { root, x, y } = tree
      const walk = {
        parts: [] as string[],
        length: 0,
        pieceStart: [] as number[],
        pieceOwner: [] as number[],
        els: [] as Element[],
        parentOf: [] as number[],
        endOf: [] as number[],
      }
      const ownText: string[] = []
      /** The nearest form an element sits in within this tree (itself included), by index. */
      const formOf: (Element | undefined)[] = []
      /** The form an element of this tree joins: the one it sits in, else the tree's. */
      const groupOf = (parent: number): object =>
        (parent < 0 ? undefined : formOf[parent]) ?? tree.group
      const stack: { node: Node; parent: number; exit: boolean }[] = []
      const pushChildren = (node: Node, parent: number): void => {
        const kids = node.childNodes
        for (let k = kids.length - 1; k >= 0; k -= 1) {
          const kid = kids[k]
          if (kid !== undefined) stack.push({ node: kid, parent, exit: false })
        }
      }
      const leave = (index: number): void => {
        walk.endOf[index] = walk.length
        if (holds(ownText[index] ?? '')) cover(walk.els[index] as Element, x, y)
      }
      const readText = (node: Node, parent: number): void => {
        if (parent >= 0) ownText[parent] = (ownText[parent] ?? '') + (node.nodeValue ?? '')
        const piece = flatten(node.nodeValue ?? '')
        if (piece === '') return
        walk.pieceStart.push(walk.length)
        walk.pieceOwner.push(parent)
        walk.parts.push(piece)
        walk.length += piece.length
      }
      /**
       * A field holding a value is covered; one that shows its value joins its
       * form's fields: the form it belongs to (`form=` included), else the one
       * it sits in, else its tree's.
       */
      const judgeField = (el: Element, parent: number): void => {
        const mine = isOwn(el)
        if (!mine && holds(String((el as HTMLInputElement).value ?? ''))) cover(el, x, y)
        if (!drawsValue(el)) return
        const form = (el as HTMLInputElement).form ?? groupOf(parent)
        const fields = groups.get(form) ?? []
        fields.push({ el, order: [...tree.order, walk.els.length], own: mine })
        groups.set(form, fields)
      }
      const enter = (el: Element, parent: number): void => {
        if (el.hasAttribute('data-sovrium-mask')) return
        if (el.hasAttribute('data-sovrium-sensitive')) cover(el, x, y)
        if (isField(el)) judgeField(el, parent)
        const shadow = el.shadowRoot
        if (shadow !== null && shadow !== undefined) {
          const order = [...tree.order, walk.els.length]
          roots.push({ root: shadow, host: el, group: groupOf(parent), order, x, y })
        }
        const index = walk.els.length
        walk.els.push(el)
        formOf.push(el.tagName === 'FORM' ? el : parent < 0 ? undefined : formOf[parent])
        walk.parentOf.push(parent)
        walk.endOf.push(walk.length)
        stack.push({ node: el, parent: index, exit: true })
        if (!UNDRAWN.has(el.tagName)) pushChildren(el, index)
      }
      pushChildren(root, -1)
      while (stack.length > 0) {
        const { node, parent, exit } = stack.pop() as { node: Node; parent: number; exit: boolean }
        if (exit) leave(parent)
        else if (node.nodeType === 3) readText(node, parent)
        else if (node.nodeType === 1) enter(node as Element, parent)
      }
      return walk
    }
    type Walk = ReturnType<typeof walkRoot>
    /**
     * The smallest element of `walk` whose text runs over `[at, end)`, or -1:
     * the owner of the piece `at` falls in, then its ancestors until one ends
     * past `end` (each starts before `at` by construction).
     */
    const innermostOver = (walk: Walk, at: number, end: number): number => {
      let low = 0
      let high = walk.pieceStart.length - 1
      while (low < high) {
        const mid = (low + high + 1) >> 1
        if ((walk.pieceStart[mid] as number) <= at) low = mid
        else high = mid - 1
      }
      let owner = walk.pieceOwner[low] as number
      while (owner >= 0 && (walk.endOf[owner] as number) < end)
        owner = walk.parentOf[owner] as number
      return owner
    }
    /** Cover, for each place a flattened value is found in `walk`'s text, the smallest element showing it. */
    const coverText = (walk: Walk, host: Element | undefined, x: number, y: number): void => {
      const text = walk.parts.join('')
      for (const s of flat) {
        for (let at = text.indexOf(s); at !== -1; at = text.indexOf(s, at + 1)) {
          const owner = innermostOver(walk, at, at + s.length)
          const el = owner >= 0 ? walk.els[owner] : host
          if (el !== undefined) cover(el, x, y)
        }
      }
    }
    /**
     * Every tree of one document, then the fields of each of its forms joined
     * in page order, the trees of open components included.
     */
    const coverDocument = (doc: Document, x: number, y: number): void => {
      const groups: FieldGroups = new Map()
      const roots: Tree[] = [{ root: doc, host: undefined, group: doc, order: [], x, y }]
      for (let r = 0; r < roots.length; r += 1) {
        const tree = roots[r] as Tree
        coverText(walkRoot(tree, roots, groups), tree.host, x, y)
      }
      for (const fields of groups.values()) {
        const placed = fields.toSorted((a, b) => byPlace(a.order, b.order))
        // A field of the engine's own text splits the form into runs joined apart.
        let run: Element[] = []
        for (const field of [...placed, undefined]) {
          if (field !== undefined && !field.own) {
            run.push(field.el)
            continue
          }
          if (run.length >= 2) coverJoinedFields(run, x, y)
          run = []
        }
      }
    }
    for (const { doc, x, y } of documents().docs) {
      // A marked field is always in a document's own tree, where a step finds it.
      if (typed.length === 0) {
        for (const el of Array.from(doc.querySelectorAll('[data-sovrium-sensitive]')))
          cover(el, x, y)
        continue
      }
      coverDocument(doc, x, y)
    }
    return found
  }

  /** Where the covers go, as one text: equal before and after means the page did not move them. */
  const placesOf = (found: { el: Element; x: number; y: number }[]): string =>
    found
      .map(({ el, x, y }) => {
        const rect = el.getBoundingClientRect()
        return `${String(x + rect.left)},${String(y + rect.top)},${String(rect.width)},${String(rect.height)}`
      })
      .join(';')

  Object.assign(core, {
    /**
     * The elements a picture would cover for `secrets`, without drawing
     * anything: the outline a model reads hides the same ones.
     */
    coveredBy: (secrets: string[], own: string[] = []): Element[] =>
      findCovered(secrets, own).map(({ el }) => el),
    /**
     * Cover every field still marked sensitive and every element showing one
     * of `secrets`, in every reachable document and open shadow root. Answers
     * only how many were covered, so no value leaves the page; keeps where
     * they went, so {@link coversHold} can tell the page moved since.
     */
    mask: (secrets: string[] = [], own: string[] = []): number => {
      const found = findCovered(secrets, own)
      for (const { el, x, y } of found) {
        const rect = el.getBoundingClientRect()
        const cover = document.createElement('div')
        cover.setAttribute('data-sovrium-mask', '1')
        cover.style.cssText = [
          'position:fixed',
          `left:${String(x + rect.left)}px`,
          `top:${String(y + rect.top)}px`,
          `width:${String(rect.width)}px`,
          `height:${String(rect.height)}px`,
          'display:block',
          'visibility:visible',
          'opacity:1',
          'background:#1f2933',
          'z-index:2147483647',
          'pointer-events:none',
        ]
          .map((declaration) => `${declaration} !important`)
          .join(';')
        document.documentElement.appendChild(cover)
      }
      core['coverPlaces'] = placesOf(found)
      core['coverCount'] = found.length
      return found.length
    },
    /**
     * {@link mask} with `secrets` only on the document stamped `expected`; any
     * other document answers -1 and is handed nothing, in the same script, so
     * a page that changed since its stamp was read never runs the search.
     */
    maskOn: (expected: string, secrets: string[], own: string[] = []): number =>
      core['stamped'] === expected
        ? (core['mask'] as (values: string[], mine: string[]) => number)(secrets, own)
        : -1,
    /**
     * Whether the covers drawn are all still on the page, and the same search
     * finds the same elements in the same places as when they were drawn:
     * `false` when the page changed or removed a cover since, or when this
     * document drew no covers.
     */
    coversHold: (secrets: string[] = [], own: string[] = []): boolean =>
      typeof core['coverPlaces'] === 'string' &&
      document.querySelectorAll('[data-sovrium-mask]').length === core['coverCount'] &&
      placesOf(findCovered(secrets, own)) === core['coverPlaces'],
    /** {@link coversHold} with `secrets` only on the document stamped `expected`; another answers `false`. */
    coversHoldOn: (expected: string, secrets: string[], own: string[] = []): boolean =>
      core['stamped'] === expected &&
      (core['coversHold'] as (values: string[], mine: string[]) => boolean)(secrets, own),
    unmask: (): boolean => {
      for (const cover of Array.from(document.querySelectorAll('[data-sovrium-mask]')))
        cover.remove()
      delete core['coverPlaces']
      delete core['coverCount']
      return true
    },
  })
}
/* eslint-enable max-lines-per-function, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- end of the page script */
