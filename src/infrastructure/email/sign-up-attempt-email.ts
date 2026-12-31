/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { ENGLISH_WORDS, greetingsOf, type EmailWords } from './email-words'
import { actionLinkBlock, emailLayout, resolveBrand } from './templates'

/** What the notice says, and to whom. */
interface SignUpAttemptEmailData {
  /** The operator's app name, printed as the email header. */
  readonly appName?: string
  readonly userName?: string
  /** The app's sign-in page, as an absolute address. */
  readonly signInUrl: string
  /** The reader's language; English when absent. */
  readonly words?: EmailWords
}

/**
 * The notice an address receives when someone signs up with it while it
 * already has an account: someone tried, the account is unchanged, and the
 * way to the sign-in page (where a forgotten password is replaced). It carries
 * no token and no password, and its link signs nobody in.
 */
export function signUpAttemptEmail(data: SignUpAttemptEmailData): {
  readonly subject: string
  readonly html: string
  readonly text: string
} {
  const words = data.words ?? ENGLISH_WORDS
  const greeting = greetingsOf(words, data.userName)
  const brand = resolveBrand(data.appName)
  const htmlBrand = escapeHtmlAttribute(brand)
  const notYou = words.t('signUpAttempt.notYou')

  const content = `
    <div class="content">
      <p>${greeting.html}</p>
      <p>${words.t('signUpAttempt.intro', { app: htmlBrand })}</p>
      <p>${words.t('signUpAttempt.cta')}</p>
      ${actionLinkBlock(escapeHtmlAttribute(data.signInUrl), words.t('signUpAttempt.button'), words.t('linkFallback'))}
      <div class="warning">${notYou}</div>
    </div>
  `
  const text = [
    greeting.text,
    words.t('signUpAttempt.intro', { app: brand }),
    words.t('signUpAttempt.cta'),
    data.signInUrl,
    notYou,
  ].join('\n\n')

  return {
    subject: words.t('signUpAttempt.subject', { app: brand }),
    html: emailLayout(content, {
      appName: data.appName,
      words,
      footerHtml: `<p>${words.t('signUpAttempt.footer', { app: htmlBrand })}</p>`,
    }),
    text,
  }
}
