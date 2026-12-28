/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { loadDocumentAt } from '../runtime/follow-address'
import { renderToast } from '../runtime/toast'
import type { WriteAnswer } from '../runtime/apply-write-words'
import type {
  OwnOrganization,
  OwnOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import type { OrganizationSwitcherWords } from '@/presentation/design/organization-switcher-face'

/**
 * Tell the server where she works from now on; it answers the page to open
 * there. Sent through the page's write runtime, loaded as the write starts.
 */
const sendWorkIn = async (organization: string) => {
  const { beginWrite, answerOf } = await import('../runtime/apply-write')
  // Named for its address: no table of the app holds it, so no list reads again.
  const write = beginWrite({ table: '/api/organizations', kind: 'create', quiet: true })
  const response = await fetch('/api/organizations/active', {
    method: 'POST',
    credentials: 'include',
    headers: { ...write.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      organization,
      page: window.location.pathname + window.location.search,
    }),
  }).catch(() => undefined)
  const answer = await answerOf(response)
  // Too many writes at once: the write runtime says itself how long to wait.
  const { reason } = (answer.body ?? {}) as { readonly reason?: unknown }
  const told = answer.status === 429 && reason === undefined
  return { ok: await write.settle(answer), answer, told }
}

/**
 * What is said of an organisation she chose and may not work in: that it closed,
 * when the answer says so, else that she does not belong to it now; then where
 * she still works, or that she has to choose.
 */
const lostSentence = (
  { body }: WriteAnswer,
  words: OrganizationSwitcherWords,
  { organization, current }: { readonly organization: string; readonly current: string | undefined }
): string => {
  const closed = (body as { readonly reason?: unknown } | undefined)?.reason === 'closed'
  const [still, choose] = closed
    ? [words.gone, words.goneChoose]
    : [words.removed, words.removedChoose]
  return current === undefined
    ? fillPlaceholders(choose, { organization })
    : fillPlaceholders(still, { organization, current })
}

/**
 * Work in another organisation: one write, then one load of the page the server
 * names, so that nothing of the first stays. `choosing` is the one being asked
 * for, until that page arrives.
 *
 * Refused because it closed or let her go meanwhile, she stays where she was:
 * the menu closes, a sentence says which and her organisations are read
 * again. Any other failure, an answer that never came included, leaves her
 * there too, and a sentence asks her to try again: the page says nothing of a
 * choice, whichever organisation it was drawn in.
 */
export function useWorkIn({
  own,
  words,
  reread,
  onClose,
}: {
  readonly own: OwnOrganizations
  readonly words: OrganizationSwitcherWords
  readonly reread: () => Promise<unknown>
  readonly onClose: () => void
}) {
  const [choosing, setChoosing] = useState<string>()

  // A page shown again from the back-forward cache never comes back waiting.
  useEffect(() => {
    const shown = (event: PageTransitionEvent): void => {
      if (event.persisted) setChoosing(undefined)
    }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])

  const workIn = useCallback(
    async ({ id, name }: OwnOrganization): Promise<void> => {
      if (id === own.active) return onClose()
      setChoosing(id)
      const { ok, answer, told } = await sendWorkIn(id)
      const { opens } = (answer.body ?? {}) as { readonly opens?: unknown }
      if (ok && loadDocumentAt(opens ?? '/')) return
      setChoosing(undefined)
      onClose()
      // Said already, by the runtime, after too many writes.
      if (told) return
      if (answer.status !== 404) {
        renderToast(fillPlaceholders(words.failed, { organization: name }), 'error')
        return
      }
      const current = own.organizations.find((one) => one.id === own.active)?.name
      renderToast(lostSentence(answer, words, { organization: name, current }), 'error')
      await reread()
    },
    [own, words, reread, onClose]
  )
  return { choosing, workIn }
}
