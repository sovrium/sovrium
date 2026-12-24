/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { goesWhereWritten } from '@/domain/kernel/url/action-address-pin'
import {
  appendToastDismissControl,
  appendToastMessage,
  appendToastRetry,
  applyToastDesign,
  keepToastsClearOfFocus,
  markToastPoliteness,
  resolveToastDismissLabel,
} from '@/presentation/islands/runtime/toast-accessibility'
import {
  markToastTiming,
  resolveToastDuration,
} from '@/presentation/islands/runtime/toast-duration'

/**
 * The client runtime's toast, raised by the non-island controls (filter
 * forms, automation, auth and fetch buttons).
 */

// ─── Toast rendering ────────────────────────────────────────────────────────

// NOTE: this `showToast` (the `[data-sonner-toaster]` container variant) is
// intentionally NOT shared with `form-runtime.tsx`'s `renderToast`. That toast
// lives inside the `FORM_RUNTIME_SCRIPT` string-literal IIFE shipped verbatim
// as SSR source (no module system at its runtime), emits a different DOM shape
// (`data-form-toast`/`form-toast`), and its self-contained ~1.5 KB design is a
// documented FCP/byte-budget choice (see form-runtime.tsx header). Sharing
// would break that self-containment, so the two stay separate by design.

type ToastOptions = {
  /** A first line, read before the message. */
  title?: string
  variant?: string
  duration?: number
  actionLabel?: string
  actionUrl?: string
  /** A Retry: an `actionLabel` with no `actionUrl` runs this again (see `appendToastRetry`). */
  retry?: () => void
  /** A loading toast this one takes the place of: one toast that turns into its outcome. */
  replacing?: Element
}

function ensureToastContainer(): Element {
  let container = document.querySelector('[data-sonner-toaster]')
  if (!container) {
    container = document.createElement('div')
    container.setAttribute('data-sonner-toaster', '')
    container.setAttribute('data-toast-container', '')
    const el = container as HTMLElement
    el.style.position = 'fixed'
    el.style.right = '16px'
    el.style.zIndex = '9999'
    el.style.display = 'flex'
    el.style.flexDirection = 'column'
    el.style.gap = '8px'
    document.body.appendChild(container)
  }
  return container
}

/** The toast's action button: it posts to its URL, then the toast closes. */
function createActionButton(toast: Element, label: string, url: string): HTMLButtonElement {
  const actionBtn = document.createElement('button')
  actionBtn.type = 'button'
  actionBtn.textContent = label
  actionBtn.addEventListener('click', () => {
    void fetch(url, { method: 'POST' }).finally(() => {
      toast.remove()
    })
  })
  return actionBtn
}

/**
 * The toast's own control: the action button that posts to `actionUrl` — none
 * for an address nothing may be posted to — or, with no `actionUrl`, a Retry.
 */
function appendToastControl(toast: Element, options: ToastOptions): void {
  const { actionLabel, actionUrl, retry } = options
  if (!actionLabel) return
  if (actionUrl) {
    if (goesWhereWritten(actionUrl)) {
      toast.appendChild(createActionButton(toast, actionLabel, actionUrl))
    }
  } else if (retry) appendToastRetry(toast, { label: actionLabel, run: retry })
}

export function showToast(message: string, options: ToastOptions = {}): Element {
  const container = ensureToastContainer()
  const toast = document.createElement('div')
  toast.setAttribute('data-toast', '')
  markToastTiming(toast, options)
  applyToastDesign(toast, options.variant)

  // A failure interrupts; everything else waits its turn. Set BEFORE insertion,
  // so assistive technology sees an alert at the moment the toast arrives.
  markToastPoliteness(toast, options.variant)

  // This renderer already wrapped its message in a span. Marking that span is
  // the whole of the message-node contract here — the three other renderers had
  // to grow one, because a dismiss control inside `[data-toast]` joins the
  // element's `textContent` and merges with a bare text node.
  appendToastMessage(toast, message, options.title)

  appendToastControl(toast, options)

  // Dismissal is the shared policy, never a local rule: an explicit `duration`
  // wins, an error/destructive toast persists, a toast that really rendered an
  // action button persists, everything else expires on the documented default.
  // `hasAction` mirrors the condition that built the button above — an
  // `actionLabel` with no `actionUrl` renders nothing, so it must not buy
  // persistence for a toast the reader has no control to act on.
  const dismissAfter = resolveToastDuration({
    duration: options.duration,
    variant: options.variant,
    hasAction: Boolean(options.actionLabel && (options.actionUrl || options.retry)),
  })

  // A toast that never expires gets the control that removes it — and the toast
  // is assembled completely before it is inserted, so a live region announces
  // it once rather than once per child.
  // A loading toast waits for the answer that replaces it: no timer, no close.
  const place = (): Element => {
    const { replacing } = options
    if (replacing?.parentNode === container) container.replaceChild(toast, replacing)
    else container.appendChild(toast)
    keepToastsClearOfFocus(container)
    return toast
  }
  if (options.variant === 'loading') return place()
  if (dismissAfter === undefined) {
    appendToastDismissControl(toast, resolveToastDismissLabel(container))
    return place()
  }
  window.setTimeout(() => {
    toast.remove()
  }, dismissAfter)
  return place()
}

/**
 * Show the toast a button's `data-on-<outcome>-*` attributes declare, if any:
 * its message, its title and its variant. `started` is the server's own words
 * for an awaited run that outlasts the request.
 */
export function showOutcomeToast(button: Element, outcome: 'success' | 'error' | 'started'): void {
  const read = (part: string): string | undefined =>
    button.getAttribute(`data-on-${outcome}-${part}`) ?? undefined
  const message = read('message')
  if (message) showToast(message, { variant: read('variant'), title: read('title') })
}
