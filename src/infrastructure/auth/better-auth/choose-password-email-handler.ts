/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { choosePasswordEmail } from '../../email/choose-password-email'
import { createEmailHandler, type SendAuthEmail, type WordsFor } from './auth-email-handler-factory'
import type { AuthEmailTemplate } from '@/domain/models/app/auth'

/**
 * The handler mailing a claimed domain's sign-up its link to choose a password
 * (`emailTemplates.choosePassword`, else the default words). The link is built
 * by the caller, already carrying its token.
 */
export const choosePasswordHandler = (
  customTemplate: AuthEmailTemplate | undefined,
  appName: string | undefined,
  send: SendAuthEmail,
  wordsFor: WordsFor
) =>
  createEmailHandler(
    {
      emailType: 'choose password',
      wordsFor,
      buildUrl: (url) => url,
      getDefaultTemplate: ({ userName, actionUrl, words }) =>
        choosePasswordEmail({ appName, userName, resetUrl: actionUrl, expiresIn: '1 hour', words }),
    },
    customTemplate,
    appName,
    send
  )
