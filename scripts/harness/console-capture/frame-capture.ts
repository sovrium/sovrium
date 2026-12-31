/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser half of TEMPLATE mode: painting masks, opening an overlay, and
 * shooting one board frame.
 *
 * Imported by `capture-console.ts` and `structure-report.ts`, and it imports
 * neither — the one thing it needs from them (the request settle) is passed in
 * as a callback, which is what keeps the three files free of an import cycle.
 *
 * @see scripts/harness/console-capture/template-mode.ts — the pure half
 */

import { readFileSync } from 'node:fs'
import {
  credentialFor,
  parseRectMask,
  parseRoleCredentials,
  resolveControlledGeometry,
  type ComponentNode,
  type Pad,
  type SignInRole,
  type UnstampedSelector,
} from './template-mode'
import type { BrowserContext, Page } from '@playwright/test'

/** What one mask selector matched on one side, recorded in `capture.json`. */
export interface MaskRecord {
  readonly selector: string
  readonly matched: number
}

/**
 * The frame-mode style: scrollbars off, and NOTHING else.
 *
 * Not `UNLOCK_CSS`. The unlock frees `.h-screen` so a console page can be
 * captured full length; a template frame is the opposite case — a FIXED
 * viewport the app shell must fill exactly as the board's fixed-height frame
 * does — and unlocking the shell would let it collapse to its content height.
 * The scrollbar rules stay for the reason they exist in the unlock: the live
 * scrollbars are real and OS-dependent, the board draws none.
 */
export const FRAME_CSS = `
* { scrollbar-width: none !important; }
*::-webkit-scrollbar { display: none !important; }
`

/** The flat colour every mask is painted in: loud, and never a design colour. */
export const MASK_COLOR = '#f0f'

/**
 * Paint every element each selector matches flat {@link MASK_COLOR}, on this
 * side, and say how many each one matched.
 *
 * Geometry is preserved deliberately: the border keeps its WIDTH and takes the
 * mask colour, content is hidden with `visibility` rather than removed, so the
 * masked element keeps its box and a mask never moves a pixel outside itself.
 * That is also why masks still count STRUCTURALLY — the oracle reads the same
 * boxes whether or not they are painted.
 *
 * A selector matching nothing is reported, not refused: `[data-proposed]` is
 * present on some boards and not others, and the matched count in each side's
 * `capture.json` is how an asymmetric mask is seen. A `rect:` mask
 * ({@link parseRectMask}) is a box laid over the page at `origin` (the board's
 * frame, or the live viewport's corner) and always matches once.
 */
export const applyMasks = async (
  page: Page,
  selectors: readonly string[],
  origin: { readonly x: number; readonly y: number } = { x: 0, y: 0 }
): Promise<readonly MaskRecord[]> =>
  selectors.length === 0
    ? []
    : page.evaluate(
        ({ selectors: list, color, origin: at, rects }) =>
          list.map((selector, i) => {
            const rect = rects[i]
            if (rect !== undefined && rect !== null) {
              const box = document.createElement('div')
              box.style.cssText =
                `position:absolute;z-index:2147483647;pointer-events:none;background:${color};` +
                `left:${String(at.x + rect.x)}px;top:${String(at.y + rect.y)}px;` +
                `width:${String(rect.width)}px;height:${String(rect.height)}px`
              document.documentElement.append(box)
              return { selector, matched: 1 }
            }
            const elements = [...document.querySelectorAll(selector)] as HTMLElement[]
            for (const el of elements) {
              const set = (property: string, value: string): void =>
                el.style.setProperty(property, value, 'important')
              set('background', color)
              set('background-image', 'none')
              set('border-color', color)
              set('box-shadow', 'none')
              set('outline', 'none')
              set('color', 'transparent')
              for (const child of el.querySelectorAll<HTMLElement>('*'))
                child.style.setProperty('visibility', 'hidden', 'important')
            }
            return { selector, matched: elements.length }
          }),
        {
          selectors,
          color: MASK_COLOR,
          origin,
          rects: selectors.map((selector) => parseRectMask(selector) ?? null),
        }
      )

/**
 * Click `selector` and wait for what it opens to settle: the requests it
 * started, then every running animation, then two frames.
 *
 * Animations are awaited with a ceiling rather than trusted to finish, because
 * an infinite one (a spinner) would otherwise hold the capture forever; the
 * ceiling is the overlay's own transition budget many times over.
 */
