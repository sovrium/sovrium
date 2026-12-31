/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import { buildOrganizationInvitationEmail } from '../../email/auth-link-emails'
import { wasMailed } from '../../email/email-service'
import { substituteHtmlVariables, substituteVariables } from '../../email/template-variables'
import { logMailFailure } from './mail-failure-log'
import type { SendAuthEmail, WordsFor } from './auth-email-handler-factory'
import type { OrganizationInvitationMailer } from '@/application/ports/contracts/organization-invitation-engine'
import type { AuthEmailTemplate } from '@/domain/models/app/auth'

/**
 * The message inviting somebody to a customer organisation: the app's own
 * `auth.emailTemplates.invitation` when it wrote one, where `$organizationName`
 * names the organisation, else the engine's. Answers whether a mail server took
 * it. Never throws: a message that could not be sent is logged, and the
 * invitation stands.
 *
 * Names are written by customers, so they lose the characters that change how a
 * mailbox shows what is around them. An inviter with no name to show is never
 * named by her address: `$inviterName` is then the organisation's name.
 * `lastsMs` is how long the link works.
 */
export const createOrganizationInvitationHandler =
  (
    template: AuthEmailTemplate | undefined,
    appName: string | undefined,
    send: SendAuthEmail,
    { wordsFor, lastsMs }: { readonly wordsFor: WordsFor; readonly lastsMs: number }
  ): OrganizationInvitationMailer =>
  async ({ email, url, shownInviterName, ...sent }) => {
    const organizationName = withoutDisplayControls(sent.organizationName)
    const inviterName = shownInviterName ?? organizationName
    const context = { name: email, email, url, inviterName, organizationName, appName }
    try {
      const messageId = await send({
        to: email,
        fromName: appName,
        ...(template?.subject
          ? {
              subject: substituteVariables(template.subject, context),
              html: template.html ? substituteHtmlVariables(template.html, context) : undefined,
              text: template.text ? substituteVariables(template.text, context) : undefined,
            }
          : buildOrganizationInvitationEmail({
              organizationName,
              inviterName: shownInviterName,
              url,
              lastsMs,
              appName,
              words: wordsFor(),
            })),
      })
      return wasMailed(messageId)
    } catch (error) {
      logMailFailure('organisation invitation', email, error)
      return false
    }
  }
