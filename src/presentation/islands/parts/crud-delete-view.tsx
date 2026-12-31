/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState, type FormEvent } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { cn } from '@/presentation/design/class-merge'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { renderPendingContent } from '@/presentation/design/spinner-mark'
import { leaveDeletedRecord, showsRecord } from '../runtime/deleted-record-exit'
import { followAddress } from '../runtime/follow-address'
import { ObjectConfirmDialog } from '../runtime/inline-confirm-dialog'
import { deleteThrough } from '../runtime/write-through'
import type { ConfirmObject } from '@/domain/models/app/pages/components/confirm-gate'

interface FormState {
  readonly error?: string
  readonly fieldError?: { readonly field: string; readonly message: string }
  readonly isPending: boolean
  readonly deleted?: boolean
}

export interface DeleteViewProps {
  readonly confirm?: boolean
  readonly confirmMessage?: string
  /** The button's own `confirm`: asked in an alert dialog before anything is deleted. */
  readonly confirmGate?: ConfirmObject
  /** The gate's Cancel word in the page language, when the confirm names none. */
  readonly confirmCancelLabel?: string
  readonly buttonLabel?: string
  readonly state: FormState
  readonly onSubmit: () => void
  readonly table: string
  readonly recordId?: string
  readonly redirectUrl?: string
  readonly className?: string
  readonly id?: string
  readonly testId?: string
  /** The delete button's caption while the delete is in flight, in the page language. */
  readonly pendingLabel?: string
  /** The page-language strings, for a refusal's toast. */
  readonly uiStrings?: Readonly<Record<string, string>> | undefined
}

function ActionButton({
  label,
  onClick,
  isPending,
  pendingLabel,
}: {
  readonly label: string
  readonly onClick: () => void
  readonly isPending?: boolean
  readonly pendingLabel?: string | undefined
}) {
  const pending = isPending === true
  return (
    <button
      type="button"
      onClick={pending ? undefined : onClick}
      {...pendingControlProps(pending)}
    >
      {pending ? renderPendingContent(pendingLabel ?? 'Deleting…') : label}
    </button>
  )
}

function DeleteWrapper({
  className,
  id,
  testId,
  error,
  children,
}: {
  readonly className?: string
  readonly id?: string
  readonly testId?: string
  readonly error?: string
  readonly children: React.ReactNode
}) {
  return (
    <div
      className={cn(className)}
      id={id}
      data-testid={testId}
    >
      {error && <div role="alert">{error}</div>}
      {children}
    </div>
  )
}

function buildDeleteFormAction(table: string, recordId: string): string {
  return `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/delete`
}

/**
 * Delete from the script, once, through the page's write entry point: the
 * record leaves every list at once, « Deleted. » offers Undo, and a refusal is
 * said once in a toast, the record put back. An accepted delete goes where the
 * form would have gone, in place; with no address of the app to go to, a page
 * showing the deleted record moves away from it. The delete is never sent a
 * second time: a page without scripts posts the form itself, and only then.
 */
async function submitDeleteForm(
  table: string,
  recordId: string,
  redirectUrl: string,
  strings: Readonly<Record<string, string>> | undefined
): Promise<void> {
  const { ok } = await deleteThrough(table, recordId, { strings })
  if (!ok) return
  const target = toSafeRedirectPath(redirectUrl)
  if (target !== undefined) followAddress(target)
  else if (showsRecord(table, recordId)) await leaveDeletedRecord()
}