export const openOverlay = async (
  page: Page,
  selector: string,
  settle: () => Promise<void>
): Promise<void> => {
  const target = page.locator(selector).first()
  if ((await target.count()) === 0)
    throw new Error(`\`open\` selector ${selector} matched nothing on the live page`)
  await target.click()
  await settle()
  await page.evaluate(() =>
    Promise.race([
      Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
      new Promise((done) => setTimeout(done, 3000)),
    ]).then(() => undefined)
  )
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  )
}

/** One frame's padding box, in DOCUMENT coordinates, CSS px. */
export interface FrameBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Locate the `index`-th `.f` of a board and return its PADDING box.
 *
 * The padding box and not the border box: every frame carries a 1px hairline
 * border (`.f{border:1px solid …}` in the canvas stylesheet) that is board
 * chrome, not app, so a `.fd` frame is 1282px wide at its border edge and
 * 1280px inside it — and 1280 is the viewport the live side is shot at. Taking
 * the border box would fail G1 on every pair by exactly two pixels.
 */
export const frameBox = async (page: Page, index: number): Promise<FrameBox> => {
  const box = await page.evaluate((i) => {
    const frames = document.querySelectorAll('.f')
    const el = frames[i]
    if (el === undefined) return { count: frames.length }
    const rect = el.getBoundingClientRect()
    return {
      count: frames.length,
      x: rect.left + window.scrollX + el.clientLeft,
      y: rect.top + window.scrollY + el.clientTop,
      width: el.clientWidth,
      height: el.clientHeight,
    }
  }, index)
  if (!('width' in box) || box.width === undefined)
    throw new Error(
      `frame ${String(index)} does not exist — the board has ${String(box.count)} \`.f\` frame(s)`
    )
  return { x: box.x, y: box.y, width: box.width, height: box.height }
}

/**
 * The box a CROP shoots: the first element `selector` matches — inside the
 * `frame`-th `.f` on a board, in the whole document live — grown by `pad`, then
 * clamped to what can be shot (the frame's padding box on a board, the document
 * live), DOCUMENT coordinates, whole CSS px.
 *
 * A selector matching nothing FAILS: a crop that silently fell back to the
 * frame or the viewport would score two different regions against each other,
 * which is the exact defect the key exists to remove.
 */
export const cropBox = async (
  page: Page,
  input: { readonly selector: string; readonly pad: Pad; readonly frame: number | undefined }
): Promise<FrameBox> => {
  const box = await page.evaluate(({ selector, pad, frame }) => {
    const frameEl = frame === undefined ? undefined : document.querySelectorAll('.f')[frame]
    if (frame !== undefined && frameEl === undefined)
      return { error: `frame ${String(frame)} does not exist` }
    const el = (frameEl ?? document).querySelector(selector)
    if (el === null) return { error: `\`crop\` selector ${selector} matched nothing` }
    const r = el.getBoundingClientRect()
    const bound =
      frameEl === undefined
        ? {
            x0: 0,
            y0: 0,
            x1: document.documentElement.scrollWidth,
            y1: document.documentElement.scrollHeight,
          }
        : ((f) => ({
            x0: f.left + window.scrollX + frameEl.clientLeft,
            y0: f.top + window.scrollY + frameEl.clientTop,
            x1: f.left + window.scrollX + frameEl.clientLeft + frameEl.clientWidth,
            y1: f.top + window.scrollY + frameEl.clientTop + frameEl.clientHeight,
          }))(frameEl.getBoundingClientRect())
    const x0 = Math.round(Math.max(bound.x0, r.left + window.scrollX - pad.left))
    const y0 = Math.round(Math.max(bound.y0, r.top + window.scrollY - pad.top))
    const x1 = Math.round(Math.min(bound.x1, r.right + window.scrollX + pad.right))
    const y1 = Math.round(Math.min(bound.y1, r.bottom + window.scrollY + pad.bottom))
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
  }, input)
  if ('error' in box) throw new Error(box.error)
  if (box.width <= 0 || box.height <= 0)
    throw new Error(`\`crop\` selector ${input.selector} has no rendered box`)
  return box
}

/** Shoot one board frame's padding box. */
export const shootFrame = async (
  page: Page,
  index: number
): Promise<{ readonly buffer: Buffer; readonly box: FrameBox }> => {
  const box = await frameBox(page, index)
  const buffer = await page.screenshot({ fullPage: true, clip: box })
  return { buffer, box }
}

