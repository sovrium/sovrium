/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two island props of an auth form that the server resolves so the island
 * ships neither words nor a code list of its own: the form's accessible name,
 * and how each refusal that is about one field is said on that field.
 *
 * A refused password or code is the reader's typing, not the request: it reads
 * best on the field she typed it in, in the page language, rather than as the
 * auth server's own English sentence in a banner beside the form.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { isOutgoingEmailConfigured } from '@/domain/models/process-env/email-transport'
import {
  authFormStringPrefixes,
  keyRefusalsByCode,
  type ClaimedDomains,
} from '@/presentation/design/auth-form-types'
import { renderEnv } from '@/presentation/render/page/render-env'
import {
  successPageOf,
  type AuthFormAction,
  type AuthFormRenderContext,
  type AuthSuccessPageView,
} from './auth-form-action'
import type { ElementProps } from './html-element-renderer'
import type { Languages } from '@/domain/models/app/languages'

/** A refusal said on one field: the field's name, and the words. */
export interface FieldRefusal {
  readonly field: string
  readonly message: string
}

/** The methods whose password a refusal of it is about. */
const PASSWORD_METHODS: ReadonlySet<string> = new Set([
  'enableTwoFactor',
  'disableTwoFactor',
  'regenerateBackupCodes',
])

/**
 * The methods that send an authenticator code: the code step, and enrolment's
 * scan screen. A spent recovery code keeps its alert: the code step's refusal
 * of one is read there.
 */
const CODE_METHODS: ReadonlySet<string> = new Set(['verifyTwoFactor', 'enableTwoFactor'])

/** Each field refusal by the auth server's error code: the field it is about, its words' key. */
const refusalsOf = (method: string): readonly (readonly [string, string, string])[] => [
  ...(PASSWORD_METHODS.has(method)
    ? [['INVALID_PASSWORD', 'password', 'password.incorrect'] as const]
    : []),
  ...(CODE_METHODS.has(method) ? [['INVALID_CODE', 'code', 'auth.invalidCode'] as const] : []),
]

/**
 * The form's accessible name (`props['aria-label']`, in the page language) and
 * its field refusals, by error code, in the page language.
 */
export function authFormExtras(
  method: string,
  props: ElementProps,
  context: AuthFormRenderContext
): {
  readonly ariaLabel?: string
  readonly fieldRefusals?: Readonly<Record<string, FieldRefusal>>
} {
  const lang = context.lang ?? context.languages?.default ?? ''
  const label = props['aria-label']
  const refusals = refusalsOf(method)
  return {
    ...(typeof label === 'string' &&
      label !== '' && {
        ariaLabel: resolveTranslationPattern(label, lang, context.languages),
      }),
    ...(refusals.length > 0 && {
      fieldRefusals: Object.fromEntries(
        refusals.map(([code, field, key]) => [
          code,
          { field, message: resolveInterpreterString(key, lang, context.languages) },
        ])
      ),
    }),
  }
}

/**
 * The engine words a form draws whatever the language: an enrolment screen's
 * one sentence of guidance, a sign-up's « check your email » and its refusals
 * (a sign-up never shows the server's own sentence). Sent always, rather than only where they differ from
 * English, so the lazy form carries no English copy of them.
 */
const ALWAYS_SENT: Readonly<Record<string, readonly string[]>> = {
  enableTwoFactor: [
    'twoFactor.scanHint',
    'twoFactor.codesHint',
    'twoFactor.recoveryCodes',
    'twoFactor.codesSaved',
  ],
  regenerateBackupCodes: ['twoFactor.codesHint', 'twoFactor.recoveryCodes', 'twoFactor.codesSaved'],
  signup: [
    'auth.checkEmail',
    'auth.userExists',
    'auth.signUpClosed',
    'auth.signUpFailed',
    'auth.passwordBreached',
    'auth.passwordCheckUnavailable',
  ],
}

/** The island's words in the page language: those differing from English, and the always-sent ones. */
export function authFormUiStrings(
  method: string,
  lang: string | undefined,
  languages: Languages | undefined
): Readonly<Record<string, string>> | undefined {
  const overrides = resolveInterpreterStringOverrides(
    authFormStringPrefixes(method),
    lang,
    languages
  )
  const always = (ALWAYS_SENT[method] ?? []).map(
    (key) => [key, resolveInterpreterString(key, lang ?? languages?.default, languages)] as const
  )
  return always.length === 0 ? overrides : { ...overrides, ...Object.fromEntries(always) }
}

