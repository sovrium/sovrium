/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { executeFetchAction } from '@/presentation/islands/runtime/action-executor'
import {
  createGateButton,
  openFetchConfirmObjectGate,
  parseConfirmObjectConfig,
  resolveGateLabels,
} from '@/presentation/islands/runtime/confirm-gate-runtime'
import { runErrorOutcome } from './action-outcome'
import { bindActionButtons, readActionConfig } from './client-event-delegate'
import { showToast } from './client-toast'
import { fetchSuccessLeaves } from './fetch-action-effects'
import { substituteResponse } from './fetch-action-substitution'
import { makeElement } from './make-element'
import { withPending } from './pending-control'
import { releaseHeldRegions } from './refetch-server-rendered-region'
import { reloadOnceForStaleChunk } from './stale-chunk-reload'
import type { AccountRefusal } from './account-hold-dialog'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/**
 * Standalone `type: 'fetch'` buttons: their config, their dispatch through
 * the shared `executeFetchAction` runtime, the toast they answer with, and
 * the inline confirm gate a prompted button opens first.
 */

// ─── Fetch button handling ──────────────────────────────────────────────────

type FetchToastResponse = {
  type?: 'toast'
  // Absent from an `onError` that answers with `status` instead of a toast.
  message?: string
  title?: string
  variant?: string
  duration?: number
  actionLabel?: string
  actionUrl?: string
  loadingMessage?: string
}

/**
 * Raise a fetch toast. A failure's carries the `body` that failed, which its
 * message may quote (`$response.message`); without one, or for an absent path,
 * it reads empty.
 *
 * A toast left with no message is not raised, but for a failure's (it comes
 * with a `retry`): a server that never answered still shows the alert and its
 * Retry. A failure answered with an EMPTY `message` is one the page has said
 * itself (`organization-changed-script.ts`), and says nothing more. The caller
 * ends the toast it hands as `replacing` when none takes its place.
 */
export function dispatchToastResponse(
  response: FetchToastResponse | undefined,
  replacing?: Element,
  retry?: () => void,
  body?: unknown
): void {
  if (response?.message === undefined) return
  const message = substituteResponse(response.message, body)
  if (message || (retry && (body as { readonly message?: unknown } | undefined)?.message !== ''))
    showToast(message, { ...response, retry, replacing })
}

/**
 * The loading toast a fetch shows while its request is open, when its toast
 * declares a `loadingMessage`; the outcome toast later takes its place.
 */
const showLoadingToast = (config: FetchAction): Element | undefined => {
  const toasts = [config.onSuccess, config.onError] as readonly (FetchToastResponse | undefined)[]
  const message = toasts.find((toast) => toast?.loadingMessage !== undefined)?.loadingMessage
  return message === undefined ? undefined : showToast(message, { variant: 'loading' })
}

/**
 * The inline destructive-confirm `alertdialog` shown when a standalone fetch
 * button carries a top-level `confirm`. Mirrors the data-table per-row gate
 * (`islands/data-table/action-cell.tsx`): a non-modal `role="alertdialog"`
 * (plain `<div>`, never inerts the page) whose accessible name IS the prompt and
 * whose confirm affordance re-uses the button's label; confirming dispatches,
 * cancelling dismisses the gate WITHOUT firing the action. The trigger button
 * stays in the DOM so the gate can be re-opened after a cancel.
 *
 * The two affordance labels arrive together in `labels` because they are one
 * decision — the gate's language — and passing them as separate positional
 * arguments is how a caller ends up supplying one and defaulting the other.
 */
