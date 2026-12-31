/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useId, useLayoutEffect, useRef } from 'react'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import {
  computeDialogDescriptionClasses,
  computeDialogFooterClasses,
  computeDialogHeaderClasses,
  computeDialogTitleClasses,
  computeNativeDialogContentClasses,
} from '@/presentation/design/dialog-default-classes'
import {
  computeFieldClasses,
  computeFieldErrorClasses,
  computeFieldLabelClasses,
} from '@/presentation/design/field-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import {
  answerButtonClasses,
  pendingProps,
  renderSpinner,
} from '@/presentation/design/organization-block-markup'
import type { FormEvent, InputHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'

/** A field of a dialog, and under it why what it holds was refused. */
export function BlockField({
  label,
  refused,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  readonly ref?: Ref<HTMLInputElement>
  readonly label: string
  readonly refused?: string | undefined
}): ReactElement {
  const id = useId()
  const invalid = refused !== undefined
  return (
    <div
      data-slot="field"
      {...(invalid && { 'data-invalid': 'true' })}
      className={computeFieldClasses()}
    >
      <label
        htmlFor={id}
        className={`${computeFieldLabelClasses()} wrap-anywhere`}
      >
        {label}
      </label>
      <input
        id={id}
        autoComplete="off"
        {...(invalid && { 'aria-invalid': 'true', 'aria-describedby': `${id}-refused` })}
        className={computeInputDefaultClasses()}
        {...input}
      />
      {invalid && (
        <p
          id={`${id}-refused`}
          role="alert"
          className={computeFieldErrorClasses()}
        >
          {refused}
        </p>
      )}
    </div>
  )
}

/** The buttons of a dialog: what keeps things as they are, when something may, and its answer. */
interface DialogButtonsProps {
  readonly cancel?: string
  readonly confirm: string
  readonly variant?: 'destructive' | 'default'
  /** The answer may not be given yet. */
  readonly locked?: boolean
  /** The answer was given, and waits. */
  readonly pending: boolean
  /** What was answered cannot be taken back: nothing closes the dialog while it waits. */
  readonly holds?: boolean
  readonly onClose: () => void
}

/** The band under a dialog, which holds them. */
function DialogButtons({
  cancel,
  confirm,
  variant = 'default',
  locked = false,
  pending,
  holds = false,
  onClose,
}: DialogButtonsProps): ReactElement {
  return (
    <div
      data-slot="dialog-footer"
      className={computeDialogFooterClasses()}
    >
      {cancel !== undefined && (
        <button
          type="button"
          data-slot="button"
          disabled={pending && holds}
          onClick={onClose}
          className={computePartButtonClasses({ variant: 'outline' })}
        >
          {cancel}
        </button>
      )}
      <button
        type="submit"
        data-slot="button"
        disabled={locked}
        {...pendingProps(pending)}
        className={answerButtonClasses(variant)}
      >
        {pending && renderSpinner()}
        <span className="truncate">{confirm}</span>
      </button>
    </div>
  )
}

/** What a dialog asks: its title, the sentence under it, and what to know before answering. */
function DialogWords({
  id,
  title,
  text,
  note,
}: {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly note?: string | undefined
}): ReactElement {
  const sentence = {
    'data-slot': 'dialog-description',
    className: `${computeDialogDescriptionClasses()} wrap-anywhere`,
  }
  return (
    <div className={computeDialogHeaderClasses()}>
      <h2
        id={`${id}-title`}
        data-slot="dialog-title"
        className={`${computeDialogTitleClasses()} leading-snug wrap-anywhere`}
      >
        {title}
      </h2>
      <p
        id={`${id}-text`}
        {...sentence}
      >
        {text}
      </p>
      {note !== undefined && (
        <p
          id={`${id}-note`}
          {...sentence}
        >
          {note}
        </p>
      )}
    </div>
  )
}

/**
 * A dialog of the block, on the platform's own modal `<dialog>`: mounting it
 * opens it, closing it by any road unmounts it. A question is an
 * `alertdialog`, a form a `dialog`. Its words stand above its form, so what the
 * page says at the top of a form (`organization-changed-script.ts`) comes under
 * them, over the fields.
 */
export function BlockDialog({
  role,
  title,
  text,
  note,
  children,
  onAnswer,
  ...buttons
}: DialogButtonsProps & {
  readonly role: 'dialog' | 'alertdialog'
  readonly title: string
  readonly text: string
  readonly note?: string
  readonly children?: ReactNode
  readonly onAnswer: () => void
}): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal()
  }, [])
  const { pending, locked, holds, onClose } = buttons
  const held = pending && holds === true
  const submit = useCallback(
    (event: FormEvent) => {
      event.preventDefault()
      if (!pending && locked !== true) onAnswer()
    },
    [pending, locked, onAnswer]
  )
  return (
    <dialog
      ref={dialog}
      role={role}
      data-slot="dialog-content"
      data-open=""
      aria-labelledby={`${id}-title`}
      aria-describedby={note === undefined ? `${id}-text` : `${id}-text ${id}-note`}
      // A second Escape is not asked first (`cancel`): the key itself is held too.
      onKeyDown={(event) => {
        if (held && event.key === 'Escape') event.preventDefault()
      }}
      onCancel={(event) => {
        if (held) event.preventDefault()
      }}
      onClose={onClose}
      className={computeNativeDialogContentClasses()}
    >
      <DialogWords {...{ id, title, text, note }} />
      <form
        noValidate
        onSubmit={submit}
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      >
        {children}
        <DialogButtons {...buttons} />
      </form>
    </dialog>
  )
}
