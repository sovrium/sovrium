/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a toast is READ and CLEARED by an operator who is not holding a mouse.
 *
 * The sibling seam to `runtime/toast-duration.ts`, and it exists for the same
 * reason: two renderers raise a `[data-sonner-toaster]` toast — `runtime/toast.ts`
 * (the shared island renderer) and `client.ts#showToast` (the richer variant with
 * an action button) — and they must not import each other, because `client.ts` is
 * the always-loaded client bundle and pulling the island renderer into it would
 * be a payload regression. This module is what they share instead: DOM helpers
 * with no renderer knowledge, importable from both.
 *
 * THREE THINGS IT OWNS, all of them consequences of one defect:
 *
 *  1. **The message gets its own node.** A dismiss control inside `[data-toast]`
 *     joins that element's `textContent`, so a bare `<div data-toast>message</div>`
 *     makes every exact-text assertion in the product read
 *     `Could not save the task.×`. `[data-toast-message]` is the node an exact
 *     read is addressed to instead, and it is emitted by every renderer —
 *     including the two SSR string runtimes that own no dismissal policy — so a
 *     caller can address it without knowing which renderer built the toast.
 *  2. **A toast that never expires carries a way out.** Only that one: a toast
 *     already on a timer has a way out, the published docs describe no control
 *     on it, and adding one would rewrite the text of every toast in the
 *     product. The caller decides — it is the caller that resolved
 *     `resolveToastDuration` — and passes the verdict in.
 *  3. **A failure is announced with a failure's urgency.** See
 *     {@link ASSERTIVE_VARIANTS}.
 *
 * WHY THE ANNOUNCEMENT MOVES ONTO THE TOAST rather than onto the container:
 * the container is built ONCE and reused for every toast that follows, so there
 * is no single element whose politeness can be set per toast. The two available
 * shapes were a second container per politeness, or a live region on the toast
 * itself. The first is refused — a page that declares `page.toasts` must serve
 * exactly ONE standing container, and a second one makes the selector union
 * `[data-toast-container], [role="status"], [aria-live="polite"]` match twice,
 * reddening eight strict reads in `action-feedback.spec.ts` on a strict-mode
 * violation rather than on anything they test. The container is therefore no
 * live region itself — an alert inside a polite region is announced twice. The second is also the one screen
 * readers handle reliably: `role="alert"` announces on insertion and is the
 * best-supported assertive pattern there is, whereas flipping a standing
 * region's `aria-live` at the same moment as inserting its content is a known
 * anti-pattern — assistive technology samples politeness when the region is
 * registered, so the new value routinely arrives too late to apply.
 */

/**
 * Variants announced ASSERTIVELY, interrupting whatever is being read.
 *
 * The same two names `resolveToastDuration` refuses to put on a timer, and for
 * the same reason: a failure the operator never read is a failure that did not
 * happen. It is NOT imported from there — that module owns timing, this one
 * owns announcement, and a toast could one day persist without being urgent (a
 * toast carrying an action button already does).
 *
 * Everything else stays polite. A blanket switch to assertive is not the fix: it
 * would make every success confirmation interrupt the screen reader, trading a
 * missed failure for a constant one.
 */
const ASSERTIVE_VARIANTS: ReadonlySet<string> = new Set(['error', 'destructive'])

/** The English fallback for the dismiss control's accessible name. */
export const DEFAULT_TOAST_DISMISS_LABEL = 'Dismiss'

/** Whether a toast of this variant interrupts the screen reader. */
function isAssertiveToastVariant(variant?: string): boolean {
  return ASSERTIVE_VARIANTS.has(variant ?? '')
}

/** One `data-toast-<name>` attribute the server wrote on `<html>`, or `null`. */
const pageToastAttribute = (name: string): string | null =>
  document.documentElement.getAttribute(`data-toast-${name}`)