function openFetchConfirmGate(
  trigger: HTMLButtonElement,
  message: string,
  labels: { readonly confirm: string; readonly cancel: string },
  onConfirm: () => unknown
): void {
  const { confirm: confirmLabel, cancel: cancelLabel } = labels
  // Guard against stacking a second gate when the trigger is clicked twice.
  if (trigger.nextElementSibling?.hasAttribute('data-confirm-dialog')) return

  const dialog = makeElement(
    'div',
    {
      role: 'alertdialog',
      'aria-modal': 'false',
      'aria-label': message,
      'data-confirm-dialog': '',
      class: 'border-border bg-card mt-2 flex items-center gap-2 rounded-md border p-2',
    },
    makeElement('span', { class: 'text-foreground-subtle text-sm' }, message)
  )

  // Cancel first, the verb after it, as every confirm orders them. The visible
  // text and the accessible name are set from the SAME resolved string, never
  // two separate literals, which would be two places for the language to drift
  // independently.
  dialog.append(
    createGateButton({
      label: cancelLabel,
      ariaLabel: cancelLabel,
      className:
        'border-border text-foreground-subtle hover:bg-muted rounded-md border px-2 py-1 text-sm transition-colors',
      onClick: () => {
        dialog.remove()
        releaseHeldRegions()
      },
    }),
    createGateButton({
      label: confirmLabel,
      className:
        'bg-error-bg text-error-fg rounded-md px-2 py-1 text-sm font-medium transition-opacity hover:opacity-90',
      onClick: () => {
        dialog.remove()
        releaseHeldRegions(onConfirm())
      },
    })
  )

  trigger.insertAdjacentElement('afterend', dialog)
}

/**
 * Whether an account's deletion was refused because it is the only owner of an
 * organisation: a dialog says so in place of the failure's toast. Its code is
 * fetched only then, and only a button of an app with organisations carries
 * the words (`account-deletion-stamp.ts`).
 */
function heldBack(button: HTMLButtonElement, body: unknown): boolean {
  const words = button.dataset.accountHold
  if (!words || (body as AccountRefusal | undefined)?.reason !== 'last-owner') return false
  void import('./account-hold-dialog')
    .then(({ openAccountHoldDialog }) => openAccountHoldDialog(words, body as AccountRefusal))
    .catch(reloadOnceForStaleChunk)
  return true
}

/**
 * Open a record button's picker (`edit-select-menu.ts`), and send its pick as
 * the record's value of the edited field.
 *
 * The menu is a split chunk fetched on the first press of such a button: few
 * pages carry one, and every page loads this runtime. A chunk a newer release
 * replaced reloads the page once, as the loader's own features do.
 */
function openPicker(
  button: HTMLButtonElement,
  raw: string,
  send: (record: Record<string, unknown>) => void
): void {
  import('./edit-select-menu')
    .then(({ parseEditSelectPicker, togglePickerMenu }) => {
      const picker = parseEditSelectPicker(raw)
      if (picker) togglePickerMenu(button, picker, (value) => send({ [picker.field]: value }))
    })
    .catch((error: unknown) => {
      if (!reloadOnceForStaleChunk(error)) throw error
    })
}

type Send = (request?: FetchAction) => ReturnType<typeof executeFetchAction>

/**
 * How a button sends its act. One marked with the `words` of a passkey dialog
 * goes through the module that asks an administrator for her passkey, loaded by
 * the press (`passkey-ask-stamp.ts` marks it).
 */
const sendAsking = (
  words: string | undefined,
  action: FetchAction,
  send: Send,
  again: () => void
): Send =>
  words
    ? () =>
        import('./passkey-confirm-dialog').then(
          ({ sendWithPasskey }) => sendWithPasskey(words, action, send, again),
          (error: unknown) => (reloadOnceForStaleChunk(error) ? undefined : send())
        )
    : send

/**
 * Run a press past the confirmation its button carries, at once when it carries
 * none. What `run` returns goes back to the gate, which holds the regions of
 * the page until it settles.
 */
function pressPastGate(button: HTMLButtonElement, run: () => unknown): void {
  // A top-level button `confirm` rides on `data-confirm` (string form) or
  // `data-confirm-config` (object form). It is a button-level gate distinct from
  // the action's own `confirm` flag, so it opens the inline gate before dispatch.
  const confirmObject = parseConfirmObjectConfig(button.getAttribute('data-confirm-config'))
  if (confirmObject) {
    openFetchConfirmObjectGate(button, confirmObject, run)
    return
  }
  const confirmMessage = button.getAttribute('data-confirm')
  if (confirmMessage) {
    // Same precedence chain as the OBJECT gate, resolved by the SAME function —
    // this gate's only difference is that its highest-priority override is the
    // renderer's `data-confirm-label` attribute rather than a config field. The
    // chain must not fork: a fork is how the two ends came to disagree and put
    // an "Annuler" beside an author's English affirm label.
    const labels = resolveGateLabels(button, {
      confirmLabel: button.getAttribute('data-confirm-label'),
    })
    openFetchConfirmGate(button, confirmMessage, labels, run)
    return
  }
  run()
}

