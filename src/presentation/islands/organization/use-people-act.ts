/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { loadDocumentAt } from '../runtime/follow-address'
import { renderToast } from '../runtime/toast'
import {
  CHOOSE_ORGANIZATION_PATH,
  reasonOf,
  sendOrganizationWrite,
  type OrganizationWrite,
  type SettledAnswer,
} from './organization-block'
import type { PeopleDialogProps } from './people-question'

/**
 * Send the act of a dialog. Its answer once it went through, or when the dialog
 * has to say the refusal; nothing when the refusal was dealt with here:
 *
 * - something changed meanwhile (`404`): the people are read again, and a
 *   reader who is no longer an owner is told so on the block of a member;
 * - she is the only owner (`409`): she is asked for another;
 * - it was `told` already: the dialog stays as it is.
 */
export function usePeopleAct({ words, organization, reread, onAsk, onClose }: PeopleDialogProps) {
  const [pending, setPending] = useState(false)
  const act = useCallback(
    async (write: OrganizationWrite): Promise<SettledAnswer | undefined> => {
      setPending(true)
      const answer = await sendOrganizationWrite(write)
      if (answer.ok) return answer
      if (answer.status === 404) {
        const standing = await reread()
        if (standing === 'gone' && loadDocumentAt(CHOOSE_ORGANIZATION_PATH)) return undefined
        if (standing === 'member') {
          renderToast(
            fillPlaceholders(words['people.noLongerOwner'], { organization: organization.name })
          )
        }
        onClose(true)
        return undefined
      }
      setPending(false)
      if (reasonOf(answer) === 'last-owner') onAsk({ kind: 'last-owner' })
      else if (!answer.told) return answer
      return undefined
    },
    [words, organization, reread, onAsk, onClose]
  )
  return { pending, act }
}
