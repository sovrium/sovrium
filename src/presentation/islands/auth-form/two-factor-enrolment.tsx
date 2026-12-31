/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two screens that follow a confirmed `enableTwoFactor`: the QR code with
 * the first code, then the recovery codes, shown once.
 *
 * Two-step is NOT on after the password: Better Auth turns it on only when a
 * first code from the authenticator verifies, so the scan screen is where the
 * enrolment actually happens. The recovery codes come back with the password
 * step and are kept in memory until that code verifies, then shown exactly
 * once — closing them asks the reader to confirm she saved them, and nothing
 * on the page can show them again.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { encodeQrMatrix } from '@/domain/models/app/links/qr-code-service'
import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { computeFormLayoutClasses } from '@/presentation/design/form-layout-classes'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { pressWhilePending } from '@/presentation/islands/runtime/pending-control'
import { postAccount } from './account-method-requests'
import { AuthFieldRow } from './auth-form-fields'

/**
 * The screens' own words in the page language, resolved server-side
 * (`twoFactor.*` in the UI catalogue, an author `sovrium.twoFactor.*` winning);
 * only the strings that differ from the English below are sent, and those the
 * server always sends (`auth-form-extras.ts`) have no English copy here.
 */
export type EnrolmentStrings = Readonly<Record<string, string>> | undefined

/** A refusal about one field, by the server's error code, worded by the server in the page language. */
export type FieldRefusals = Readonly<
  Record<string, { readonly field: string; readonly message: string }>
>

const ENGLISH: Readonly<Record<string, string>> = {
  'twoFactor.qrTitle': 'QR code for your authenticator app',
  'twoFactor.keyHint': 'Or enter this key:',
  'twoFactor.code': 'Verification code',
  'twoFactor.verify': 'Verify',
  'twoFactor.done': 'Done',
}

/** One of the screens' strings, in the page language. */
const say = (strings: EnrolmentStrings, key: string): string =>
  strings?.[key] ?? ENGLISH[key] ?? key

/** The code field of the scan screen, named in the page language. */
const codeField = (strings: EnrolmentStrings) =>
  ({
    name: 'code',
    label: say(strings, 'twoFactor.code'),
    required: true,
    inputType: 'text',
    // The device offers the code it just received, on a numeric keypad.
    autoComplete: 'one-time-code',
    inputMode: 'numeric',
  }) as const
const BUTTON_CLASSES = `${computeButtonDefaultClasses()} w-full`
const noop = (): void => undefined

/** The secret an `otpauth://` address carries, for a reader who types it instead of scanning. */
const secretOf = (totpURI: string): string => /[?&]secret=([^&]+)/.exec(totpURI)?.[1] ?? ''

const QUIET_ZONE = 4

/** One path tracing the dark modules, run by run, inside a painted quiet zone. */
const qrPath = (matrix: readonly (readonly boolean[])[]): string =>
  matrix
    .flatMap((row, y) =>
      row
        .flatMap((dark, x) =>
          dark && !row[x - 1] ? [[x, row.slice(x).findIndex((cell) => !cell)] as const] : []
        )
        .map(([x, run]) => {
          const length = run === -1 ? row.length - x : run
          return `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${length}v1h-${length}z`
        })
    )
    .join('')

/** The QR code for an authenticator, drawn from its module matrix — no markup string. */
function QrCode({
  value,
  title,
}: {
  readonly value: string
  readonly title: string
}): ReactElement | null {
  const encoded = encodeQrMatrix(value)
  if (!encoded.ok) return null
  const extent = encoded.value.length + QUIET_ZONE * 2
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox={`0 0 ${String(extent)} ${String(extent)}`}
      shapeRendering="crispEdges"
      className="h-48 w-48"
    >
      <rect
        width={extent}
        height={extent}
        fill="#ffffff"
      />
      <path
        fill="#000000"
        d={qrPath(encoded.value)}
      />
    </svg>
  )
}

