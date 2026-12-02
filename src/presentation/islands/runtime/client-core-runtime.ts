/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The client runtime's `core` feature, lazily imported by `islands/client.ts`
 * (`/assets/client.js`) and split into `/assets/client-chunks/`. It initializes
 * on evaluation, once per document. Provides toast notifications and
 * filter form handling.
 *
 * Auth and CRUD form handling has been migrated to React islands:
 * - AuthFormIsland (src/presentation/islands/auth-form-island.tsx)
 * - CrudFormIsland (src/presentation/islands/crud-form-island.tsx)
 *
 * This script handles remaining non-island interactivity:
 * - Toast notifications
 * - Filter/search/sort form submission (URL param updates)
 * - Standalone `type: 'fetch'` button dispatch (incl. its dispatch modes +
 *   the inline confirm gate) via the shared `executeFetchAction` runtime
 * - The `fill` action, from a button or an island's `sovrium:fill` event
 * - The `seek` action, from a button or an island's `sovrium:seek` event
 * - The `clipboard` action, from a button
 * - The page's `print` action, from a button (its code is a split chunk)
 *
 * Everything here binds through {@link delegate} — one listener on `document`,
 * matched per event — rather than by sweeping the document for elements at load
 * and attaching to each. Read that function before adding a handler: the
 * distinction is what decides whether a control keeps working after the markup
 * around it is replaced.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { setupAwaitingScriptControls } from '@/presentation/islands/runtime/awaiting-script-controls'
import { setupEndpointFormHandlers } from '@/presentation/islands/runtime/endpoint-form-runtime'
import { setupNativeSelectPublishers } from '@/presentation/islands/runtime/native-select-publisher'
import { setupSearchInputPublishers } from '@/presentation/islands/runtime/search-input-publisher'
import { hydrateSessionBindings } from '@/presentation/islands/runtime/session-resolver'
import { runErrorOutcome, runSuccessOutcome } from './action-outcome'
import { sendPress, type PressFollowUp } from './automation-press-headers'
import { delegate, bindActionButtons, parseActionInput } from './client-event-delegate'
import { warnInBrowser } from './client-log'
import { showToast } from './client-toast'
import { setupClipboardHandlers } from './clipboard-runtime'
import { applyFetchSuccessEffects } from './fetch-action-effects'
import { substituteResponse } from './fetch-action-substitution'
import { dispatchToastResponse, setupFetchButtonHandlers } from './fetch-button-runtime'
import { setupFillHandlers } from './fill-runtime'
import { withPending } from './pending-control'
import { setupSeekHandlers } from './seek-runtime'
import { reloadOnceForStaleChunk } from './stale-chunk-reload'
import { exitLeavesPage, exitOutcome, judgeSuccessExit } from './success-exit'

// ─── Filter/search/sort form handling ───────────────────────────────────────

function applySearchFilter(url: URL, data: Record<string, FormDataEntryValue>): void {
  const query = String(data.q || data.query || '')
  if (query) {
    url.searchParams.set('q', query)
  } else {
    url.searchParams.delete('q')
  }
  url.searchParams.set('page', '1')
}

function applySortFilter(url: URL, data: Record<string, FormDataEntryValue>): void {
  const sortBy = String(data.sortBy || '')
  const sortOrder = String(data.sortOrder || 'asc')
  if (sortBy) {
    url.searchParams.set('sortBy', sortBy)
    url.searchParams.set('sortOrder', sortOrder)
  }
}

function handleFilterAction(method: string, data: Record<string, FormDataEntryValue>): void {
  const url = new URL(window.location.href)

  switch (method) {
    case 'search':
      applySearchFilter(url, data)
      break
    case 'sort':
      applySortFilter(url, data)
      break
    case 'paginate':
      url.searchParams.set('page', String(data.page || '1'))
      break
    default:
      warnInBrowser('sovrium', `Unknown filter method: ${method}`)
      return
  }

  // The address is this page's own with new query parameters; it still goes
  // through the canonical same-origin check before the browser follows it.
  const target = toSafeRedirectPath(`${url.pathname}${url.search}${url.hash}`)
  if (target !== undefined) window.location.assign(target)
}

// ─── Form dispatch (filter only) ────────────────────────────────────────────

function setupFilterFormHandlers(): void {
  // The form comes from the MATCH, not from `event.currentTarget`: under
  // delegation `currentTarget` is the document, and reading the form off it is
  // how a delegated handler silently starts submitting the wrong thing.
  delegate<HTMLFormElement>('submit', 'form[data-action-type="filter"]', (form, event) => {
    event.preventDefault()
    const actionMethod = form.getAttribute('data-action-method') || 'search'
    handleFilterAction(actionMethod, Object.fromEntries(new FormData(form)))
  })
}

