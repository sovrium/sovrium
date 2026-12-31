/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from './translation-resolver'
import type { Languages } from '.'

/** What the answer to an invitation says of its email, and the link where it may be handed over. */
export interface InvitationHandover {
  /** The invitation's link: only when no email left, and only for an administrator. */
  readonly link?: string
  /** One sentence ready to show, whatever happened, in the caller's language. */
  readonly notice: string
}

/**
 * What the person who invited `email` is told, and whether she is handed the
 * link. The link opens the account, so it is given only where no email carried
 * it, and only to an administrator, who may set any account's password anyway;
 * somebody who may merely invite is told to ask one.
 */
export const invitationHandover = (
  issued: { readonly email: string; readonly mailed: boolean; readonly link: string },
  caller: { readonly administrator: boolean; readonly language: string },
  languages: Languages | undefined
): InvitationHandover => {
  const { email, mailed, link } = issued
  const say = (key: string): string =>
    fillPlaceholders(resolveInterpreterString(key, caller.language, languages), { email, link })
  if (mailed) return { notice: say('invitations.sent') }
  if (!caller.administrator) return { notice: say('invitations.notMailedAsk') }
  return { link, notice: say('invitations.notMailedLink') }
}
