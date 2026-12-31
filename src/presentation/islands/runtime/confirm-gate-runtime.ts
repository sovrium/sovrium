/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The vanilla-DOM confirm gate a button opens, for both forms of `confirm`: a
 * string is the question alone, an object the richer dialog described below.
 *
 * The non-React counterpart of the shared React `ObjectConfirmDialog`
 * (`inline-confirm-dialog.tsx`): the richer destructive-confirm the RGPD erasure
 * needs, rendered for a STANDALONE button by the always-loaded client
 * runtime (`client-core-runtime.ts`). A `role` surface (`dialog`/`alertdialog`)
 * whose accessible NAME is the SEPARATE `title` (distinct from the body
 * `message`), an optional type-to-confirm `input` whose confirm affordance stays
 * disabled until the value equals the resolved `matchValue` (a `$session.email`
 * token resolves to the caller's OWN session value), and `confirmLabel` /
 * `cancelLabel` overrides. A gate WITHOUT an input is non-modal — a plain `<div>`
 * after its trigger that never inerts the page. A gate WITH one guards the most
 * serious gestures a page offers, so it opens MODAL on the platform's own
 * `<dialog>`: focus moves inside, its field carries a visible label, and Escape
 * or Cancel closes it without firing.
 *
 * Its imperative DOM construction is written functionally (no `let`, no
 * property assignment — `setAttribute` / `append`) the way the rest of
 * `islands/runtime/` is.
 */

import {
  CONFIRM_AFFIRM_LABEL_ATTR,
  CONFIRM_AFFIRM_LABEL_FALLBACK,
  CONFIRM_CANCEL_LABEL_ATTR,
  CONFIRM_CANCEL_LABEL_FALLBACK,
} from '@/domain/models/app/pages/confirm-gate-labels'
import {
  joinPartButtonClasses,
  PART_BUTTON_OUTLINE,
  PART_BUTTON_SM,
} from '@/presentation/design/button-variant-classes'
import {
  computeDialogDescriptionClasses,
  computeDialogTitleClasses,
  NATIVE_ALERT_DIALOG_CONTENT,
  NATIVE_ALERT_DIALOG_FOOTER,
  NATIVE_ALERT_DIALOG_HEADER,
} from '@/presentation/design/dialog-default-classes'
import { FIELD_LABEL_PLAIN, FIELD_STACK_PLAIN } from '@/presentation/design/field-default-classes'
import { computeInputRecipeClasses } from '@/presentation/design/input-default-classes'
import { restoreInertTemplateValue } from '@/presentation/design/session-template'
import { parseActionInput } from './client-event-delegate'
import { makeElement } from './make-element'
import { releaseHeldRegions } from './refetch-server-rendered-region'
import { fetchSessionUser, resolveSessionTemplate } from './session-resolver'
import type { ConfirmObject } from '@/domain/models/app/pages/components/confirm-gate'

/**
 * The inline gate draws on shadcn/ui's alert-dialog anatomy without its modality:
 * a card-ground panel, the alert-dialog title and description, the `Input`
 * recipe for the type-to-confirm textbox, and base-nova's `buttonVariants` for
 * the two affordances (the confirm in the weight the server stamped, outline cancel), both at `sm`. The
 * part-button recipe rather than the `button` component's: this runtime ships to
 * every page, and the component recipe carries the schema's variant table. For
 * the same reason it reads the two variant strings and the size it draws, and
 * the bare input recipe, rather than the tables they are picked from.
 */
const DIALOG_CLASS = 'mt-2 flex flex-col gap-2 rounded-lg border bg-card p-3 text-card-foreground'
const TITLE_CLASS = computeDialogTitleClasses('alert-dialog')
const MESSAGE_CLASS = computeDialogDescriptionClasses('alert-dialog')
/** The string form: the question and its two answers on one line. */
const LINE_CLASS = 'border-border bg-card mt-2 flex items-center gap-2 rounded-md border p-2'
const LINE_MESSAGE_CLASS = 'text-foreground-subtle text-sm'
const LINE_CANCEL_CLASS =
  'border-border text-foreground-subtle hover:bg-muted rounded-md border px-2 py-1 text-sm transition-colors'
const LINE_CONFIRM_CLASS =
  'bg-error-bg text-error-fg rounded-md px-2 py-1 text-sm font-medium transition-opacity hover:opacity-90'
const INPUT_CLASS = computeInputRecipeClasses()
const BUTTON_ROW_CLASS = 'flex items-center gap-2'
const CANCEL_BTN_CLASS = joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM)
/** The modal gate: base-nova's alert-dialog content, header, field and footer. */
const MODAL_CLASS = NATIVE_ALERT_DIALOG_CONTENT
const MODAL_HEADER_CLASS = NATIVE_ALERT_DIALOG_HEADER
const MODAL_FOOTER_CLASS = NATIVE_ALERT_DIALOG_FOOTER
const FIELD_CLASS = FIELD_STACK_PLAIN
const FIELD_LABEL_CLASS = FIELD_LABEL_PLAIN