/**
 * Show the toast a button's `data-on-<outcome>-*` attributes declare, if any.
 * `started` is the server's own words for an awaited run that outlasts the request.
 */
function showOutcomeToast(button: Element, outcome: 'success' | 'error' | 'started'): void {
  const message = button.getAttribute(`data-on-${outcome}-message`)
  if (message) {
    showToast(message, { variant: button.getAttribute(`data-on-${outcome}-variant`) ?? undefined })
  }
}

/**
 * The automation button. The press route answers 200 whatever the run did and
 * carries the run's outcome in its body, so an awaited press reads the body:
 * `onSuccess` unless the run `failed`, `onError` when it did. A refused press
 * (non-2xx) or a network failure shows `onError` in either mode; a
 * fire-and-forget press shows `onSuccess` once its start is ACCEPTED — never
 * before the POST has answered, so a refused start never says "done". An
 * awaited press answered `202` (its run outlasts the request) shows neither:
 * it says, in the page language, that the run goes on in the background.
 *
 * From the press to that answer the button is pending (`withPending`): the
 * word is `data-action-pending-label`, resolved by the server in the page
 * language. An error gives it back with the focus on it, then `onError`.
 */
async function pressAutomation(
  button: HTMLElement,
  name: string,
  after: PressFollowUp
): Promise<{ readonly sent: 'success' | 'error'; readonly body?: unknown } | undefined> {
  const awaitValue = button.getAttribute('data-action-await') === 'true'
  const inputData = parseActionInput(button.getAttribute('data-action-input'))
  // A button drawn on a record names it, so the server judges the press on it.
  const press = button.hasAttribute('data-action-press')
    ? parseActionInput(button.getAttribute('data-action-press'))
    : undefined
  try {
    // What its run wrote refreshes the page in place, unless the page is drawn again anyway.
    const response = await sendPress(
      name,
      JSON.stringify(press === undefined ? { inputData } : { inputData, press }),
      after
    )
    const body = (await response.json().catch(() => undefined)) as
      { readonly status?: unknown } | undefined
    const started = awaitValue && response.status === 202
    // An awaited run answered `202` has neither succeeded nor failed yet: no outcome
    // follows, only the words the server stamped in the page language.
    if (started) return void showOutcomeToast(button, 'started')
    const failed = !response.ok || (awaitValue && body?.status === 'failed')
    return { sent: failed ? 'error' : 'success', body }
  } catch {
    // Network/dispatch failure: the automation did not run.
    return { sent: 'error' }
  }
}

/**
 * A success then redraws the page when `data-on-success-reload` asks, through
 * the same effects a fetch action runs (what the run wrote is refreshed on the
 * page by the write itself),
 * closes the overlay the button sits in and moves on, as its
 * `data-on-success-close` / `-navigate` ask (`action-outcome.ts`); a success
 * that leaves or redraws the page keeps the button pending until it goes.
 */
function setupAutomationButtonHandlers(): void {
  bindActionButtons('automation', async (button) => {
    const name = button.getAttribute('data-action-name')
    if (!name) return
    const label = button.getAttribute('data-action-pending-label') ?? 'Running…'
    const navigate = button.getAttribute('data-on-success-navigate') ?? undefined
    // Drawn only when asked for (`successExitAttributes`): present means `reload: true`.
    const reload = button.hasAttribute('data-on-success-reload')
    const allowOrigins = button.getAttribute('data-on-success-allow-origins')?.split(' ')
    // `$response.<path>` reads the run's answer, judged before anything is shown.
    const exitOf = (body: unknown) =>
      judgeSuccessExit(
        navigate,
        navigate === undefined ? undefined : substituteResponse(navigate, body),
        allowOrigins
      )
    const keepPending = (press: { readonly sent: string; readonly body?: unknown } | undefined) =>
      press?.sent === 'success' && (reload || exitLeavesPage(exitOf(press.body)))
    const pressed = await withPending(button, { label, keepPending }, () =>
      pressAutomation(button, name, { reload })
    )
    if (pressed === undefined) return
    const exit = pressed.sent === 'success' ? exitOf(pressed.body) : 'refused'
    if (exit === 'refused') return runErrorOutcome(button, () => showOutcomeToast(button, 'error'))
    runSuccessOutcome(button, {
      toast: () => showOutcomeToast(button, 'success'),
      effects: () => applyFetchSuccessEffects({ reload }, undefined, button),
      close: button.getAttribute('data-on-success-close') === 'true',
      ...exitOutcome(exit),
    })
  })
}

