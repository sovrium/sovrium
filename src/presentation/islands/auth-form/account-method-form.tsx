/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account methods of an auth form, loaded only by a page that holds one:
 * the second-factor step (`verifyTwoFactor`), two-step on and off, answering an
 * invitation from its link, a new API key shown once, and signing the other
 * devices out.
 *
 * Each submit is one request to the engine's own endpoint
 * (`account-method-requests.ts`); what follows is the method's: a navigation
 * (`onSuccess.navigate`) once the reader is signed in, a confirmation in the
 * form's status slot, or the next screen — the QR code and recovery codes of
 * an enrolment, a key revealed once. A refusal is told in the form's alert.
 */

import { useState, type FormEvent, type ReactElement } from 'react'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import {
  computeSubmitButtonClasses,
  type ButtonVariant,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import {
  AUTH_ERROR_BANNER_STYLE,
  AUTH_SUCCESS_BANNER_STYLE,
  computeAuthFeedbackBannerClasses,
  computeFormFieldLabelClasses,
  computeFormLayoutClasses,
} from '@/presentation/design/form-layout-classes'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { pressWhilePending } from '@/presentation/islands/runtime/pending-control'
import { dispatch as dispatchIslandEvent } from '../runtime/event-bus'
import {
  ACCOUNT_SUCCESS_MESSAGES,
  CHANGED_ACCOUNT_LIST,
  accountRequest,
  isLapsedAttempt,
  postAccount,
} from './account-method-requests'
import { KeyReveal } from './api-key-reveal'
import { AuthErrorSummary, AuthFieldRow } from './auth-form-fields'
import {
  takesCodeFocus,
  validateAllFields,
  type AuthFormField,
  type FieldErrors,
} from './auth-form-validation'
import { continuesAuthorize } from './authorize-request'
import {
  RecoveryCodesStep,
  ScanStep,
  type EnrolmentStrings,
  type FieldRefusals,
} from './two-factor-enrolment'
import { TwoFactorNoticeView, type TwoFactorNotice } from './two-factor-notice'

/** The submit's button anatomy, and the component type it reports. */
const SUBMIT_BUTTON_PARTS = { ...buttonSlotAttributes(), 'data-component-type': 'button' } as const

export { AccountLinkControl } from './account-link-control'

export interface AccountMethodFormProps {
  readonly method: string
  /** `linkAccount` / `unlinkAccount`: the sign-in provider connected or disconnected. */
  readonly provider?: string
  readonly fields: readonly AuthFormField[]
  readonly submitLabel: string
  readonly pendingLabel: string
  /** The submit's weight (`action.submitVariant`); absent keeps the primary fill. */
  readonly submitVariant?: ButtonVariant
  readonly redirectUrl?: string
  readonly factor?: string
  readonly trustDevice?: boolean
  readonly tokenParam?: string
  /** `verifyTwoFactor`: what it says when no sign-in waits for its code. */
  readonly twoFactorNotice?: TwoFactorNotice
  /** The enrolment screens' strings in the page language (`twoFactor.*`). */
  readonly uiStrings?: EnrolmentStrings
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
  /** What the reader typed before this form loaded, by field name. */
  readonly initialValues?: Readonly<Record<string, string>>
  /** The form's accessible name (`props['aria-label']`), in the page language. */
  readonly ariaLabel?: string
  /** A refusal about one field, by the server's error code: said on that field. */
  readonly fieldRefusals?: FieldRefusals
}

/** The screen the form is on. */
type Stage =
  | { readonly kind: 'form' }
  | { readonly kind: 'scan'; readonly totpURI: string; readonly codes: readonly string[] }
  | { readonly kind: 'codes'; readonly codes: readonly string[] }
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'expired' }

/**
 * The methods that follow `onSuccess.navigate` as soon as the server accepts:
 * the two that end with the reader signed in, and turning two-step off (a
 * page gated on the two-step state is rendered again with the new state).
 * Enrolment and a new set of recovery codes follow it from their Done instead,
 * once the codes have been seen.
 */
const NAVIGATES_ON_SUCCESS: ReadonlySet<string> = new Set([
  'verifyTwoFactor',
  'acceptInvitation',
  'disableTwoFactor',
])

const FORM_STAGE: Stage = { kind: 'form' }
const EXPIRED_STAGE: Stage = { kind: 'expired' }
const noop = (): void => undefined

/** The recovery codes an answer carries, or `undefined` when it carries none. */
const codesOf = (data: Readonly<Record<string, unknown>> | undefined): string[] | undefined =>
  Array.isArray(data?.['backupCodes']) ? data['backupCodes'].map(String) : undefined

