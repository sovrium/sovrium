/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Share dialog does: share, change a level, remove a share, and
 * read the list again after each. A refusal is kept under the field it
 * concerns; a not-found answer means the caller no longer has access, and
 * the dialog says so and stores nothing more.
 */

import { useState } from 'react'
import {
  postShare,
  readShares,
  recipientOf,
  removeShare,
  type ListedShare,
  type Refusals,
  type ShareAnswer,
  type ShareList,
} from './record-drawer-share-requests'
import type { ShareRequest } from './record-drawer-share-form'
import type { Say } from './record-drawer-share-people'

/** The field a refusal is drawn under. */
const fieldOf = (code: string): keyof Refusals => {
  if (code === 'share_level_too_high') return 'level'
  if (code === 'share_expiry_invalid') return 'until'
  if (code === 'share_limit_reached' || code === 'share_chain_too_long' || code === 'tooMany') {
    return 'form'
  }
  return 'recipient'
}

/** A refusal's words; an unknown group has its own. */
const refusalWords = (say: Say, code: string, group: boolean): string =>
  say(group && code === 'share_recipient_unknown' ? 'error.share_group_unknown' : `error.${code}`)

type Settled = 'listed' | 'lost' | false

interface ShareTarget {
  readonly table: string
  readonly recordId: string
}

/** The dialog's list, refusals and state, and how one route's answer settles them. */
function useShareState(props: ShareTarget & { readonly initial: ShareList }, say: Say) {
  const [list, setList] = useState<ShareList>(props.initial)
  const [refusals, setRefusals] = useState<Refusals>({})
  const [lost, setLost] = useState(false)
  const [busy, setBusy] = useState(false)

  /**
   * Act on an answer: `listed` once the routes took it and the list is read
   * again, `lost` when they took it but the caller may no longer list the
   * shares, `false` when they refused it.
   */
  const settle = async (answer: ShareAnswer, group: boolean): Promise<Settled> => {
    if (answer.kind === 'lost') setLost(true)
    if (answer.kind === 'failed') setRefusals({ form: say('failed') })
    if (answer.kind === 'refused') {
      setRefusals({ [fieldOf(answer.code)]: refusalWords(say, answer.code, group) })
    }
    if (answer.kind !== 'done') return false
    const fresh = await readShares(props.table, props.recordId)
    if (fresh === undefined) {
      setLost(true)
      return 'lost'
    }
    setList(fresh)
    return 'listed'
  }

  const run = async <A>(work: () => Promise<A>): Promise<A> => {
    setBusy(true)
    setRefusals({})
    try {
      return await work()
    } finally {
      setBusy(false)
    }
  }

  return { list, refusals, lost, busy, settle, run }
}

export function useShareActions(
  props: ShareTarget & {
    readonly initial: ShareList
    readonly toast: (message: string) => void
    /** The caller removed the share she reads the record through: the sheet says so. */
    readonly onLostAccess: () => void
  },
  say: Say
) {
  const { settle, run, ...state } = useShareState(props, say)
  const target = { table: props.table, recordId: props.recordId }

  const onShare = (request: ShareRequest): Promise<boolean> =>
    run(async () => {
      const answer = await postShare(target, { ...request, page: window.location.pathname })
      const settled = await settle(answer, 'group' in request)
      if (settled !== false && answer.kind === 'done') {
        props.toast(say('done', { name: answer.name ?? '' }))
      }
      return settled !== false
    })

  const onLevel = (share: ListedShare, level: string): void => {
    const recipient = recipientOf(share)
    const change = { ...recipient, level, expiresAt: share.expiresAt }
    void run(async () => settle(await postShare(target, change), 'group' in recipient))
  }

  const onRemove = (share: ListedShare): void => {
    void run(async () => {
      const settled = await settle(await removeShare(target, share.id), false)
      if (settled === 'lost') props.onLostAccess()
      if (settled === 'listed') props.toast(say('removed'))
      return settled
    })
  }

  return { ...state, onShare, onLevel, onRemove }
}