// ─── Auth button handling (logout) ───────────────────────────────────────────

function setupAuthButtonHandlers(): void {
  bindActionButtons('auth', async (button) => {
    const method = button.getAttribute('data-auth-method')
    // Only the logout flow is button-driven; login/signup/reset are form-based
    // and handled by the auth-form island.
    if (method !== 'logout') return
    const navigate = button.getAttribute('data-auth-navigate')
    try {
      // Better Auth sign-out endpoint clears the session cookie. Using the
      // same-origin endpoint directly keeps the always-loaded client bundle
      // free of the better-auth/client dependency.
      await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      // Forget this browser's language choice: the next person reads the default
      localStorage.removeItem('sovrium_language')
    } finally {
      // The target comes off a DOM attribute, so what reaches `location` is a
      // path the URL parser REBUILT — never the attribute itself. A bare
      // leading-slash test would let `//evil.com` through as a
      // protocol-relative URL.
      const target = toSafeRedirectPath(navigate)
      if (target !== undefined) {
        window.location.assign(target)
      }
    }
  })
}

// ─── Session-bound chrome (client-side identity resolution) ───────────────────

/**
 * Fill every session-bound marker on the page with the SIGNED-IN caller's OWN
 * values — `data-session-template` text and `data-session-avatar` discs alike.
 *
 * Resolution stays CLIENT-side, from the caller's own session, and an anonymous
 * caller resolves to the EMPTY string. That is the security invariant rather
 * than an implementation detail: a page carrying a server-resolved identity is
 * cacheable, and a cached identity is one user's name served to the next.
 *
 * The work itself lives in `session-resolver.ts`, beside the fetch, so a
 * surface that mounts AFTER this page-load pass — a lazily-hydrated island
 * injecting its own trigger content — re-runs the same fill instead of growing
 * a second one. A region an app's in-page navigation swapped in asks for its
 * own pass with a bubbling `sovrium:fill-session` (`spa-nav-engine.ts`).
 */
function setupSessionBoundChrome(): void {
  hydrateSessionBindings(document)
  document.addEventListener('sovrium:fill-session', (event) => {
    if (event.target instanceof Element) hydrateSessionBindings(event.target)
  })
}

/**
 * A form's toast the server drew on the page its document POST landed on
 * (`api/runtime/form-flash.ts`), handed to the runtime's own toast so it is
 * timed and dismissible like any other.
 */
function adoptFormFlashToasts(): void {
  document.querySelectorAll<HTMLElement>('[data-toast][data-form-flash]').forEach((flash) => {
    const message = flash.querySelector('[data-toast-message]')?.textContent ?? ''
    const { variant } = flash.dataset
    flash.remove()
    if (message !== '') showToast(message, variant === undefined ? {} : { variant })
  })
}

/**
 * A list the server draws through a row template, on a shared-filter channel,
 * redrawn in place when the channel changes (`channel-region-refresh.ts`). A
 * split chunk that follows the page's regions as it loads, fetched only on a
 * page holding one, as few do.
 */
function followChannelRegions(): void {
  if (document.querySelector('[data-channel-region]'))
    void import('./channel-region-refresh').catch(reloadOnceForStaleChunk)
}

/**
 * The page's `print` action: its code is a split chunk fetched on the first
 * press (`print-runtime.ts`), handed the core's toast so it imports nothing.
 */
function setupPrintHandlers(): void {
  bindActionButtons('print', (button) => {
    void import('./print-runtime')
      .then(({ printPage }) => printPage(button, showToast))
      .catch(reloadOnceForStaleChunk)
  })
}

// ─── Initialization ─────────────────────────────────────────────────────────

function initClientRuntime(): void {
  setupFilterFormHandlers()
  setupAutomationButtonHandlers()
  setupAuthButtonHandlers()
  setupFetchButtonHandlers()
  setupFillHandlers()
  setupSeekHandlers()
  setupClipboardHandlers()
  setupPrintHandlers()
  setupEndpointFormHandlers(dispatchToastResponse)
  setupSessionBoundChrome()
  setupNativeSelectPublishers()
  setupSearchInputPublishers()
  followChannelRegions()
  adoptFormFlashToasts()
  setupAwaitingScriptControls()
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initClientRuntime)
} else {
  initClientRuntime()
}