function DeleteFormButton({
  table,
  recordId,
  redirectUrl,
  label,
  isPending,
  pendingLabel,
  strings,
}: {
  readonly table: string
  readonly recordId: string
  readonly redirectUrl: string
  readonly label: string
  readonly isPending: boolean
  readonly pendingLabel?: string | undefined
  readonly strings?: Readonly<Record<string, string>> | undefined
}) {
  const [sending, setSending] = useState(false)
  const busy = isPending || sending
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setSending(true)
    void submitDeleteForm(table, recordId, redirectUrl, strings).finally(() => setSending(false))
  }
  return (
    <form
      method="POST"
      action={buildDeleteFormAction(table, recordId)}
      onSubmit={onSubmit}
    >
      <input
        type="hidden"
        name="_redirect"
        value={redirectUrl}
      />
      <button
        type="submit"
        {...pendingControlProps(busy)}
      >
        {busy ? renderPendingContent(pendingLabel ?? 'Deleting…') : label}
      </button>
    </form>
  )
}

/**
 * A delete whose button carries its own `confirm`: the press draws the alert
 * dialog, Cancel closes it, and only its confirm deletes.
 */
function GatedDelete({
  gate,
  cancelLabel,
  label,
  onSubmit,
  isPending,
  pendingLabel,
}: {
  readonly gate: ConfirmObject
  readonly cancelLabel: string | undefined
  readonly label: string
  readonly onSubmit: () => void
  readonly isPending: boolean
  readonly pendingLabel: string | undefined
}) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <ActionButton
        label={label}
        onClick={() => setAsking(true)}
        isPending={isPending}
        pendingLabel={pendingLabel}
      />
    )
  }
  return (
    <ObjectConfirmDialog
      config={gate}
      fallbackConfirmLabel={label}
      {...(cancelLabel !== undefined && { fallbackCancelLabel: cancelLabel })}
      onConfirm={() => {
        setAsking(false)
        onSubmit()
      }}
      onCancel={() => setAsking(false)}
    />
  )
}

/**
 * The delete control: a confirm step when asked; a form post (enhanced by
 * script) when a redirect is configured; otherwise an in-place delete that
 * stays on the page and shows the deleted state.
 */
function DeleteContent({
  props,
  label,
}: {
  readonly props: DeleteViewProps
  readonly label: string
}) {
  const { state, confirm, onSubmit, table, recordId } = props
  const [showConfirm, setShowConfirm] = useState(false)
  const busy = { isPending: state.isPending, pendingLabel: props.pendingLabel }

  const word = (key: string, english: string) => props.uiStrings?.[key] ?? english
  if (state.deleted) return <p>{word('form.recordDeleted', 'This record has been deleted.')}</p>

  if (confirm && !showConfirm) {
    return (
      <ActionButton
        label={label}
        onClick={() => setShowConfirm(true)}
      />
    )
  }
  if (confirm && showConfirm) {
    return (
      <>
        <p>{props.confirmMessage ?? word('form.confirmPrompt', 'Are you sure?')}</p>
        <ActionButton
          label={word('form.confirmNamed', 'Confirm {label}').replace('{label}', label)}
          onClick={onSubmit}
          {...busy}
        />
        <button
          type="button"
          onClick={() => setShowConfirm(false)}
        >
          {word('form.cancel', 'Cancel')}
        </button>
      </>
    )
  }
  if (recordId && props.redirectUrl) {
    return (
      <DeleteFormButton
        table={table}
        recordId={recordId}
        redirectUrl={props.redirectUrl}
        label={label}
        strings={props.uiStrings}
        {...busy}
      />
    )
  }
  return (
    <ActionButton
      label={label}
      onClick={onSubmit}
      {...busy}
    />
  )
}

export function DeleteView(props: DeleteViewProps) {
  const { className, id, testId, state, buttonLabel } = props
  const w = { className, id, testId, error: state.error }
  const label = buttonLabel ?? 'Delete'

  return (
    <DeleteWrapper {...w}>
      {props.confirmGate !== undefined && state.deleted !== true ? (
        <GatedDelete
          gate={props.confirmGate}
          cancelLabel={props.confirmCancelLabel}
          label={label}
          onSubmit={props.onSubmit}
          isPending={state.isPending}
          pendingLabel={props.pendingLabel}
        />
      ) : (
        <DeleteContent
          props={props}
          label={label}
        />
      )}
    </DeleteWrapper>
  )
}
