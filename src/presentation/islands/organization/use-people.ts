/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  PEOPLE_PER_READ,
  type OrganizationPeople,
  type OrganizationPeoplePage,
  type WaitingInvitation,
} from '@/domain/models/app/auth/organization-people-service'
import { pendingProps, type ButtonDoes } from '@/presentation/design/organization-block-markup'
import { readAddress } from '../runtime/island-read'
import { usePlannedInfiniteQuery } from '../runtime/planned-query'
import { renderToast } from '../runtime/toast'
import { ORGANIZATIONS_ADDRESS, refusedRead, type Standing } from './organization-block'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'
import type { MouseEvent } from 'react'

/** A page of the invitations nobody has answered, and how many there are. */
interface InvitationsPage {
  readonly invitations: readonly WaitingInvitation[]
  readonly total: number
}

/** The two addresses the block reads and writes, which name what each write changed. */
export const addressesOf = (organization: string) => ({
  people: `${ORGANIZATIONS_ADDRESS}/${organization}/members`,
  invitations: `${ORGANIZATIONS_ADDRESS}/${organization}/invitations`,
})

/** One page of a list of the organisation, from the line `offset`. */
const readPage = async <T>(address: string, offset: number, signal: AbortSignal): Promise<T> => {
  const response = await readAddress(`${address}?limit=${PEOPLE_PER_READ}&offset=${offset}`, {
    signal,
  })
  if (!response.ok) throw refusedRead(address, response)
  return (await response.json()) as T
}

/** Where the next page starts, or nothing when every line is held. */
const nextOffset = (lengths: readonly number[], total: number): number | undefined => {
  const held = lengths.reduce((sum, length) => sum + length, 0)
  return held >= total || lengths.at(-1) === 0 ? undefined : held
}

/** The rows of the list a "Load more" stands under, or nothing under a choice. */
const rowsOver = (over: Element | null) => over?.querySelector('tbody')?.rows

/**
 * What the button that reads the next lines of a list does; a read that fails is
 * said. The button goes with the last of them: the focus it held goes to the
 * first line it added, or to the choice it stood under in a dialog.
 */
export const useMore = (
  {
    isFetchingNextPage,
    fetchNextPage,
  }: {
    readonly isFetchingNextPage: boolean
    readonly fetchNextPage: () => Promise<{ readonly isFetchNextPageError: boolean }>
  },
  words: OrganizationPeopleWords
): ButtonDoes => {
  const pressed = useRef<{ button: Element; over: Element | null; shown: number }>(undefined)
  useLayoutEffect(() => {
    if (isFetchingNextPage || pressed.current === undefined) return
    const { button, over, shown } = pressed.current
    pressed.current = undefined
    // Still there for the next ones, or she went elsewhere meanwhile.
    if (button.isConnected || document.activeElement !== document.body) return
    const line = rowsOver(over)?.[shown]
    if (line !== undefined) line.tabIndex = -1
    const to = line ?? over?.querySelector<HTMLElement>('[role=combobox]')
    to?.focus({ preventScroll: true })
  }, [isFetchingNextPage])
  const onClick = ({ currentTarget: button }: MouseEvent<HTMLElement>) => {
    if (isFetchingNextPage) return
    const over = button.parentElement?.previousElementSibling ?? null
    pressed.current = { button, over, shown: rowsOver(over)?.length ?? 0 }
    void fetchNextPage().then(({ isFetchNextPageError }) => {
      if (isFetchNextPageError) {
        renderToast(words['failed.body'], 'error', undefined, { title: words['failed.title'] })
      }
    })
  }
  return { ...pendingProps(isFetchingNextPage), onClick }
}

/** The question of a list, read a page at a time and forgotten with the block. */
const pagedList = <T extends { readonly total: number }>(
  address: string,
  at: number,
  linesOf: (page: T) => readonly unknown[]
) => ({
  // The question of this draw of the page: another draw starts from its own people.
  queryKey: [address, at] as const,
  queryFn: ({ pageParam, signal }: { readonly pageParam: number; readonly signal: AbortSignal }) =>
    readPage<T>(address, pageParam, signal),
  initialPageParam: 0,
  getNextPageParam: (last: T, pages: readonly T[]) =>
    nextOffset(
      pages.map((page) => linesOf(page).length),
      last.total
    ),
  gcTime: 0,
})

/** What the reader is among the people just read again. */
const standingOf = (page: OrganizationPeoplePage | undefined, error: Error | null): Standing => {
  if ((error?.cause as { readonly status?: unknown } | undefined)?.status === 404) return 'gone'
  if (error !== null) return 'unknown'
  return page?.waitingInvitations === undefined ? 'member' : 'owner'
}

/**
 * The people, from the page they were drawn with, and the invitations, read
 * when their tab opens (`opened`). Nothing is asked before the reader acts.
 *
 * How many invitations wait comes with whichever was read last: the
 * invitations once their tab was opened, the people until then. So a write to
 * an invitation reads again one of the two, never both.
 */
export function usePeople(drawn: OrganizationPeople, opened: boolean) {
  const address = addressesOf(drawn.organization.id)
  const [at] = useState(() => Date.now())
  const invitations = usePlannedInfiniteQuery({
    ...pagedList<InvitationsPage>(address.invitations, at, (page) => page.invitations),
    enabled: opened,
    meta: { reads: [address.invitations], class: 'derived' },
  })
  const waiting = invitations.data?.pages.at(-1)?.total
  const people = usePlannedInfiniteQuery({
    ...pagedList<OrganizationPeoplePage>(address.people, at, (page) => page.members),
    initialData: { pages: [drawn], pageParams: [0] },
    meta: {
      reads: waiting === undefined ? [address.people, address.invitations] : [address.people],
      class: 'derived',
    },
  })
  const { refetch } = people
  /** Read the people again, and say what the reader is among them now. */
  const reread = useCallback(async (): Promise<Standing> => {
    const { data, error } = await refetch()
    return standingOf(data?.pages[0], error)
  }, [refetch])

  const pages = people.data?.pages ?? [drawn]
  const last = pages.at(-1) ?? drawn
  return {
    members: pages.flatMap((page) => page.members),
    total: last.total,
    /** How many invitations wait, for an owner; absent for a member. */
    waiting:
      last.waitingInvitations === undefined ? undefined : (waiting ?? last.waitingInvitations),
    people,
    invitations,
    reread,
  }
}