/** The sentence that promises an email, and what an app with no mail server says instead. */
interface MailedWord {
  readonly promised: string
  readonly notSent: string
}

const MAILED_RESET: MailedWord = { promised: 'auth.resetSent', notSent: 'auth.resetNotSent' }
const MAILED_LINK: MailedWord = {
  promised: 'auth.magicLinkSent',
  notSent: 'auth.magicLinkNotSent',
}
const MAILED_CONFIRMATION: MailedWord = {
  promised: 'auth.checkEmail',
  notSent: 'auth.confirmationNotSent',
}

/** The email the form's answer promises, on an app that cannot send one; else `undefined`. */
const unsendableWordOf = (method: string, action: AuthFormAction): MailedWord | undefined => {
  const word =
    method === 'resetPassword'
      ? MAILED_RESET
      : method === 'signup'
        ? MAILED_CONFIRMATION
        : method === 'login' && action.strategy === 'magicLink'
          ? MAILED_LINK
          : undefined
  // Whether the app has a mail server is all the page knows: a server refusing
  // one message is never told to a visitor, who would learn who has an account.
  return word === undefined || isOutgoingEmailConfigured(renderEnv()) ? undefined : word
}

/**
 * `action` without the words its author wrote for the day an email leaves
 * (`onSuccess`'s success page, and its toast), on an app with no mail server.
 * Where the form leads is kept. A sign-up keeps its toast: only one that opens
 * a session at once, with nothing to confirm, ever shows it.
 */
export function withoutMailPromise(method: string, action: AuthFormAction): AuthFormAction {
  const { onSuccess } = action
  if (onSuccess === undefined || unsendableWordOf(method, action) === undefined) return action
  const { toast, type, title: _title, message: _message, ...kept } = onSuccess
  return {
    ...action,
    onSuccess: {
      ...kept,
      ...(type !== 'successPage' && { type }),
      ...(method === 'signup' && { toast }),
    },
  }
}

/**
 * The island's words, and the page its form gives way to once sent: the one the
 * form declares (`onSuccess.type: 'successPage'`), else, for a `setNewPassword`
 * form that moves no one on, one status message saying the password is set,
 * with a link to the app's sign-in page when it declares one. The spent form is
 * not drawn again: its token cannot be used twice. A sign-up form of an app
 * claiming domains carries them (`claimed`), with the sentence said under the
 * address of one of them, whose sign-up asks no password.
 */
export function authFormWords(
  method: string,
  action: AuthFormAction,
  redirectUrl: string | undefined,
  context: AuthFormRenderContext
): {
  readonly uiStrings?: Readonly<Record<string, string>>
  readonly successPage?: AuthSuccessPageView
  readonly claimed?: ClaimedDomains
} {
  const { lang, languages } = context
  const word = (key: string) => resolveInterpreterString(key, lang ?? languages?.default, languages)
  // Under the promise's own key: the island shows it as it would the promise.
  const unsendable = unsendableWordOf(method, action)
  const words = authFormUiStrings(method, lang, languages)
  const uiStrings = keyRefusalsByCode(
    unsendable === undefined ? words : { ...words, [unsendable.promised]: word(unsendable.notSent) }
  )
  const declared = successPageOf(action)
  const domains = method === 'signup' ? action._claimedDomains : undefined
  if (domains !== undefined) {
    return {
      uiStrings,
      successPage: declared,
      claimed: Object.fromEntries(
        domains.map((domain) => [
          domain,
          word('auth.claimedDomainHint').replaceAll('{domain}', () => domain),
        ])
      ),
    }
  }
  if (method !== 'setNewPassword' || redirectUrl !== undefined)
    return { uiStrings, successPage: declared }
  const message = word('auth.passwordSet')
  const link =
    action._loginPage === undefined
      ? undefined
      : { href: action._loginPage, label: word('auth.signInLink') }
  return { uiStrings, successPage: declared ?? { message, ...(link !== undefined && { link }) } }
}