/**
 * Parse the `data-confirm-config` blob into the OBJECT-form confirm descriptor.
 * The button schema-fallback overlay serializes an object `confirm` (separate
 * title / dialog role / type-to-confirm input / label overrides) here, distinct
 * from the string `data-confirm`.
 */
export function parseConfirmObjectConfig(raw: string | null): ConfirmObject | undefined {
  const parsed = parseActionInput(raw) as Partial<ConfirmObject>
  return typeof parsed.message === 'string' ? (parsed as ConfirmObject) : undefined
}

/**
 * Build a styled gate button (confirm / cancel affordance) without property
 * mutation.
 */
export function createGateButton(opts: {
  readonly label: string
  readonly className: string
  readonly ariaLabel?: string
  readonly onClick: () => void
}): HTMLButtonElement {
  const btn = makeElement(
    'button',
    {
      type: 'button',
      'data-slot': 'button',
      // Both affordances are drawn at the small size.
      'data-size': 'sm',
      class: opts.className,
      'aria-label': opts.ariaLabel,
    },
    opts.label
  )
  btn.addEventListener('click', opts.onClick)
  return btn
}

/** Build the type-to-confirm textbox, named by the visible `<label>` drawn above it. */
function createConfirmField(label: string): {
  readonly field: HTMLDivElement
  readonly inputEl: HTMLInputElement
} {
  const id = `confirm-input-${Math.random().toString(36).slice(2)}`
  const inputEl = makeElement('input', { id, type: 'text', class: INPUT_CLASS })
  const field = makeElement(
    'div',
    { class: FIELD_CLASS },
    makeElement('label', { for: id, class: FIELD_LABEL_CLASS }, label),
    inputEl
  )
  return { field, inputEl }
}

/**
 * Arm the type-to-confirm gate: the confirm affordance stays DISABLED until the
 * input value equals the resolved `matchValue`. A `$session.<field>` token (e.g.
 * `$session.email`) resolves CLIENT-SIDE from the caller's own session, so the
 * gate clears only when the caller retypes their OWN value. The input listener
 * is attached only ONCE the matchValue is known (no mutable state), and an
 * immediate evaluation handles a value typed before the session resolved.
 */
function wireTypeToConfirmGate(
  inputEl: HTMLInputElement,
  confirmBtn: HTMLButtonElement,
  rawMatch: string
): void {
  confirmBtn.setAttribute('disabled', '')
  const arm = (matchValue: string): void => {
    const evaluate = (): void => {
      if (inputEl.value === matchValue) confirmBtn.removeAttribute('disabled')
      else confirmBtn.setAttribute('disabled', '')
    }
    inputEl.addEventListener('input', evaluate)
    evaluate()
  }
  // A value the server filled in is restored LAST, after every token resolved.
  if (rawMatch.includes('$session.')) {
    void fetchSessionUser().then((user) =>
      arm(restoreInertTemplateValue(resolveSessionTemplate(rawMatch, user)))
    )
  } else {
    arm(restoreInertTemplateValue(rawMatch))
  }
}

/**
 * The dialog shell: role surface + separate title + body message. A modal gate
 * is a `<dialog>` (opened with `showModal`) whose title and message sit in the
 * alert-dialog header; an inline one a `<div>` after its trigger. The string
 * form's is that `<div>` too, on one line, its question the only words.
 */
function buildConfirmShell(config: ConfirmObject, modal: boolean, line: boolean): HTMLElement {
  const title = config.title ?? config.message
  const message = makeElement(
    'span',
    { class: line ? LINE_MESSAGE_CLASS : MESSAGE_CLASS },
    config.message
  )
  const words = line ? [message] : [makeElement('strong', { class: TITLE_CLASS }, title), message]
  return makeElement(
    modal ? 'dialog' : 'div',
    {
      role: config.role ?? 'alertdialog',
      'aria-modal': String(modal),
      'aria-label': title,
      'data-confirm-dialog': '',
      class: line ? LINE_CLASS : modal ? MODAL_CLASS : DIALOG_CLASS,
      'data-size': modal ? 'default' : undefined,
    },
    ...(modal ? [makeElement('div', { class: MODAL_HEADER_CLASS }, ...words)] : words)
  )
}

/** Append the type-to-confirm field, arming the gate when a matchValue is set. */
function appendObjectConfirmInput(
  dialog: HTMLElement,
  input: NonNullable<ConfirmObject['input']>,
  confirmBtn: HTMLButtonElement
): void {
  const { field, inputEl } = createConfirmField(input.label)
  dialog.append(field)
  if (input.matchValue !== undefined) wireTypeToConfirmGate(inputEl, confirmBtn, input.matchValue)
}