/**
 * Read the localized dismiss label the server wrote for this page.
 *
 * The label reaches the browser as an SSR attribute — the same server→client
 * channel every other island label uses — because a control whose accessible
 * name is hard-coded English announces the wrong word on a French page. A page
 * that declares `page.toasts` serves it on its container (`PageToastContainer`);
 * every page serves it on `<html>` as `data-toast-dismiss-label` when it is not
 * the English default, so a container built on the client names the control in
 * the page language too (`page-toast-attributes.ts`).
 */
export function resolveToastDismissLabel(container: Element): string {
  const declared =
    container.getAttribute('data-dismiss-label') ?? pageToastAttribute('dismiss-label')
  return declared?.trim() ? declared : DEFAULT_TOAST_DISMISS_LABEL
}

/**
 * Put `design.components.toast` on a toast: the variant's classes when the page
 * declared some for it, else the classes every toast takes (a toast with no
 * variant asks for `class-undefined`, which no page writes). The server writes
 * both on `<html>` (`page-toast-attributes.ts`), since no renderer here can
 * read the app's `design`.
 */
export function applyToastDesign(toast: Element, variant?: string): void {
  const classes = pageToastAttribute(`class-${variant}`) ?? pageToastAttribute('class')
  if (classes) toast.setAttribute('class', classes)
}

/**
 * One part of the toast, `toast-<part>`, with the classes the page's
 * `design.components.toast` gives that part (written on `<html>` by the server).
 */
const appendToastPart = (toast: Element, part: string, text = ''): Element => {
  const span = document.createElement('span')
  span.setAttribute('data-slot', `toast-${part}`)
  const classes = pageToastAttribute(`class-${part}`)
  if (classes) span.setAttribute('class', classes)
  span.textContent = text
  return toast.appendChild(span)
}

/**
 * Give the toast its text: the tone's icon (painted by the stylesheet for a
 * status tone, and hidden from assistive technology), then the title when it
 * has one, so the title is read first, then the message.
 *
 * Appended rather than assigned to `textContent`, so a caller may add a control
 * beside it without the two texts merging into one unreadable string.
 */
export function appendToastMessage(toast: Element, message: string, title?: string): void {
  appendToastPart(toast, 'icon').setAttribute('aria-hidden', 'true')
  if (title) appendToastPart(toast, 'title', title)
  appendToastPart(toast, 'description', message).setAttribute('data-toast-message', '')
}

/**
 * Make the toast its own live region, of the urgency its variant asks for.
 *
 * An urgent toast is `role="alert"` and nothing else: its implicit `aria-live`
 * is already assertive, and pairing the two makes some assistive technology
 * announce twice. Every other toast is a polite `role="status"`. The container
 * around them is no live region at all, so each toast is announced exactly
 * once, by itself (WCAG 4.1.3).
 */
export function markToastPoliteness(toast: Element, variant?: string): void {
  const urgent = isAssertiveToastVariant(variant)
  toast.setAttribute('role', urgent ? 'alert' : 'status')
  if (!urgent) toast.setAttribute('aria-live', 'polite')
}

/**
 * Give a toast that never expires a control that removes it.
 *
 * A real `<button type="button">`, so it is in the tab order without anyone
 * having to remember a `tabindex` — a control a keyboard operator cannot REACH
 * leaves them with exactly the permanent toast this exists to remove. The
 * accessible name comes from `aria-label` rather than from the glyph, so the
 * label stays localizable while the visible affordance stays the conventional
 * multiplication sign.
 *
 * Removes ONLY its own toast. Clearing the failure an operator has read must
 * not clear the one they have not.
 */
export function appendToastDismissControl(toast: Element, label: string): void {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('data-toast-dismiss', '')
  button.setAttribute('aria-label', label)
  button.textContent = '×'
  button.addEventListener('click', () => {
    toast.remove()
  })
  toast.appendChild(button)
  installToastEscapeDismiss()
}

/** What a toast's Retry runs: its label, and the action to run again. */
export interface ToastRetry {
  readonly label: string
  readonly run: () => void
}