/**
 * Where a successful request sends the reader: the form's own target, except
 * that an invitee the console cannot admit, about to be sent into it, goes to
 * the app path the server named instead of a console 404.
 */
function landingOf(
  method: string,
  data: Readonly<Record<string, unknown>> | undefined,
  target: string | undefined
): unknown {
  const landing = data?.['landingPath']
  if (method !== 'acceptInvitation' || typeof landing !== 'string') return target
  // Only a console document carries its mount base (`MOUNT_BASE_PATH_ATTRIBUTE`,
  // spelled here so this island does not mount the console's link module): its
  // form's target is a console page, which this invitee's role cannot open.
  return document.querySelector('[data-admin-base-path]') === null ? target : landing
}

/** The stage a successful request leads to, from what it answered. */
function nextStage(method: string, data: Readonly<Record<string, unknown>> | undefined): Stage {
  const codes = codesOf(data)
  if (method === 'enableTwoFactor' && typeof data?.['totpURI'] === 'string') {
    return { kind: 'scan', totpURI: data['totpURI'], codes: codes ?? [] }
  }
  if (method === 'regenerateBackupCodes' && codes !== undefined) return { kind: 'codes', codes }
  if (method === 'createApiKey' && typeof data?.['key'] === 'string') {
    return { kind: 'key', key: data['key'] }
  }
  return FORM_STAGE
}

/**
 * The refusal an answer carries about one of `fields`, or `undefined`: a wrong
 * password or code is said on the field, not in the alert.
 */
const fieldRefusalOf = (
  props: AccountMethodFormProps,
  code: string | undefined
): FieldErrors | undefined => {
  const refusal = code === undefined ? undefined : props.fieldRefusals?.[code]
  if (refusal === undefined || !props.fields.some((f) => f.name === refusal.field)) return undefined
  return { [refusal.field]: refusal.message }
}

/** A field's error: the form's own check first, else the server's refusal of it, announced. */
const fieldErrorProps = (errors: FieldErrors, refused: FieldErrors | undefined, name: string) => ({
  error: errors[name] ?? refused?.[name],
  announce: refused?.[name] !== undefined,
})

/** Hand the keyboard back to the field `name` of `form`. */
const focusField = (form: HTMLFormElement, name: string): void =>
  form.querySelector<HTMLInputElement>(`input[name="${CSS.escape(name)}"]`)?.focus()

/** The status and alert slots, as the credential form draws them. */
function Feedback({
  error,
  success,
}: {
  readonly error?: string
  readonly success?: string
}): ReactElement | undefined {
  if (error === undefined && success === undefined) return undefined
  return (
    <div
      role={error === undefined ? 'status' : 'alert'}
      className={computeAuthFeedbackBannerClasses()}
      style={error === undefined ? AUTH_SUCCESS_BANNER_STYLE : AUTH_ERROR_BANNER_STYLE}
    >
      {error ?? success}
    </div>
  )
}

/**
 * What a submit answered: the alert, the status, or a refusal about one field,
 * said on that field rather than in the alert.
 */
interface SubmitResult {
  readonly error?: string
  readonly success?: string
  readonly refused?: FieldErrors
}

/** The form's submit and what it leads to: its screen, its errors, its result. */
function useAccountSubmit(props: AccountMethodFormProps) {
  const { method, fields } = props
  const [stage, setStage] = useState<Stage>(
    props.twoFactorNotice?.shown === true ? EXPIRED_STAGE : FORM_STAGE
  )
  const [errors, setErrors] = useState<FieldErrors>({})
  const [result, setResult] = useState<SubmitResult>({})
  const [pending, setPending] = useState(false)

  const succeed = (data: Readonly<Record<string, unknown>> | undefined): void => {
    // A code that continued an authorize request: Better Auth's client follows the answer.
    if (continuesAuthorize(data)) return
    const changed = CHANGED_ACCOUNT_LIST[method]
    if (changed !== undefined) dispatchIslandEvent('sovrium:refetch', { id: changed })
    const target = toSafeRedirectPath(landingOf(method, data, props.redirectUrl))
    if (NAVIGATES_ON_SUCCESS.has(method) && target !== undefined) {
      globalThis.location.assign(target)
      return
    }
    setStage(nextStage(method, data))
    setResult({ success: ACCOUNT_SUCCESS_MESSAGES[method] })
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    if (pressWhilePending(event)) return
    event.preventDefault()
    const element = event.currentTarget
    const form = new FormData(element)
    const values = Object.fromEntries(fields.map((f) => [f.name, String(form.get(f.name) ?? '')]))
    const invalid = validateAllFields(fields, values, props.uiStrings)
    setErrors(invalid)
    const request = accountRequest(method, values, {
      factor: props.factor,
      trustDevice: form.get('trustDevice') === 'on',
      tokenParam: props.tokenParam,
    })
    if (Object.keys(invalid).length > 0 || request === undefined) return
    setPending(true)
    void postAccount(request.path, request.body).then((outcome) => {
      setPending(false)
      if (isLapsedAttempt(method, outcome.code)) return setStage(EXPIRED_STAGE)
      const onField = fieldRefusalOf(props, outcome.code)
      if (onField !== undefined) {
        setResult({ refused: onField })
        return Object.keys(onField).forEach((name) => focusField(element, name))
      }
      if (outcome.error !== undefined) return setResult({ error: outcome.error })
      return succeed(outcome.data)
    })
  }

  /** Done on the recovery codes: the page `onSuccess.navigate` names, else the form again. */
  const closeCodes = (): void => {
    const target = toSafeRedirectPath(props.redirectUrl)
    if (target === undefined) return setStage(FORM_STAGE)
    return globalThis.location.assign(target)
  }

  return { stage, setStage, errors, result, setResult, pending, submit, closeCodes }
}

