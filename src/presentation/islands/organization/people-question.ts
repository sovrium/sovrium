/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Standing } from './organization-block'
import type {
  OrganizationPeople,
  OrganizationPerson,
  WaitingInvitation,
} from '@/domain/models/app/auth/organization-people-service'
import type { ButtonDoes } from '@/presentation/design/organization-block-markup'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'

/** The question or the form an act opens before anything is sent. */
export type PeopleQuestion =
  | { readonly kind: 'invite' }
  | { readonly kind: 'leave' }
  | { readonly kind: 'last-owner' }
  | {
      readonly kind: 'make-owner' | 'make-member' | 'remove'
      readonly person: OrganizationPerson
    }
  | { readonly kind: 'cancel-invitation'; readonly invitation: WaitingInvitation }

/** What a dialog of the block is drawn with, whatever it asks. */
export interface PeopleDialogProps {
  readonly words: OrganizationPeopleWords
  readonly organization: OrganizationPeople['organization']
  readonly readerId: string
  readonly members: readonly OrganizationPerson[]
  readonly total: number
  /** The button that reads the next people, while there are more than `members`. */
  readonly more: ButtonDoes
  /** Read the people again: an act was refused because something changed meanwhile. */
  readonly reread: () => Promise<Standing>
  /** Ask something else instead. */
  readonly onAsk: (question: PeopleQuestion) => void
  /** Close; `gone` when the line it was opened from is no longer there. */
  readonly onClose: (gone?: boolean) => void
}