/**
 * What a failure toast carries after its message: `decorate` appends the
 * caller's own detail (a console's request id), then the Retry follows.
 */
export interface ToastControls {
  readonly retry?: ToastRetry | undefined
  readonly decorate?: ((toast: Element) => void) | undefined
}

/**
 * Append a Retry to a failure toast: pressing it removes the toast and runs the
 * failed action again, which raises its own toast for the new outcome. Shared
 * by both renderers, so a Retry reads and behaves the same whichever drew it.
 */
export function appendToastRetry(toast: Element, retry: ToastRetry): void {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('data-toast-action', '')
  button.textContent = retry.label
  button.addEventListener('click', () => {
    toast.remove()
    retry.run()
  })
  toast.appendChild(button)
}

/**
 * Let `Escape` clear the most recent dismissible toast.
 *
 * Installed lazily by {@link appendToastDismissControl} and at most once per
 * document, so a page that never raises a persistent toast never registers a
 * key handler. The listener reads the DOM rather than any renderer's state, so
 * it clears a toast whichever renderer built it.
 *
 * The "already installed" flag is an attribute on `<body>` and NOT a
 * module-level boolean, which is the one thing here that looks like it could be
 * simplified and cannot. This module is imported by BOTH `client.ts` (bundled
 * into `client-bundle.js`) and `runtime/toast.ts` (bundled into the island
 * chunks), and a page can load both — two bundles, two module instances, two
 * copies of any module-level state. A boolean would therefore install the
 * handler twice and `Escape` would clear TWO toasts at once, silently taking
 * the unread one with the read one. The DOM is the only state the two bundles
 * actually share.
 *
 * It is deliberately NOT installed at module load: the keyboard route exists so
 * that dismissing does not depend on reaching the control first, and a handler
 * with nothing to dismiss should not be in the way of anything else that reads
 * `Escape`. For the same reason it neither prevents the default nor stops
 * propagation, and returns immediately when no dismissible toast is up — a
 * dialog's own `Escape` handling has to keep working while a toast is on screen.
 */
export function installToastEscapeDismiss(): void {
  if (typeof document === 'undefined') return
  if (document.body.hasAttribute('data-toast-escape-bound')) return
  document.body.setAttribute('data-toast-escape-bound', 'true')
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    dismissMostRecentToast()
  })
}

/**
 * Remove the last toast in the container that carries a dismiss control.
 *
 * "Last" is DOM order, which is insertion order: renderers append, so the most
 * recent toast is the final one. A toast without a control is skipped rather
 * than removed — it is on a timer, and expiring it early is not what `Escape`
 * was pressed for.
 */
function dismissMostRecentToast(): void {
  const dismissible = document.querySelectorAll('[data-toast]:has([data-toast-dismiss])')
  dismissible[dismissible.length - 1]?.remove()
}

/**
 * Lift a pinned toast region clear of the control that has focus.
 *
 * A refused submit hands the focus back to its button before the failure is
 * toasted, and a toast region pinned to the corner could land right over that
 * button — the one control the reader is about to press again. So once a toast
 * is in, the region is measured against the focused control and, when the two
 * overlap, raised to sit just above it. Each new toast measures again from the
 * stylesheet's own corner, so the lift never outlives the layout it answered.
 * A region the page draws in its own flow is not pinned, and is left alone.
 */
export function keepToastsClearOfFocus(container: Element): void {
  const region = container as HTMLElement
  if (getComputedStyle(region).position !== 'fixed') return
  region.style.bottom = ''
  const focused = document.activeElement
  if (!(focused instanceof HTMLElement) || focused === document.body) return
  const control = focused.getBoundingClientRect()
  const toasts = region.getBoundingClientRect()
  const overlaps =
    control.left < toasts.right &&
    toasts.left < control.right &&
    control.top < toasts.bottom &&
    toasts.top < control.bottom
  if (overlaps) region.style.bottom = `${Math.ceil(window.innerHeight - control.top + 8)}px`
}
