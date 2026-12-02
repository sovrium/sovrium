/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { ENGLISH_WORDS, greetingsOf, type EmailWords } from './email-words'
import { emailLayout, resolveBrand } from './templates'

/**
 * The notice an account's address receives when a phone number is confirmed
 * on it, added or in the place of another. It names no number and carries no
 * link, so it helps nobody who reads it in the owner's stead.
 */
export function phoneNumberNoticeEmail(data: {
  readonly replaced: boolean
  readonly appName?: string | undefined
  readonly userName?: string | undefined
  readonly words?: EmailWords | undefined
}): { readonly subject: string; readonly html: string; readonly text: string } {
  const words = data.words ?? ENGLISH_WORDS
  const greeting = greetingsOf(words, data.userName)
  const brand = resolveBrand(data.appName)
  const body = words.t('phoneAdded.body')
  const notYou = (app: string) => words.t('phoneAdded.notYou', { app })
  const subjectKey = data.replaced ? 'phoneReplaced.subject' : 'phoneAdded.subject'
  const content = `
    <div class="content">
      <p>${greeting.html}</p>
      <p>${body}</p>
      <div class="warning">${notYou(escapeHtmlAttribute(brand))}</div>
    </div>
  `
  return {
    subject: words.t(subjectKey, { app: brand }),
    html: emailLayout(content, { appName: data.appName, words }),
    text: [greeting.text, body, notYou(brand)].join('\n\n'),
  }
}
