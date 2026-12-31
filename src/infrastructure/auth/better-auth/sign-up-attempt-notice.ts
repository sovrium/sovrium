/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import { knownMailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { sendEmail } from '../../email/email-service'
import { recipientEmailWords, type EmailWords } from '../../email/email-words'
import { signUpAttemptEmail } from '../../email/sign-up-attempt-email'
import { lateApiKeyRevoker } from './credential-lifecycle-hooks'
import { logMailFailure } from './mail-failure-log'
import type { Auth } from '@/domain/models/app/auth'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The mail the owner of an address receives when someone signs up with it
 * while it already has an account, in an app that verifies addresses.
 *
 * The sign-up is answered exactly as a new address's is (the sign-in library's
 * own answer: no session, no cookie), so the caller learns nothing; the owner
 * learns that someone tried, in her language, with the way to the sign-in
 * page. Better Auth runs it as `emailAndPassword.onExistingUserSignUp`, and
 * only when its answer cannot tell the two addresses apart.
 */

/** The account whose address someone signed up with, as Better Auth hands it. */
interface ExistingAccount {
  readonly user: Readonly<Record<string, unknown>>
}

/** Text, or `undefined`. */
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** What the notice reads: the app, the sign-in page, and the reader's words. */
interface NoticeContext {
  readonly appName: string | undefined
  readonly loginPage: string
  readonly send: typeof sendEmail
  readonly wordsFor: (stored?: string | null) => EmailWords
}

/**
 * The notice, given where the app is served. Never throws: a notice that could
 * not be sent is logged, and the answer to the sign-up is the same either way.
 */
export const sendSignUpAttemptNotice = async (
  { user }: ExistingAccount,
  origin: string,
  context: NoticeContext
): Promise<void> => {
  const email = textOf(user['email'])
  const signInUrl = URL.parse(context.loginPage, origin)?.toString()
  if (email === undefined || signInUrl === undefined) return
  try {
    await context.send({
      to: email,
      fromName: context.appName,
      ...signUpAttemptEmail({
        appName: context.appName,
        userName: textOf(user['name']),
        signInUrl,
        words: context.wordsFor(textOf(user['language'])),
      }),
    })
  } catch (error) {
    logMailFailure('sign-up attempt notice', email, error)
  }
}

/**
 * The notice as an instance sends it. The address the sign-in page is served
 * under is the sign-in library's own (`baseURL`), the one every link it mails
 * is built on, read once the instance exists (`bind`); never the request's
 * `Host`, which the caller writes.
 */
export const lateSignUpAttemptNotice = (
  authConfig: Auth | undefined,
  appName: string | undefined,
  languages: Languages | undefined
) => {
  const slot: { origin?: Promise<string> } = {}
  const context: NoticeContext = {
    appName,
    loginPage: loginPageOf(authConfig),
    send: sendEmail,
    wordsFor: (stored) => recipientEmailWords(languages, stored),
  }
  return {
    notify: async (account: ExistingAccount): Promise<void> => {
      const origin = slot.origin === undefined ? '' : await slot.origin
      if (origin === '') return
      await sendSignUpAttemptNotice(account, origin, context)
    },
    bind: (instanceContext: Promise<{ readonly baseURL: string }>): void => {
      slot.origin = instanceContext.then((resolved) => URL.parse(resolved.baseURL)?.origin ?? '')
    },
  }
}

/**
 * What the password road calls once the instance exists: the revocation of an
 * account's API keys on a reset (when the app takes keys), and the notice
 * mailed when someone signs up with an address that has an account.
 */
export const lateCredentialMailersOf = (
  authConfig: Auth | undefined,
  wiring: {
    readonly database?: Parameters<typeof lateApiKeyRevoker>[0]
    readonly appMeta?: Parameters<typeof knownMailDisplayNameOf>[0] & {
      readonly languages?: Languages
    }
  }
) => {
  const keys = lateApiKeyRevoker(wiring.database)
  const { appMeta } = wiring
  const notice = lateSignUpAttemptNotice(
    authConfig,
    knownMailDisplayNameOf(appMeta),
    appMeta?.languages
  )
  return {
    revoke: keys.revoke,
    existingSignUp: notice.notify,
    bind: (context: Parameters<typeof keys.bind>[0] & Promise<{ readonly baseURL: string }>) => {
      if (authConfig?.apiKeys) keys.bind(context)
      notice.bind(context)
    },
  }
}