/** The screens that follow the form, or `undefined` while the form itself is shown. */
function NextScreen({
  state,
  strings,
  form,
}: {
  readonly state: ReturnType<typeof useAccountSubmit>
  readonly strings: EnrolmentStrings
  readonly form: AccountMethodFormProps
}): ReactElement | undefined {
  const { stage, setStage, result, setResult, closeCodes } = state
  // No sign-in waits for this code (none on load, or it lapsed at submit).
  if (stage.kind === 'expired')
    return form.twoFactorNotice === undefined ? undefined : (
      <TwoFactorNoticeView
        {...form}
        notice={form.twoFactorNotice}
      />
    )
  if (stage.kind === 'scan')
    return (
      <ScanStep
        totpURI={stage.totpURI}
        error={result.error}
        setError={(error) => setResult({ error })}
        onVerified={() => setStage({ kind: 'codes', codes: stage.codes })}
        strings={strings}
        refusals={form.fieldRefusals}
      />
    )
  if (stage.kind === 'codes')
    return (
      <RecoveryCodesStep
        codes={stage.codes}
        onDone={closeCodes}
        strings={strings}
      />
    )
  if (stage.kind === 'key')
    return (
      <KeyReveal
        secret={stage.key}
        onDone={() => setStage(FORM_STAGE)}
        words={strings}
      />
    )
  return undefined
}

/** The account form: its fields, then whatever screen the method leads to. */
export function AccountMethodForm(props: AccountMethodFormProps): ReactElement {
  const { method, fields } = props
  const state = useAccountSubmit(props)
  const { errors, result, pending, submit } = state
  if (state.stage.kind !== 'form')
    return (
      <NextScreen
        state={state}
        strings={props.uiStrings}
        form={props}
      />
    )

  return (
    <form
      onSubmit={submit}
      className={resolveClasses(computeFormLayoutClasses(), props.className)}
      id={props.id}
      data-testid={props['data-testid']}
      data-action-type="auth"
      data-action-method={method}
      aria-label={props.ariaLabel}
      noValidate
    >
      <AuthErrorSummary
        fields={fields}
        errors={errors}
        sentence={props.uiStrings?.['auth.fixErrors']}
      />
      {fields.map((field) => (
        <AuthFieldRow
          key={field.name}
          field={field}
          defaultValue={props.initialValues?.[field.name] ?? ''}
          {...fieldErrorProps(errors, result.refused, field.name)}
          onBlur={noop}
          autoFocus={takesCodeFocus(field, props.twoFactorNotice)}
        />
      ))}
      {method === 'verifyTwoFactor' && props.trustDevice === true ? (
        <label className={`flex items-center gap-2 ${computeFormFieldLabelClasses()}`}>
          <input
            type="checkbox"
            name="trustDevice"
          />
          {props.uiStrings?.['auth.trustDevice'] ?? 'Trust this device'}
        </label>
      ) : undefined}
      <Feedback {...result} />
      <button
        {...SUBMIT_BUTTON_PARTS}
        type="submit"
        {...pendingControlProps(pending)}
        className={`${computeSubmitButtonClasses(props.submitVariant)} w-full`}
      >
        {pending ? props.pendingLabel : props.submitLabel}
      </button>
    </form>
  )
}