/** Close a modal gate (the top layer lets go of it), then take it out of the page. */
function dismissGate(dialog: HTMLElement): void {
  if (dialog instanceof HTMLDialogElement && dialog.open) dialog.close()
  dialog.remove()
}

/** Open a modal gate. Escape closes it natively; it leaves the page with it, unfired. */
function showModalGate(dialog: HTMLDialogElement): void {
  dialog.addEventListener('close', () => dialog.remove())
  dialog.addEventListener('cancel', () => releaseHeldRegions())
  dialog.showModal()
}

/** The row the object form's two answers sit in: a modal gate's is the alert-dialog footer. */
const rowClassOf = (modal: boolean): string => (modal ? MODAL_FOOTER_CLASS : BUTTON_ROW_CLASS)

/** The object form's affirm is in the weight of the action, decided on the server. */
const affirmClassOf = (trigger: HTMLButtonElement): string =>
  trigger.getAttribute('data-confirm-class') ?? ''

/**
 * Resolve the gate's two affordance labels.
 *
 * Precedence, for each:
 *
 *   1. the caller's explicit override (see below);
 *   2. (affirm only) the trigger's own visible text — "Delete note" reads better
 *      inside the dialog than a generic "Confirm";
 *   3. the interpreter's language-resolved string, stamped on the trigger
 *      server-side as {@link CONFIRM_AFFIRM_LABEL_ATTR} /
 *      {@link CONFIRM_CANCEL_LABEL_ATTR};
 *   4. the ENGLISH catalog default.
 *
 * Step 4 is English on purpose. `DEFAULT_INTERPRETER_LANG` is `'en'`, so a
 * French last resort here would be two fallback chains that disagree — and that
 * disagreement is what put an "Annuler" beside an author's English "Retry" on
 * every console dialog, in an app of any language.
 *
 * Both forms of `confirm` resolve through here: the object form's overrides are
 * its own `confirmLabel` / `cancelLabel`, the string form's the renderer's
 * `data-confirm-label` attribute. One chain, so the two cannot disagree.
 *
 * @param trigger   - the server-rendered trigger carrying the stamped attributes
 * @param overrides - highest-precedence labels; `undefined` / absent falls through
 */
function resolveGateLabels(
  trigger: HTMLButtonElement,
  overrides: {
    readonly confirmLabel?: string | undefined
    readonly cancelLabel?: string | undefined
  }
): { readonly confirm: string; readonly cancel: string } {
  return {
    confirm:
      overrides.confirmLabel ??
      trigger.textContent?.trim() ??
      trigger.getAttribute(CONFIRM_AFFIRM_LABEL_ATTR) ??
      CONFIRM_AFFIRM_LABEL_FALLBACK,
    cancel:
      overrides.cancelLabel ??
      trigger.getAttribute(CONFIRM_CANCEL_LABEL_ATTR) ??
      CONFIRM_CANCEL_LABEL_FALLBACK,
  }
}

/**
 * Ask `question` after its trigger, and run `onConfirm` on a yes. The trigger
 * stays in the DOM (sibling) so the gate can be re-opened after a cancel; a
 * guard prevents stacking a second gate. Cancel comes first and the verb after
 * it in every shape: the order base-nova draws, and one order for every confirm
 * a reader meets.
 */
export function openConfirmGate(
  trigger: HTMLButtonElement,
  question: ConfirmObject | string,
  onConfirm: () => unknown
): void {
  if (trigger.nextElementSibling?.hasAttribute('data-confirm-dialog')) return
  const line = typeof question === 'string'
  const config: ConfirmObject = line
    ? { message: question, confirmLabel: trigger.getAttribute('data-confirm-label') ?? undefined }
    : question
  const labels = resolveGateLabels(trigger, config)
  const modal = config.input !== undefined
  const dialog = buildConfirmShell(config, modal, line)
  // A region held back while the question was open is refreshed once it closes:
  // at once on a cancel, after the action's request on an answer.
  const dismiss = (settled?: unknown): void => {
    dismissGate(dialog)
    releaseHeldRegions(settled)
  }
  const cancelBtn = createGateButton({
    label: labels.cancel,
    ariaLabel: labels.cancel,
    className: line ? LINE_CANCEL_CLASS : CANCEL_BTN_CLASS,
    onClick: () => dismiss(),
  })
  const confirmBtn = createGateButton({
    label: labels.confirm,
    className: line ? LINE_CONFIRM_CLASS : affirmClassOf(trigger),
    onClick: () => dismiss(onConfirm()),
  })
  if (config.input) appendObjectConfirmInput(dialog, config.input, confirmBtn)
  if (line) dialog.append(cancelBtn, confirmBtn)
  else dialog.append(makeElement('div', { class: rowClassOf(modal) }, cancelBtn, confirmBtn))
  trigger.insertAdjacentElement('afterend', dialog)
  if (dialog instanceof HTMLDialogElement) showModalGate(dialog)
}
