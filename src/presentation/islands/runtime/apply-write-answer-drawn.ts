/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the SERVER drew from an endpoint or a read model, after a write that
 * names no table (a route outside the tables, an answer with no receipt).
 *
 * Such a write says nothing of what those parts read, so each is drawn again:
 * the page is read once, with the reader's cookies and past every cache, and
 * each part takes the place of the one on screen, as the parts an action lists
 * to read again do (`refetch-server-rendered-region.ts`). The read is this
 * very page for this very reader, so it shows exactly what she may see.
 *
 * Which parts:
 *
 *  - on a page that marks what the server draws from a read
 *    (`data-sovrium-region`), each marked part. The browser is never told
 *    what a part reads, so one bound to a table is drawn again too. Where the
 *    page's navigation runs (`data-sovrium-navigation` on its root), the
 *    navigation is the one that draws them (`navigation/spa-nav-regions.ts`,
 *    which every write is announced or handed to), so that a page holding no
 *    island, which never loads the write runtime, is refreshed the same way
 *    and no page is read twice for one write;
 *  - on a console mounted on the app (its content region, which marks no part),
 *    each element the page names with an `id`, the outermost first: a list of
 *    facts, a header, a definition.
 *
 * A part is left as it is when it holds, or sits in, a mounted island (the
 * island reads for itself, and the write entry point reads it again), a
 * question the reader has open, or a message an action wrote there
 * (`role="status"`, `role="alert"`); when it holds text typed and not saved or
 * the focus of a text field; and when the page read again draws it exactly as
 * it stands. Every failure is silent: a refresh that
 * cannot be had leaves the page as it is, the write having been saved.
 *
 * Nothing is imported: this module rides in the write runtime, and the page's
 * own runtime fills what a part binds to the reader's session when asked by
 * event (`sovrium:fill-session`, `client-core-runtime.ts`).
 */

const REGION = 'data-sovrium-region'

/** The content region of a console mounted on the app (`api/runtime/content-partial.ts`). */
const MOUNTED_CONTENT = 'admin-surface-content'

/** A field whose value someone types. */
const TEXT_ENTRY = 'input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]'

/** A form field, as far as what it holds and what it was drawn with go. */
interface Field {
  readonly type?: string
  readonly value?: string
  readonly defaultValue?: string
  readonly checked?: boolean
  readonly defaultChecked?: boolean
  readonly options?: ArrayLike<{ readonly selected: boolean; readonly defaultSelected: boolean }>
  readonly closest: (selector: string) => unknown
}

/** Whether a field holds something other than what it was drawn with, in a form not saved since. */
export function changed(field: Field): boolean {
  if (field.type === 'hidden' || field.closest('form[data-saved]')) return false
  if (field.options !== undefined) {
    return Array.from(field.options).some((option) => option.selected !== option.defaultSelected)
  }
  return field.value !== field.defaultValue || field.checked !== field.defaultChecked
}

/** A part of the page, as far as what someone is typing in it goes. */
interface Typed {
  readonly contains: (node: Node) => boolean
  readonly querySelectorAll: (selector: string) => ArrayLike<unknown>
}

/**
 * Whether `part` holds what a redraw must not erase: something typed or
 * chosen and not saved, or the focus of a text field (`active`).
 */
export function holdsTyping(
  part: Typed,
  active: Element | null = globalThis.document?.activeElement ?? null
): boolean {
  if (active !== null && part.contains(active) && active.matches(TEXT_ENTRY)) return true
  return Array.from(part.querySelectorAll('input,textarea,select')).some((field) =>
    changed(field as Field)
  )
}

/** What a part holds, or sits in, that a redraw would break: an island, an open question, an action's message. */
const KEPT = '[data-island],[data-confirm-dialog],[role="status"],[role="alert"]'

/** Whether `part` may be drawn again: nothing of {@link KEPT}, nothing typed. */
const redrawable = (part: Element): boolean =>
  part.closest(KEPT) === null && part.querySelector(KEPT) === null && !holdsTyping(part)