/**
 * A `type: 'toast'` button is the fetch button with nothing to fetch: it raises
 * the toast its action carries, through the same toast path.
 */
function setupToastButtonHandlers(): void {
  bindActionButtons('toast', (button) => {
    const config = readActionConfig<FetchToastResponse>(button)
    if (typeof config.message === 'string') dispatchToastResponse(config)
  })
}

export function setupFetchButtonHandlers(): void {
  setupToastButtonHandlers()
  bindActionButtons('fetch', (button) => {
    // The whole action object, serialized by the server: handed verbatim to the
    // shared executor rather than rebuilt from flat attributes.
    const config = readActionConfig<FetchAction>(button) as FetchAction
    if (config.type !== 'fetch') return

    // Dispatch through the SHARED action runtime so every dispatch mode (the default
    // `fetch`, plus `navigate` / `download` / `oauth`) behaves identically to the
    // data-table action path. No `renderToast` is injected: the executor reports
    // success via its returned `{ ok }`, and the rich `onSuccess` / `onError`
    // toast (incl. `duration` / `actionLabel` / `actionUrl`) is rendered here so
    // those fields — which the executor's bare `renderToast(message, variant)`
    // would drop — are preserved. The executor itself applies the additive
    // `onSuccess.status` client-state effect on success.
    //
    // While the request is open the button is pending (`withPending`) when the
    // server stamped it an in-flight word — every mode but `navigate` and
    // `download`, which hand the page to the browser. A refusal gives it back
    // with the focus on it before `onError` shows.
    //
    // In a group of answers to one question, a press sends nothing while one of
    // them is pending: the mark is set as the first is pressed, so this holds
    // before `press-group.ts`, fetched on that press, has arrived. Where it
    // cannot be fetched, the press is sent as any other.
    const label = button.getAttribute('data-action-pending-label')
    // `retrying`: a Retry from the failure toast, past a gate already cleared.
    // `record`: a picker's pick, in place of its field (`edit-select-menu.ts`).
    const dispatch = async (retrying = false, record?: Record<string, unknown>): Promise<void> => {
      const group = button.closest('[data-press-group]')
      if (group?.querySelector('[data-pending]')) return
      const loading = showLoadingToast(config)
      const retry = () => void dispatch(true, record)
      const send: Send = (request = config) =>
        executeFetchAction(request, {
          origin: button,
          successToast: () => dispatchToastResponse(config.onSuccess, loading),
          retry,
          ...(retrying && { confirm: () => true }),
          ...(record !== undefined && { record }),
        })
      const run = sendAsking(button.dataset.passkeyAsk, config, send, retry)
      const keepPending = (sent: Awaited<ReturnType<typeof send>>) =>
        fetchSuccessLeaves(sent, config.onSuccess)
      const sendPress = group
        ? () =>
            import('./press-group').then(
              ({ sendInGroup }) => sendInGroup(group, config, keepPending, run),
              () => run()
            )
        : run
      const result = await (label === null
        ? sendPress()
        : withPending(button, { label, keepPending }, sendPress))
      if (result && !result.ok && !heldBack(button, result.body))
        runErrorOutcome(button, () =>
          dispatchToastResponse(config.onError, loading, retry, result.body)
        )
      // An outcome with no toast of its own still ends the loading one.
      loading?.remove()
    }

    // A button on a record carrying `editSelect` asks for the value first.
    const picker = button.getAttribute('data-edit-select')
    if (picker !== null) {
      openPicker(button, picker, (record) => void dispatch(false, record))
      return
    }

    pressPastGate(button, dispatch)
  })
}