/**
 * Read the component TREE inside a root: every `section` match, named by its
 * `nameAttr`, positioned relative to the root's top, nested under the nearest
 * matching ancestor, with the nested `section` matches counted as its
 * drawings. `contentNodesOf` (`template-mode.ts`) then descends the layout
 * wrappers, so what reaches the join is what the page draws, not how it nests.
 *
 * `unstamped`, live side only, adds the nodes that carry an island or component
 * marker but no type stamp — see `SelectorConfig.unstamped`. They join the tree
 * with `stamped: false`, named by the first of `names` they carry — except a
 * node whose marker is one of `hooks` (DEC-211 point 4): it renders no
 * component, so it is left out and counted in `hooks`, per value.
 *
 * `rootFrame` is the board frame index, or undefined for the whole live
 * document. On the board side the section selector is evaluated from the frame
 * element, so `.f [data-kit]` matches that frame's components and no other's.
 */
export const readComponents = async (
  page: Page,
  input: {
    readonly section: string
    readonly nameAttr: string
    readonly rootFrame: number | undefined
    readonly unstamped?: UnstampedSelector
    /**
     * Read inside this element only (inside the frame on a board): the pair's
     * crop. Positions are measured from its PADDED top, and the root height is
     * its padded height, so both sides of a cropped pair measure one region.
     */
    readonly crop?: { readonly selector: string; readonly pad: Pad }
    /** The pair's masks: text under one is not read (G3-text), boxes still are. */
    readonly mask?: readonly string[]
  }
): Promise<{
  readonly components: readonly ComponentNode[]
  readonly rootHeight: number
  readonly unnamed: number
  /** Bare nodes left out as hooks, per marker value. Empty without `hooks`. */
  readonly hooks: Readonly<Record<string, number>>
}> => {
  const read = await page.evaluate(({ section, nameAttr, rootFrame, unstamped, crop, mask }) => {
    interface Box {
      top: number
      height: number
      width: number
      id?: string
    }
    interface Run {
      seq: number
      text: string
      fontSize: number
      fontWeight: number
      color: string
      lineHeight: number | 'normal'
      textTransform: string
      height: number
      lines: number
    }
    interface TreeNode {
      name: string
      stamped: boolean
      top: number
      height: number
      width: number
      controlled?: Box
      portaledIn?: string
      drawings: number
      children: TreeNode[]
      texts: Run[]
    }
    const frameRoot =
      rootFrame === undefined
        ? document.documentElement
        : document.querySelectorAll('.f')[rootFrame]
    if (frameRoot === undefined) return undefined
    const cropped = crop === undefined ? undefined : frameRoot.querySelector(crop.selector)
    if (cropped === null) return { cropMissing: true as const }
    const root = cropped ?? frameRoot
    const rootTop =
      cropped === undefined
        ? root.getBoundingClientRect().top + (rootFrame === undefined ? 0 : root.clientTop)
        : cropped.getBoundingClientRect().top - (crop?.pad.top ?? 0)
    // The first element `aria-controls` names that is VISIBLE — the portaled
    // panel of an open drawer whose host is `display: none` (see
    // `resolveControlledGeometry`, `template-mode.ts`, for the rule).
    const controlledOf = (el: Element): Box | undefined => {
      for (const id of (el.getAttribute('aria-controls') ?? '').split(/\s+/)) {
        const target = id === '' ? null : document.getElementById(id)
        if (target === null) continue
        const style = getComputedStyle(target)
        const r = target.getBoundingClientRect()
        if (style.display === 'none' || style.visibility === 'hidden') continue
        if (r.width > 0 && r.height > 0)
          return {
            top: Math.round(r.top - rootTop),
            height: Math.round(r.height),
            width: r.width,
            id,
          }
      }
      return undefined
    }
    const stamped = new Set(root.querySelectorAll(section))
    const hooks: Record<string, number> = {}
    const hookOf = (el: Element): string | undefined =>
      Object.entries(unstamped?.hooks ?? {}).flatMap(([attr, values]) => {
        const value = el.getAttribute(attr)
        return value !== null && values.includes(value) ? [value] : []
      })[0]
    const bare =
      unstamped === undefined
        ? []
        : [...root.querySelectorAll(unstamped.live)].filter((el) => {
            if (stamped.has(el)) return false
            const hook = hookOf(el)
            if (hook === undefined) return true
            hooks[hook] = (hooks[hook] ?? 0) + 1
            return false
          })
    const all = new Set<Element>([...stamped, ...bare])
    // Document order, so children and top-level nodes come out in reading order.
    const ordered = [...all].sort((a, b) =>
      a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    )
    const nodes = new Map<Element, TreeNode>()
    const top: TreeNode[] = []
    const topElements = new Map<TreeNode, Element>()
    let unnamed = 0
    for (const el of ordered) {
      const isStamped = stamped.has(el)
      const name = isStamped
        ? (el.getAttribute(nameAttr) ?? '')
        : ((unstamped?.names ?? []).map((n) => el.getAttribute(n) ?? '').find((v) => v !== '') ??
          '')
      if (name === '') {
        unnamed += 1
        continue
      }
      const rect = el.getBoundingClientRect()
      const controlled = rect.width * rect.height === 0 ? controlledOf(el) : undefined
      const node: TreeNode = {
        name,
        stamped: isStamped,
        top: Math.round(rect.top - rootTop),
        height: Math.round(rect.height),
        width: rect.width,
        ...(controlled === undefined ? {} : { controlled }),
        drawings: el.querySelectorAll(section).length,
        children: [],
        texts: [],
      }
      nodes.set(el, node)
      let parent: TreeNode | undefined
      for (let p = el.parentElement; p !== null && p !== root; p = p.parentElement) {
        parent = nodes.get(p)
        if (parent !== undefined) break
      }
      if (parent === undefined) {
        top.push(node)
        topElements.set(node, el)
      } else parent.children.push(node)
    }
    // A top-level node inside a panel some host's `aria-controls` resolved to was
    // portaled out of that host; `resolveControlledGeometry` puts it back.
    const panelIds = new Set(
      [...nodes.values()].flatMap((n) => (n.controlled?.id === undefined ? [] : [n.controlled.id]))
    )
    for (const [node, el] of topElements) {
      for (let p = el.parentElement; p !== null && p !== root; p = p.parentElement) {
        if (p.id !== '' && panelIds.has(p.id)) {
          node.portaledIn = p.id
          break
        }
      }
    }
    // G3-text: every visible text run, given to the NEAREST node around it, in
    // document order (`seq`), so a kit's runs are its own plus its children's.
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const hexCache = new Map<string, string>()
    // Resolved through a 1 px paint, so `oklch()`, `color(srgb …)` and `rgb()`
    // all come back as the same sRGB bytes; alpha is kept as a fourth byte.
    const toHex = (color: string): string => {
      const known = hexCache.get(color)
      if (known !== undefined) return known
      if (ctx === null) return color
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000'
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
      const hex = `#${(a === 255 ? [r, g, b] : [r, g, b, a])
        .map((n) => n.toString(16).padStart(2, '0'))
        .join('')}`
      hexCache.set(color, hex)
      return hex
    }
    const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE'])
    const masked = (el: Element): boolean =>
      // A `rect:` mask is a box over pixels (G4), not a selector: it hides no text here.
      (mask ?? []).some(
        (selector) => !selector.startsWith('rect:') && el.closest(selector) !== null
      )
    const runsByElement = new Map<Element, Text[]>()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let t = walker.nextNode(); t !== null; t = walker.nextNode()) {
      const parent = t.parentElement
      if (parent === null || (t.textContent ?? '').trim() === '') continue
      if (skipTags.has(parent.tagName) || parent.closest('svg') !== null) continue
      runsByElement.set(parent, [...(runsByElement.get(parent) ?? []), t as Text])
    }
    let seq = 0
    for (const [el, texts] of runsByElement) {
      let owner: TreeNode | undefined
      for (let p: Element | null = el; p !== null && p !== root; p = p.parentElement) {
        owner = nodes.get(p)
        if (owner !== undefined) break
      }
      if (owner === undefined || masked(el)) continue
      const style = getComputedStyle(el)
      const own = el.getBoundingClientRect()
      // Screen-reader-only text (a 1 px clipped box) and hidden text draw nothing.
      if (style.visibility !== 'visible' || own.width <= 1 || own.height <= 1) continue
      const range = document.createRange()
      const rects = texts.flatMap((t) => {
        range.selectNodeContents(t)
        return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
      })
      if (rects.length === 0) continue
      const text = texts
        .map((t) => t.textContent ?? '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
      owner.texts.push({
        seq: seq++,
        text,
        fontSize: parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight),
        color: toHex(style.color),
        lineHeight: style.lineHeight === 'normal' ? 'normal' : parseFloat(style.lineHeight),
        textTransform: style.textTransform,
        height: Math.round(
          Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top))
        ),
        // Line boxes: fragments whose tops sit more than half a font size apart.
        lines: rects
          .map((r) => r.top)
          .sort((a, b) => a - b)
          .reduce<number[]>(
            (tops, t) =>
              tops.length > 0 &&
              t - (tops[tops.length - 1] as number) < parseFloat(style.fontSize) / 2
                ? tops
                : [...tops, t],
            []
          ).length,
      })
    }
    return {
      components: top,
      unnamed,
      hooks,
      rootHeight:
        cropped !== undefined
          ? Math.round(
              cropped.getBoundingClientRect().height +
                (crop?.pad.top ?? 0) +
                (crop?.pad.bottom ?? 0)
            )
          : rootFrame === undefined
            ? window.innerHeight
            : root.clientHeight,
    }
  }, input)
  if (read === undefined) throw new Error(`frame ${String(input.rootFrame)} does not exist`)
  if ('cropMissing' in read)
    throw new Error(`\`crop\` selector ${String(input.crop?.selector)} matched nothing`)
  return { ...read, components: resolveControlledGeometry(read.components) }
}

