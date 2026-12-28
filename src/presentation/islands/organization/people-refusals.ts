/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { minutesToWait } from '@/domain/models/app/auth/organization-people-service'
import { renderToast } from '../runtime/toast'
import { reasonOf } from './organization-block'
import type { WriteAnswer } from '../runtime/apply-write-words'
import type { Refusal } from '@/presentation/design/organization-block-markup'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'

/** What a read or a write that failed without saying why says. */
export const failedRefusal = (words: OrganizationPeopleWords): Refusal => ({
  title: words['failed.title'],
  text: words['failed.body'],
})

/**
 * What is said of an invitation made without its email leaving; nothing when it
 * left. The invitation waits like any other.
 */
export const unsentInvitation = (
  { body }: WriteAnswer,
  words: OrganizationPeopleWords
): Refusal | undefined =>
  (body as { readonly mailed?: boolean } | undefined)?.mailed === false
    ? { title: words['invite.unsent.title'], text: words['invite.unsent.body'] }
    : undefined

/** Say it apart, where no dialog is open to say it: it stays until it is closed. */
export const toastRefusal = ({ title, text }: Refusal): void =>
  renderToast(text, 'error', undefined, title === undefined ? {} : { title })

/** The minutes a refusal asks to wait. */
const minutesOf = ({ retryAfter }: WriteAnswer): number => minutesToWait(retryAfter ?? null)

/** What the refusal of an invitation says, `email` being the address as she typed it. */
export const refusalOfInvitation = (
  answer: WriteAnswer,
  words: OrganizationPeopleWords,
  { organization, email }: { readonly organization: string; readonly email: string }
): Refusal => {
  const minutes = minutesOf(answer)
  const domain = email.slice(email.lastIndexOf('@') + 1)
  const said = (template: string): string =>
    fillPlaceholders(template, { organization, minutes, domain })
  switch (reasonOf(answer) ?? 'none') {
    case 'already-member':
      return { text: said(words['invite.alreadyMember']) }
    case 'domain':
      return { text: said(words['invite.domain']) }
    case 'address':
      return { text: said(words[minutes === 1 ? 'invite.addressWaitOne' : 'invite.addressWait']) }
    case 'full':
      return { title: said(words['invite.full.title']), text: words['invite.full.body'] }
    case 'inviter':
      return {
        title: words['invite.inviterWait.title'],
        text: said(words[minutes === 1 ? 'invite.inviterWait.bodyOne' : 'invite.inviterWait.body']),
      }
    default:
      return answer.status === 400
        ? { text: words['invite.addressInvalid'] }
        : { title: words['invite.failed.title'], text: words['failed.body'] }
  }
}