/** This page read again: the document, and the headers it was answered with. */
export interface PageRead {
  readonly page: Document
  readonly headers: Headers
}

/**
 * This page read again, with the reader's cookies, or `undefined` when it
 * cannot be had here (the request fails, or the page moved elsewhere). Past
 * every cache: it is read to see a write that just landed. The one reader of
 * the page again, for this module and for the navigation's in-place refresh
 * (`navigation/spa-nav-refresh.ts`).
 *
 * SECURITY: the page is server-rendered through the same trusted pipeline as
 * the document on screen, and `DOMParser` builds it inert: a `<script>` in it
 * never runs.
 */
export async function readPageAgain(): Promise<PageRead | undefined> {
  try {
    const response = await fetch(window.location.href, {
      credentials: 'include',
      cache: 'no-store',
      mode: 'same-origin',
      headers: { Accept: 'text/html' },
    })
    if (!response.ok || response.redirected) return undefined
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    return { page, headers: response.headers }
  } catch {
    return undefined
  }
}

const readPage = async (): Promise<Document | undefined> => (await readPageAgain())?.page

/**
 * `fresh` in the place of what `live` holds. SECURITY (standing rule S2): the
 * markup was drawn a moment ago by the page's own renderer, for this reader,
 * as the document on screen was; assigning it as a string runs no script.
 */
function redraw(live: HTMLElement, fresh: Element): void {
  // eslint-disable-next-line no-param-reassign -- drawing a part again IS a DOM write
  live.innerHTML = fresh.innerHTML
  fillSession(live)
}

/** Ask the page's own runtime to fill what `root` binds to the reader's session, from a fresh read. */
function fillSession(root: Element): void {
  root.dispatchEvent(new CustomEvent('sovrium:fill-session', { bubbles: true }))
}

/** A part on screen, and how its fresh copy is found in the page read again. */
interface Part {
  readonly live: HTMLElement
  readonly freshIn: (page: Document) => Element | null
}

/** The marked parts of a page, each found again by its mark (16 base64url characters). */
const regionParts = (root: ParentNode): readonly Part[] =>
  [...root.querySelectorAll<HTMLElement>(`[${REGION}]`)].flatMap((live) => {
    const id = live.getAttribute(REGION) ?? ''
    return /^[\w-]+$/.test(id)
      ? [{ live, freshIn: (page: Document) => page.querySelector(`[${REGION}="${id}"]`) }]
      : []
  })

/** The named elements of a mounted console's content, the outermost that may be drawn again. */
function namedParts(content: Element): readonly Part[] {
  const named = [...content.querySelectorAll<HTMLElement>('[id]')].filter(redrawable)
  return named
    .filter((live) => !named.some((outer) => outer !== live && outer.contains(live)))
    .map((live) => ({ live, freshIn: (page: Document) => page.getElementById(live.id) }))
}

/**
 * The parts of the page on screen a write naming no table draws again, as the
 * write runtime sees them or, `navigating`, as the page's navigation does: a
 * page whose navigation runs leaves its marked parts to it.
 */
export function answerDrawnParts(page: Document = document, navigating = false): readonly Part[] {
  if (page.querySelector(`[${REGION}]`) !== null) {
    return navigating || !page.documentElement.hasAttribute('data-sovrium-navigation')
      ? regionParts(page).filter(({ live }) => redrawable(live))
      : []
  }
  const content = page.getElementById(MOUNTED_CONTENT)
  return content === null ? [] : namedParts(content)
}

/**
 * How many reads have left (a part is never drawn from a page read before the
 * one it shows), and the writes already drawn for, by mutation id. On the
 * page's global object, not in module variables: the write runtime and the
 * console's navigation (`navigation/spa-nav-controller.ts`) are two bundles,
 * each with its own copy of this module, and both hear one announced write.
 */
interface Drawn {
  turns: number
  readonly writes: Set<string>
}