/**
 * The shot of an already-prepared frame target, with the manifest's metrics.
 *
 * `viewportSize` set = the LIVE side: the viewport IS the frame, shot
 * `fullPage: false`. Absent = the BOARD side: the `frame`-th `.f` at its
 * padding box. Either way the frame's height is fixed, so it never floors.
 */
export const shotOfFrame = async (
  page: Page,
  input: {
    readonly viewportSize: { readonly width: number; readonly height: number } | undefined
    readonly frame: number
    /** Shoot this element's padded box instead — see {@link cropBox}. */
    readonly crop?: { readonly selector: string; readonly pad: Pad }
  }
): Promise<{
  readonly buffer: Buffer
  readonly metrics: {
    readonly width: number
    readonly height: number
    readonly documentHeight: number
    readonly viewportFloored: false
  }
  readonly viewportWidth: number
  /** The cropped box, when `crop` was given. */
  readonly cropBox?: FrameBox
}> => {
  if (input.crop !== undefined) {
    const box = await cropBox(page, {
      ...input.crop,
      frame: input.viewportSize === undefined ? input.frame : undefined,
    })
    const buffer = await page.screenshot({ fullPage: true, clip: box })
    return {
      buffer,
      metrics: {
        width: box.width,
        height: box.height,
        documentHeight: box.height,
        viewportFloored: false,
      },
      viewportWidth: box.width,
      cropBox: box,
    }
  }
  const size =
    input.viewportSize === undefined
      ? await shootFrame(page, input.frame).then(({ buffer, box }) => ({ buffer, ...box }))
      : { buffer: await page.screenshot({ fullPage: false }), ...input.viewportSize }
  return {
    buffer: size.buffer,
    metrics: {
      width: size.width,
      height: size.height,
      documentHeight: size.height,
      viewportFloored: false,
    },
    viewportWidth: size.width,
  }
}

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>

