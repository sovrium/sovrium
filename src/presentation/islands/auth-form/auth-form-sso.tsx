/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState, type FormEvent } from 'react'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { emailDomainOf, ssoProviderForEmail } from '@/domain/models/app/auth/sso/sso-service'
import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import {
  AUTH_ERROR_BANNER_STYLE,
  computeAuthFeedbackBannerClasses,
  computeFormLayoutClasses,
} from '@/presentation/design/form-layout-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { pressWhilePending } from '@/presentation/islands/runtime/pending-control'
import { resumingAuthorize, returnHere } from './authorize-request'

/** One identity provider as the sign-in control needs it: no secret ever reaches the browser. */
export interface SsoButtonProvider {
  readonly id: string
  readonly label: string
  readonly domains?: readonly string[]
}

export interface SsoSignInFormProps {
  readonly providers: readonly SsoButtonProvider[]
  /** Every word the control draws (`sso.*`), in the page language, resolved server-side. */
  readonly uiStrings?: Readonly<Record<string, string>>
  readonly callbackUrl?: string
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
}

type Words = Readonly<Record<string, string>>

const NO_WORDS: Words = {}

/**
 * Start an SSO sign-in and follow it to the provider. The server answers the
 * provider's authorize URL (OIDC) or sign-on URL (SAML) as JSON; the browser
 * is then sent there. Resolves with an error message when nothing started.
 */
async function startSsoSignIn(
  providerId: string,
  words: Words,
  callbackUrl?: string
): Promise<string | undefined> {
  const failed = words['sso.signInFailed']
  // A page an application's request opened sends it: the server keeps it beside the provider leg,
  // and a refusal at the provider comes back here with it.
  const { body } = await resumingAuthorize(async (extra) => {
    const response = await fetch('/api/auth/sign-in/sso', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        providerId,
        callbackURL: toSafeRedirectPath(callbackUrl) ?? '/',
        errorCallbackURL: toSafeRedirectPath(returnHere(extra.oauth_query)),
        ...extra,
      }),
    }).catch(() => undefined)
    const answer = (await response?.json().catch(() => ({}))) as { readonly url?: unknown }
    return response?.ok === true ? { body: answer } : { error: answer ?? {} }
  })
  const target = toSafeAssetUrl(body?.url)
  if (target === undefined) return failed
  window.location.assign(target)
  return undefined
}

/** The message for an address no provider owns. */
const unroutableMessage = (email: string, words: Words): string | undefined => {
  const domain = emailDomainOf(email)
  return domain === undefined
    ? words['sso.enterWorkEmail']
    : words['sso.noProvider']?.replace('{domain}', domain)
}

function ProviderButton(props: {
  readonly provider: SsoButtonProvider
  readonly disabled: boolean
  readonly onStart: (providerId: string) => void
}) {
  const { provider, onStart } = props
  const handleClick = useCallback(() => onStart(provider.id), [onStart, provider.id])
  return (
    <button
      {...buttonSlotAttributes()}
      type="button"
      {...pendingControlProps(props.disabled)}
      data-sso-provider={provider.id}
      onClick={props.disabled ? undefined : handleClick}
      className={computeButtonDefaultClasses({ variant: 'secondary' })}
    >
      {provider.label}
    </button>
  )
}

function WorkEmailField(props: {
  readonly inputId: string
  readonly disabled: boolean
  readonly words: Words
}) {
  return (
    <>
      <label htmlFor={props.inputId}>{props.words['sso.workEmail']}</label>
      <input
        id={props.inputId}
        name="email"
        type="email"
        autoComplete="email"
        className={computeInputDefaultClasses({ state: 'default' })}
      />
      <button
        {...buttonSlotAttributes()}
        type="submit"
        {...pendingControlProps(props.disabled)}
        className={`${computeButtonDefaultClasses()} w-full`}
      >
        {props.words['sso.continue']}
      </button>
    </>
  )
}

function SsoError({ message }: { readonly message: string | undefined }) {
  if (message === undefined) return null
  return (
    <div
      role="alert"
      className={computeAuthFeedbackBannerClasses()}
      style={AUTH_ERROR_BANNER_STYLE}
    >
      {message}
    </div>
  )
}

/**
 * The hydrated SSO control: one button per provider, labelled with its
 * `label`, and — when any provider lists domains — a "Work email" field whose
 * domain picks the provider. An address on a domain no provider owns raises an
 * alert naming the domain and contacts nobody.
 */
export function SsoSignInForm(props: SsoSignInFormProps): React.ReactElement {
  const { providers, callbackUrl } = props
  const words = props.uiStrings ?? NO_WORDS
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  const start = useCallback(
    (providerId: string): void => {
      setIsPending(true)
      setError(undefined)
      void startSsoSignIn(providerId, words, callbackUrl).then((failure) => {
        if (failure === undefined) return
        setError(failure)
        setIsPending(false)
      })
    },
    [callbackUrl, words]
  )

  const handleEmail = useCallback(
    (event: FormEvent<HTMLFormElement>): void => {
      if (pressWhilePending(event)) return
      event.preventDefault()
      const email = String(new FormData(event.currentTarget).get('email') ?? '').trim()
      const provider = ssoProviderForEmail(providers, email)
      if (provider === undefined) setError(unroutableMessage(email, words))
      else start(provider.id)
    },
    [providers, start, words]
  )

  return (
    <form
      onSubmit={handleEmail}
      className={resolveClasses(computeFormLayoutClasses(), props.className)}
      id={props.id}
      data-testid={props['data-testid']}
      noValidate
    >
      {providers.some((provider) => (provider.domains ?? []).length > 0) && (
        <WorkEmailField
          inputId={`${props.id ?? 'sso'}-work-email`}
          disabled={isPending}
          words={words}
        />
      )}
      <SsoError message={error} />
      {providers.map((provider) => (
        <ProviderButton
          key={provider.id}
          provider={provider}
          disabled={isPending}
          onStart={start}
        />
      ))}
    </form>
  )
}
