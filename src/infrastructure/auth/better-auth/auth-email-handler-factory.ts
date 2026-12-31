/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sendEmail } from '../../email/email-service'
import { recipientEmailWords, type EmailWords } from '../../email/email-words'
import { substituteHtmlVariables, substituteVariables } from '../../email/template-variables'
import { logMailFailure } from './mail-failure-log'
import type { AuthEmailTemplate } from '@/domain/models/app/auth'

/**
 * The transport every handler hands its message to. Defaults to the
 * process-wide {@link sendEmail}; a caller (a unit test) injects its own to
 * observe the message a handler builds without sending it.
 */
export type SendAuthEmail = typeof sendEmail

/** The words an email to a reader is written in, from the language the account stored. */
export type WordsFor = (stored?: string | null) => EmailWords

const ENGLISH: WordsFor = () => recipientEmailWords(undefined)

/** Email handler configuration for the factory */
type EmailHandlerConfig = Readonly<{
  /** Email type for logging (e.g., 'password reset', 'verification') */
  emailType: string
  /** Function to build the action URL from base URL and token */
  buildUrl: (url: string, token: string) => string
  /** The words a reader's stored language picks; English when absent */
  wordsFor?: WordsFor
  /** The default template, in the reader's words, when no custom template is provided */
  getDefaultTemplate: (
    params: Readonly<{ userName?: string; actionUrl: string; words: EmailWords }>
  ) => Readonly<{
    subject: string
    html: string
    text: string
  }>
}>

/**
 * Generic email handler factory - eliminates duplication between email types
 *
 * Creates a Better Auth email callback that:
 * 1. Builds the action URL using the provided strategy
 * 2. Sends custom template if provided (with variable substitution)
 * 3. Falls back to default template otherwise
 * 4. Handles errors silently to prevent user enumeration
 */
export const createEmailHandler = (
  config: EmailHandlerConfig,
  customTemplate?: AuthEmailTemplate,
  appName?: string,
  send: SendAuthEmail = sendEmail
) => {
  const wordsFor = config.wordsFor ?? ENGLISH
  return async ({
    user,
    url,
    token,
  }: Readonly<{
    user: Readonly<{ email: string; name?: string; language?: string | null }>
    url: string
    token: string
  }>) => {
    const actionUrl = config.buildUrl(url, token)
    const context = { name: user.name, url: actionUrl, email: user.email, appName }

    try {
      // Custom template takes precedence - use it entirely (don't mix with defaults)
      if (customTemplate?.subject) {
        await send({
          to: user.email,
          fromName: appName,
          subject: substituteVariables(customTemplate.subject, context),
          html: customTemplate.html
            ? substituteHtmlVariables(customTemplate.html, context)
            : undefined,
          text: customTemplate.text ? substituteVariables(customTemplate.text, context) : undefined,
        })
      } else {
        // Use default template
        const defaultTemplate = config.getDefaultTemplate({
          userName: user.name,
          actionUrl,
          words: wordsFor(user.language),
        })

        await send({
          to: user.email,
          fromName: appName,
          subject: defaultTemplate.subject,
          html: defaultTemplate.html,
          text: defaultTemplate.text,
        })
      }
    } catch (error) {
      // Don't throw - silent failure prevents user enumeration attacks
      logMailFailure(`${config.emailType} email`, user.email, error)
    }
  }
}
