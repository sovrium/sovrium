/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { pageNames } from './browser-page-names-runtime'

/**
 * The script a browser session injects into the page ([internal ref] D6): how a step
 * finds its element, reads it, and prepares it for a native input event.
 *
 * It is written as a TypeScript function so the compiler checks it, and sent
 * to the page as its own source (`String(installPageRuntime)`). It therefore
 * references NOTHING outside its own body — no import, no outer constant — and
 * installs one global, `window.__sovrium`, the first time it runs in a
 * document. Every later call reuses it until the page navigates.
 *
 * Finding an element follows what a person sees first:
 *
 * - `role` (+ `name`): the element's ARIA role, explicit or implied by its tag,
 *   and its accessible name (`aria-labelledby`, `aria-label`, the field's
 *   label, `alt`, its text, `title`). WebKit exposes no accessibility tree, so
 *   the role is computed here on both backends.
 * - `label`: the control a `<label>` names, or a field's `aria-label`.
 * - `text`: the innermost element whose text contains it.
 * - `placeholder`, `testId` (`data-testid`), `selector` (CSS).
 *
 * Text is compared case-insensitively as a substring, or exactly with `exact`.
 * Only visible elements match, except a file field (often hidden behind a
 * button). Same-origin frames are searched too; a frame from another origin
 * is counted, so the step can say why it found nothing. The page is searched
 * outside components first; only when nothing there matches are the open
 * shadow roots searched, in page order, and the count and `nth` are those of
 * the search that answered. A closed shadow root cannot be read. The role and
 * name rules are {@link pageNames}, handed in as their own source.
 */

/** A locator as the page reads it. */
export interface PageQuery {
  readonly role?: string
  readonly name?: string
  readonly label?: string
  readonly text?: string
  readonly placeholder?: string
  readonly testId?: string
  readonly selector?: string
  readonly exact?: boolean
  readonly nth?: number
  /** Match hidden elements too (a file field). */
  readonly includeHidden?: boolean
  /** Answer the texts the words were compared with (`texts`). */
  readonly report?: boolean
  /**
   * With `report`: positions among the reported elements (`texts`) that no
   * search may match. They are left out before anything is decided from them:
   * which element is the innermost one holding a text, whether the page is
   * searched inside components, the count and `nth`.
   */
  readonly veto?: readonly number[]
}

/** What resolving a locator found. The matched element is kept as `window.__sovrium.target`. */
export interface PageMatch {
  readonly count: number
  /** Frames from another origin on the page, which no locator can search. */
  readonly crossOrigin: number
  /** The centre of the chosen element in viewport CSS pixels, and whether something covers it. */
  readonly point?: { readonly x: number; readonly y: number; readonly obscured: boolean }
  readonly tag?: string
  readonly type?: string
  readonly error?: string
  /**
   * With `report`: the texts the locator's words were compared with, for every
   * element whose text holds them as the page shows it, outside components in
   * each document then inside them, before `veto` and before visibility. For
   * `text`, every element holding the words, the ones around the innermost
   * included: whether those match depends on the elements they hold. Each text
   * is cut to {@link REPORTED_TEXT_MAX} characters plus one, so a longer one
   * shows it was cut.
   */
  readonly texts?: readonly (readonly string[])[]
}

/** The longest text a match reports whole (`PageMatch.texts`). */
export const REPORTED_TEXT_MAX = 20_000

/* eslint-disable max-lines-per-function, max-statements, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- runs in the page, sent as its own source: one self-contained imperative script (its helpers cannot move to module scope, `window` has no typed slot for the global it installs) */
/**
 * Install `window.__sovrium` in the current document. Self-contained: sent to
 * the page as its own source.
 */
