/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { computeDialogOverlayClasses } from '@/presentation/design/dialog-default-classes'
import {
  computeTableDialogPanelClasses,
  computeTableDialogPositionerClasses,
  computeTableDialogTitleClasses,
  computeTableEditorFooterClasses,
} from '@/presentation/design/table-overlay-default-classes'
import type { EmailExportClasses, EmailExportTranslate, SendState } from './email-export-send'
import type { FormEvent, ReactNode } from 'react'

const HINT = 'text-muted-foreground text-sm'

const FORMAT_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  csv: ['emailExport.csv', 'CSV'],
  xlsx: ['emailExport.xlsx', 'Excel'],
}

/** The To box: the addresses, comma-separated. */
export function EmailExportTo(props: {
  readonly t: EmailExportTranslate
  readonly classes: EmailExportClasses
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const { t } = props
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor="email-export-to"
        className={props.classes.label}
      >
        {t('emailExport.to', 'To')}
      </label>
      <input
        id="email-export-to"
        type="text"
        required
        autoComplete="email"
        aria-describedby="email-export-to-hint"
        className={props.classes.input}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <p
        id="email-export-to-hint"
        className={HINT}
      >
        {t('emailExport.toHint', 'Up to ten addresses, separated by commas')}
      </p>
    </div>
  )
}

/** The format choice: one radio per format the button offers. */
export function EmailExportFormat(props: {
  readonly t: EmailExportTranslate
  readonly classes: EmailExportClasses
  readonly formats: readonly string[]
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const { t } = props
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={props.classes.label}>{t('emailExport.format', 'Format')}</legend>
      <div className="flex gap-4">
        {props.formats.map((option) => {
          const [key, english] = FORMAT_WORDS[option] ?? [option, option]
          return (
            <label
              key={option}
              className="flex items-center gap-2 text-sm"
            >
              <input
                type="radio"
                name="email-export-format"
                value={option}
                checked={props.value === option}
                onChange={() => props.onChange(option)}
              />
              {t(key, english)}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** The message: plain text, at most 2,000 characters, and who replies to whom. */
export function EmailExportMessage(props: {
  readonly t: EmailExportTranslate
  readonly classes: EmailExportClasses
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const { t } = props
  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor="email-export-message"
        className={props.classes.label}
      >
        {t('emailExport.message', 'Message')}
      </label>
      <textarea
        id="email-export-message"
        maxLength={2000}
        rows={3}
        className={props.classes.textarea}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <p className={HINT}>
        {t('emailExport.replyTo', 'Recipients see your address as the one to reply to.')}
      </p>
    </div>
  )
}

/** The outcome of the send, then Cancel and Send. */
export function EmailExportFooter(props: {
  readonly t: EmailExportTranslate
  readonly state: SendState
  readonly onCancel: () => void
}) {
  const { t, state } = props
  return (
    <>
      {state.kind === 'done' && (
        <p
          role={state.ok ? 'status' : 'alert'}
          className={state.ok ? 'text-sm' : 'text-destructive text-sm'}
        >
          {state.text}
        </p>
      )}
      <div className={computeTableEditorFooterClasses()}>
        <button
          type="button"
          {...buttonSlotAttributes('sm')}
          className={computeButtonDefaultClasses({ variant: 'outline', size: 'sm' })}
          onClick={props.onCancel}
        >
          {t('emailExport.cancel', 'Cancel')}
        </button>
        <button
          type="submit"
          {...buttonSlotAttributes('sm')}
          className={computeButtonDefaultClasses({ size: 'sm' })}
          disabled={state.kind === 'sending'}
        >
          {t('emailExport.send', 'Send')}
        </button>
      </div>
    </>
  )
}

/** The modal: its backdrop, closing it, and the form its fields sit in. */
export function EmailExportDialog(props: {
  readonly t: EmailExportTranslate
  readonly onClose: () => void
  readonly onSubmit: (event: FormEvent) => void
  readonly children: ReactNode
}) {
  return (
    <>
      <div
        data-slot="dialog-overlay"
        className={computeDialogOverlayClasses()}
        onClick={props.onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="email-export-dialog-title"
        className={computeTableDialogPositionerClasses()}
      >
        <form
          data-slot="dialog-content"
          className={`${computeTableDialogPanelClasses({ width: 'confirm' })} flex flex-col gap-4`}
          onSubmit={props.onSubmit}
        >
          <h2
            id="email-export-dialog-title"
            data-slot="dialog-title"
            className={computeTableDialogTitleClasses()}
          >
            {props.t('emailExport.title', 'Email as a file')}
          </h2>
          {props.children}
        </form>
      </div>
    </>
  )
}

/** The page's button: hidden from assistive technology while its modal dialog is open. */
export function EmailExportTrigger(props: {
  readonly label: string
  readonly buttonProps: Record<string, unknown> | undefined
  readonly open: boolean
  readonly onOpen: () => void
}) {
  return (
    <button
      type="button"
      {...props.buttonProps}
      aria-hidden={props.open || undefined}
      aria-haspopup="dialog"
      onClick={props.onOpen}
    >
      {props.label}
    </button>
  )
}
