/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { ENGLISH_WORDS, expiryIn, greetingsOf } from './email-words'
import {
  actionLinkBlock,
  emailLayout,
  resolveBrand,
  type PasswordResetEmailData,
} from './templates'

/**
 * The email a sign-up of a claimed domain receives: a link to choose the
 * password of an account that has none yet. Never worded as a reset, since the
 * reader never had a password to lose.
 */
export function choosePasswordEmail(data: PasswordResetEmailData): {
  readonly subject: string
  readonly html: string
  readonly text: string
} {
  const words = data.words ?? ENGLISH_WORDS
  const greeting = greetingsOf(words, data.userName)
  const expires = words.t('linkExpires', { expiry: expiryIn(words, data.expiresIn ?? '1 hour') })
  const brand = resolveBrand(data.appName)
  const htmlBrand = escapeHtmlAttribute(brand)

  const content = `
    <div class="content">
      <p>${greeting.html}</p>
      <p>${words.t('choosePassword.intro', { app: htmlBrand })}</p>
      <p>${words.t('choosePassword.cta')}</p>
      ${actionLinkBlock(escapeHtmlAttribute(data.resetUrl), words.t('choosePassword.button'), words.t('linkFallback'))}
      <div class="warning">
        ${expires} ${words.t('choosePassword.ignore', { app: htmlBrand })}
      </div>
    </div>
  `

  const text = `
${greeting.text}

${words.t('choosePassword.intro', { app: brand })}

${words.t('choosePassword.textCta')}
${data.resetUrl}

${expires}

${words.t('choosePassword.ignore', { app: brand })}
`.trim()

  return {
    subject: words.t('choosePassword.subject', { app: brand }),
    html: emailLayout(content, { appName: data.appName, words }),
    text,
  }
}