export function installPageRuntime(names: typeof pageNames): void {
  const w = window as unknown as Record<string, unknown>
  if (w['__sovrium'] !== undefined) return
  const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim()
  const matches = (value: string, wanted: string, exact: boolean | undefined): boolean =>
    exact === true
      ? norm(value) === wanted
      : norm(value).toLowerCase().includes(wanted.toLowerCase())
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'META'])
  const { roleOf, byIds, nameOf } = names(norm)
  const isVisible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return false
    const style = el.ownerDocument.defaultView?.getComputedStyle(el)
    return style === undefined || (style.visibility !== 'hidden' && style.display !== 'none')
  }
  /**
   * Every element under `root` matching `selector`, in page order: outside
   * components, or (`inShadow`) only inside their open shadow roots, nested
   * ones included.
   */
  const allIn = (root: ParentNode, selector: string, inShadow: boolean): Element[] => {
    const found: Element[] = []
    const search = (tree: ParentNode, shadow: boolean): void => {
      const matched = new Set(Array.from(tree.querySelectorAll(selector)))
      for (const el of Array.from(tree.querySelectorAll('*'))) {
        if (shadow && matched.has(el)) found.push(el)
        if (el.shadowRoot !== null) search(el.shadowRoot, true)
      }
    }
    try {
      if (!inShadow) return Array.from(root.querySelectorAll(selector))
      search(root, false)
    } catch {
      return []
    }
    return found
  }
  /** Whether `inner` is or sits in `outer`, across shadow roots (told by node type: frames own theirs). */
  const holdsAcross = (outer: Element, inner: Node | null): boolean => {
    const up = inner?.parentNode ?? (inner?.nodeType === 11 ? (inner as ShadowRoot).host : null)
    return inner !== null && (inner === outer || holdsAcross(outer, up ?? null))
  }
  /** The element drawn on top at a point, looking into the open shadow roots it is drawn from. */
  const topAt = (doc: Document, x: number, y: number): Element | null => {
    let top = doc.elementFromPoint(x, y)
    while (top !== null && top.shadowRoot !== null) {
      const inner = top.shadowRoot.elementFromPoint(x, y)
      if (inner === null || inner === top) break
      top = inner
    }
    return top
  }
  /** The elements one resolve's `veto` names: no search matches them. Empty between resolves. */
  const vetoed: { els: ReadonlySet<Element> } = { els: new Set() }
  const candidates = (root: ParentNode, q: PageQuery, inShadow = false): Element[] => {
    const all = (tree: ParentNode, selector: string) => allIn(tree, selector, inShadow)
    if (q.selector !== undefined) return all(root, q.selector)
    if (q.testId !== undefined) {
      return all(root, '[data-testid]').filter((el) => el.getAttribute('data-testid') === q.testId)
    }
    if (q.placeholder !== undefined) {
      const wanted = norm(q.placeholder)
      return all(root, '[placeholder]').filter((el) =>
        matches(el.getAttribute('placeholder') ?? '', wanted, q.exact)
      )
    }
    if (q.label !== undefined) {
      const wanted = norm(q.label)
      const viaLabel = all(root, 'label')
        .filter((label) => matches(label.textContent ?? '', wanted, q.exact))
        .map((label) => (label as HTMLLabelElement).control)
        .filter((control): control is HTMLElement => control !== null)
      const viaAria = all(root, 'input,select,textarea,[contenteditable]').filter(
        (el) =>
          matches(el.getAttribute('aria-label') ?? '', wanted, q.exact) ||
          (el.hasAttribute('aria-labelledby') &&
            matches(byIds(el, 'aria-labelledby'), wanted, q.exact))
      )
      return Array.from(new Set([...viaLabel, ...viaAria]))
    }
    if (q.text !== undefined) {
      const wanted = norm(q.text)
      // A vetoed element holds nothing: the element around it may then be the innermost.
      const holds = (el: Element): boolean =>
        matches(el.textContent ?? '', wanted, false) && !vetoed.els.has(el)
      return all(root, '*').filter(
        (el) =>
          !SKIPPED.has(el.tagName) &&
          holds(el) &&
          (q.exact !== true || norm(el.textContent) === wanted) &&
          !Array.from(el.children).some(holds)
      )
    }
    if (q.role !== undefined) {
      const wanted = q.name === undefined ? undefined : norm(q.name)
      return all(root, '*').filter(
        (el) =>
          roleOf(el) === q.role && (wanted === undefined || matches(nameOf(el), wanted, q.exact))
      )
    }
    return []
  }
  /** The top document and every same-origin frame, with the frame's offset; cross-origin frames counted. */
  const documents = (): { docs: { doc: Document; x: number; y: number }[]; cross: number } => {
    const docs: { doc: Document; x: number; y: number }[] = [{ doc: document, x: 0, y: 0 }]
    let cross = 0
    for (let i = 0; i < docs.length && i < 50; i += 1) {
      const current = docs[i]
      if (current === undefined) break
      for (const frame of Array.from(current.doc.querySelectorAll('iframe,frame'))) {
        let inner: Document | null
        try {
          inner = (frame as HTMLIFrameElement).contentDocument
        } catch {
          inner = null
        }
        if (inner === null) {
          cross += 1
          continue
        }
        const rect = frame.getBoundingClientRect()
        const f = frame as HTMLIFrameElement
        docs.push({
          doc: inner,
          x: current.x + rect.left + f.clientLeft,
          y: current.y + rect.top + f.clientTop,
        })
      }
    }
    return { docs, cross }
  }
  const state: { target: Element | undefined; targetOffset: { x: number; y: number } } = {
    target: undefined,
    targetOffset: { x: 0, y: 0 },
  }
  const findAll = (
    q: PageQuery
  ): { els: { el: Element; x: number; y: number }[]; cross: number } => {
    const { docs, cross } = documents()
    const search = (inShadow: boolean) =>
      docs.flatMap(({ doc, x, y }) =>
        candidates(doc, q, inShadow)
          .filter((el) => !vetoed.els.has(el) && (q.includeHidden === true || isVisible(el)))
          .map((el) => ({ el, x, y }))
      )
    const outside = search(false)
    return { els: outside.length > 0 ? outside : search(true), cross }
  }
  /** The texts `q`'s words were compared with on `el`, as {@link candidates} compares them. */
  const labelTexts = (el: Element): string[] => [
    ...Array.from((el as HTMLInputElement).labels ?? []).map((label) => label.textContent ?? ''),
    el.getAttribute('aria-label') ?? '',
    el.hasAttribute('aria-labelledby') ? byIds(el, 'aria-labelledby') : '',
  ]
  const comparedTexts = (el: Element, q: PageQuery): string[] => {
    if (q.text !== undefined) return [el.textContent ?? '']
    if (q.placeholder !== undefined) return [el.getAttribute('placeholder') ?? '']
    if (q.label !== undefined) return labelTexts(el)
    return q.role === undefined || q.name === undefined ? [] : [nameOf(el)]
  }
  /**
   * The elements `report` answers for ({@link PageMatch.texts}), in the order
   * `veto` counts them: outside components in each document, then inside them.
   * Read with no veto in force.
   */
  const reportedOf = (q: PageQuery): Element[] => {
    const { docs } = documents()
    const wanted = norm(q.text)
    const inTree = (root: ParentNode, inShadow: boolean): Element[] =>
      q.text === undefined
        ? candidates(root, q, inShadow)
        : allIn(root, '*', inShadow).filter((el) => matches(el.textContent ?? '', wanted, false))
    return [false, true].flatMap((inShadow) => docs.flatMap(({ doc }) => inTree(doc, inShadow)))
  }
  const pointOf = (el: Element, offset: { x: number; y: number }) => {
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const rect = el.getBoundingClientRect()
    const lx = rect.left + rect.width / 2
    const ly = rect.top + rect.height / 2
    const top = topAt(el.ownerDocument, lx, ly)
    const obscured = top !== null && !holdsAcross(el, top) && !holdsAcross(top, el)
    return { x: offset.x + lx, y: offset.y + ly, obscured: isVisible(el) ? obscured : false }
  }
  /** Links and forms that would open a new window open in this one instead. */
  const keepInView = (): void => {
    for (const { doc } of documents().docs) {
      for (const el of Array.from(
        doc.querySelectorAll('a[target],area[target],form[target],base[target]')
      )) {
        el.setAttribute('target', '_self')
      }
    }
  }
  const resolve = (q: PageQuery): PageMatch => {
    vetoed.els = new Set()
    const pool = q.report === true ? reportedOf(q) : []
    vetoed.els = new Set((q.veto ?? []).flatMap((i) => (pool[i] === undefined ? [] : [pool[i]])))
    const { els, cross } = findAll(q)
    vetoed.els = new Set()
    const reported =
      q.report === true
        ? {
            texts: pool.map((el) =>
              // REPORTED_TEXT_MAX + 1: the page script reads no outer constant.
              comparedTexts(el, q).map((text) => text.slice(0, 20_001))
            ),
          }
        : {}
    state.target = undefined
    if (els.length === 0) return { count: 0, crossOrigin: cross, ...reported }
    const index = q.nth ?? 0
    if (q.nth === undefined && els.length > 1) {
      return { count: els.length, crossOrigin: cross, ...reported }
    }
    const chosen = els[index]
    if (chosen === undefined) return { count: els.length, crossOrigin: cross, ...reported }
    state.target = chosen.el
    state.targetOffset = { x: chosen.x, y: chosen.y }
    keepInView()
    return {
      ...reported,
      count: els.length,
      crossOrigin: cross,
      point: pointOf(chosen.el, state.targetOffset),
      tag: chosen.el.tagName,
      type: (chosen.el.getAttribute('type') ?? '').toLowerCase(),
    }
  }
  const textOf = (el: Element, attribute: string | undefined): string => {
    if (attribute !== undefined) {
      if (attribute === 'value' && (el.getAttribute('type') ?? '').toLowerCase() === 'password')
        return ''
      return attribute === 'value' && 'value' in el
        ? String((el as HTMLInputElement).value)
        : (el.getAttribute(attribute) ?? '')
    }
    const html = el as HTMLElement
    return norm(typeof html.innerText === 'string' ? html.innerText : el.textContent)
  }
  const withFields = (
    el: Element,
    fields: Record<string, PageQuery> | undefined,
    attribute: string | undefined
  ): string | Record<string, string> => {
    if (fields === undefined) return textOf(el, attribute)
    return Object.fromEntries(
      Object.entries(fields).map(([key, q]) => {
        const outside = candidates(el, q)
        const found = (outside.length > 0 ? outside : candidates(el, q, true))[q.nth ?? 0]
        return [key, found === undefined ? '' : textOf(found, attribute)]
      })
    )
  }
  const read = (
    q: PageQuery,
    options: { attribute?: string; fields?: Record<string, PageQuery>; limit?: number }
  ) => {
    if (options.limit === undefined) {
      const found = resolve(q)
      if (state.target === undefined) return { ...found, values: [] }
      return { ...found, values: [withFields(state.target, options.fields, options.attribute)] }
    }
    const { els, cross } = findAll(q)
    return {
      count: els.length,
      crossOrigin: cross,
      values: els
        .slice(0, options.limit)
        .map(({ el }) => withFields(el, options.fields, options.attribute)),
    }
  }
  const target = (): HTMLElement => {
    if (state.target === undefined) throw new Error('the element is gone from the page')
    return state.target as HTMLElement
  }
  const api = {
    resolve,
    setTarget: (el: Element | undefined): void => {
      state.target = el
    },
    /** Make `el` the target, drawn in a document at `offset`, and answer where to act on it. */
    retarget: (el: Element, offset: { x: number; y: number }) => {
      state.target = el
      state.targetOffset = offset
      return pointOf(el, offset)
    },
    read,
    keepInView,
    href: (): string => location.href,
    target,
    documents,
    norm,
    roleOf,
    nameOf,
    isVisible,
  }
  w['__sovrium'] = api
}
/* eslint-enable max-lines-per-function, max-statements, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- end of the page script */