/**
 * Sign in ONCE per role the targets need, and keep each role's cookie jar for
 * every target that names it.
 *
 * A run whose targets carry no role — every console run, every board-side run —
 * signs nobody in here and reads no env file, so the console's own `--sign-in`
 * path is the only one that runs. The context opener and the sign-in POST are
 * passed in so this file imports neither the capture nor the oracle.
 */
export const signInRoles = async (input: {
  readonly targets: readonly { readonly signInRole?: SignInRole }[]
  readonly envFile: string
  readonly email?: string | undefined
  readonly password?: string | undefined
  readonly base: string
  readonly openContext: () => Promise<BrowserContext>
  readonly signIn: (
    context: BrowserContext,
    options: {
      readonly email: string
      readonly password: string
      readonly envFile: string
      readonly base: string
    }
  ) => Promise<void>
}): Promise<ReadonlyMap<SignInRole, StorageState>> => {
  const roles = [
    ...new Set(
      input.targets.flatMap((t) =>
        t.signInRole === undefined || t.signInRole === 'none' ? [] : [t.signInRole]
      )
    ),
  ]
  const states = new Map<SignInRole, StorageState>()
  if (roles.length === 0) return states
  const fromFile = parseRoleCredentials(readFileSync(input.envFile, 'utf8'))
  for (const role of roles) {
    const credential = credentialFor(role, fromFile, input)
    const context = await input.openContext()
    try {
      await input.signIn(context, { ...credential, envFile: input.envFile, base: input.base })
      states.set(role, await context.storageState())
      console.log(`✓ signed in as ${role} (${credential.email}) → ${input.base}`)
    } finally {
      await context.close()
    }
  }
  return states
}