const drawnOf = (): Drawn => {
  const scope = globalThis as typeof globalThis & Record<symbol, Drawn | undefined>
  return (scope[Symbol.for('sovrium-drawn-writes')] ??= { turns: 0, writes: new Set() })
}

/** The write drawn for: its mutation id, and whether its answer could not name every table. */
interface Drawing {
  readonly mutationId?: string | undefined
  readonly receipt?: { readonly incomplete?: boolean | undefined } | undefined
}

/**
 * Whether `write` is drawn for here: once per mutation id, whichever of the
 * page's listeners heard it first. A write with no id is drawn for each time.
 */
function claims(write: Drawing | undefined): boolean {
  const id = write?.mutationId
  if (id === undefined) return true
  const { writes } = drawnOf()
  if (writes.has(id)) return false
  writes.add(id)
  return true
}

/** Whether the write's answer could not name every table it changed. */
const incomplete = (write: Drawing | undefined): boolean => write?.receipt?.incomplete === true

/**
 * Draw again what the server drew from an endpoint or a read model, from one
 * read of the page. Resolves once the parts are in place, or at once on a page
 * that holds none. `navigating` when the page's navigation asks; `write`, the
 * write drawn for, drawn for once.
 *
 * A write whose answer could not name every table it changed (`incomplete`: a
 * person's account, her own picture) may have changed the reader's own facts,
 * so whatever the page fills from her session (her name, her picture, a field
 * prefilled with her address) is filled again from a fresh read of it, by the
 * page's own runtime (`sovrium:fill-session`), on a page drawing no such part
 * too.
 */
export async function redrawAnswerDrawn(
  read: () => Promise<Document | undefined> = readPage,
  navigating = false,
  write?: Drawing
): Promise<void> {
  if (typeof document === 'undefined' || !claims(write)) return
  if (incomplete(write)) fillSession(document.documentElement)
  if (answerDrawnParts(document, navigating).length === 0) return
  const drawn = drawnOf()
  drawn.turns += 1
  const turn = drawn.turns
  const page = await read()
  // A later write asked again: its read is the one drawn.
  if (page === undefined || turn !== drawnOf().turns) return
  // Judged again after the read: what was typed, opened or mounted meanwhile is the reader's.
  answerDrawnParts(document, navigating).forEach(({ live, freshIn }) => {
    const fresh = freshIn(page)
    if (fresh !== null && fresh.innerHTML !== live.innerHTML) redraw(live, fresh)
  })
}

/** A write as it is announced on the page (`write-sent.ts`). */
interface Announced {
  readonly receipt?: string | undefined
  readonly mutationId?: string | undefined
}

/** What an announced receipt (`X-Sovrium-Wrote`) says when it names no table, or `undefined`. */
function unnamed(receipt: string): { readonly incomplete: boolean } | undefined {
  try {
    const { tables, incomplete } = JSON.parse(receipt) as {
      readonly tables?: unknown
      readonly incomplete?: unknown
    }
    return Array.isArray(tables) && tables.length > 0
      ? undefined
      : { incomplete: incomplete === true }
  } catch {
    return undefined
  }
}

/**
 * A write announced on the bus, heard where the write runtime may not be
 * loaded: by a console's navigation (`navigation/spa-nav-controller.ts`) and
 * by an island that writes outside the tables (`file-upload/file-upload-submit.ts`).
 * When its answer names no table (a person's account, a share, a picture),
 * what the server drew is drawn again and, for an incomplete answer, what the
 * page fills from the reader's session. A page whose reading islands loaded
 * the write runtime hears it there too, and the write is drawn for once.
 */
export function redrawAnnounced(
  detail: Announced | undefined,
  read: () => Promise<Document | undefined> = readPage
): Promise<void> {
  const { receipt, mutationId } = detail ?? {}
  const told = receipt === undefined ? undefined : unnamed(receipt)
  if (told === undefined) return Promise.resolve()
  return redrawAnswerDrawn(read, false, { mutationId, receipt: told })
}