/**
 * The first code of an enrolment: sent, and a wrong one said on the code field
 * in the page language, the keyboard handed back to it; any other refusal in
 * the step's alert.
 */
function useFirstCode({
  refusals,
  setError,
  onVerified,
}: {
  readonly refusals: FieldRefusals | undefined
  readonly setError: (error: string | undefined) => void
  readonly onVerified: () => void
}) {
  const [pending, setPending] = useState(false)
  const [codeError, setCodeError] = useState<string | undefined>(undefined)
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    if (pressWhilePending(event)) return
    event.preventDefault()
    const input = event.currentTarget.querySelector<HTMLInputElement>('input[name="code"]')
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim()
    setPending(true)
    void postAccount('/two-factor/verify-totp', { code }).then((outcome) => {
      setPending(false)
      const refusal = outcome.code === undefined ? undefined : refusals?.[outcome.code]
      setCodeError(refusal?.message)
      setError(refusal === undefined ? outcome.error : undefined)
      if (refusal !== undefined) input?.focus()
      if (outcome.error === undefined) onVerified()
    })
  }
  return { pending, codeError, submit }
}

/** The scan screen: the QR code, the secret, and the first code that turns two-step on. */
export function ScanStep({
  totpURI,
  onVerified,
  error,
  setError,
  strings,
  refusals,
}: {
  readonly totpURI: string
  readonly onVerified: () => void
  readonly error: string | undefined
  readonly setError: (error: string | undefined) => void
  readonly strings?: EnrolmentStrings
  readonly refusals?: FieldRefusals
}): ReactElement {
  const { pending, codeError, submit } = useFirstCode({ refusals, setError, onVerified })
  const field = useMemo(() => codeField(strings), [strings])
  return (
    <form
      onSubmit={submit}
      className={computeFormLayoutClasses()}
      noValidate
    >
      <QrCode
        value={totpURI}
        title={say(strings, 'twoFactor.qrTitle')}
      />
      <p>{say(strings, 'twoFactor.scanHint')}</p>
      <p>
        {say(strings, 'twoFactor.keyHint')}{' '}
        {/* A key of 32 characters breaks anywhere, so a 320 px screen never scrolls sideways. */}
        <code
          data-testid="totp-secret"
          className="block break-all"
        >
          {secretOf(totpURI)}
        </code>
      </p>
      <AuthFieldRow
        field={field}
        defaultValue=""
        error={codeError}
        announce
        onBlur={noop}
        // The step replaced the password form under the reader's focus.
        autoFocus
      />
      {error === undefined ? undefined : <div role="alert">{error}</div>}
      <button
        {...buttonSlotAttributes()}
        type="submit"
        data-component-type="button"
        {...pendingControlProps(pending)}
        className={BUTTON_CLASSES}
      >
        {say(strings, 'twoFactor.verify')}
      </button>
    </form>
  )
}

/** The recovery codes, shown once; Done is offered only after the reader confirms she saved them. */
export function RecoveryCodesStep({
  codes,
  onDone,
  strings,
}: {
  readonly codes: readonly string[]
  readonly onDone: () => void
  readonly strings?: EnrolmentStrings
}): ReactElement {
  const [saved, setSaved] = useState(false)
  // The step replaced the scan screen under the reader's focus: it opens on its hint.
  const hint = useRef<HTMLParagraphElement>(null)
  useEffect(() => hint.current?.focus(), [])
  return (
    <div className={computeFormLayoutClasses()}>
      <p
        ref={hint}
        tabIndex={-1}
      >
        {say(strings, 'twoFactor.codesHint')}
      </p>
      <ul
        aria-label={say(strings, 'twoFactor.recoveryCodes')}
        className="grid grid-cols-2 gap-1 font-mono"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        {say(strings, 'twoFactor.codesSaved')}
      </label>
      <button
        {...buttonSlotAttributes()}
        type="button"
        data-component-type="button"
        disabled={!saved}
        className={BUTTON_CLASSES}
        onClick={onDone}
      >
        {say(strings, 'twoFactor.done')}
      </button>
    </div>
  )
}
