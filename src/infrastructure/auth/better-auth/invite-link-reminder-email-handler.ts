/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { buildInviteLinkReminderEmail } from '../../email/auth-link-emails'
import { logMailFailure } from './mail-failure-log'
import type { SendAuthEmail, WordsFor } from './auth-email-handler-factory'

/**
 * The reminder an address with an account receives when it is asked through
 * an invite link, in the app's default language. A refusal of the transport is
 * logged, never thrown: the asker's answer was given before it.
 */
export const createInviteLinkReminderHandler =
  (appName: string | undefined, send: SendAuthEmail, wordsFor: WordsFor) =>
  async ({ email, signInUrl }: Readonly<{ email: string; signInUrl: string }>) => {
    try {
      const words = wordsFor()
      await send({
        to: email,
        fromName: appName,
        ...buildInviteLinkReminderEmail({ signInUrl, appName, words }),
      })
    } catch (error) {
      logMailFailure('invite-link reminder', email, error)
    }
  }
