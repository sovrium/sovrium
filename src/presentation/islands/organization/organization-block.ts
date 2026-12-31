/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { readAddress } from '../runtime/island-read'
import { usePlannedQuery } from '../runtime/planned-query'
import type { WriteAnswer } from '../runtime/apply-write-words'
import type { OwnOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { ButtonDoes } from '@/presentation/design/organization-block-markup'

/** What the scripts of the blocks of an organisation share. */

/** Its reader's organisations, and under it each of them. */
export const ORGANIZATIONS_ADDRESS = '/api/organizations'

/**
 * What a rename changes: the names of her organisations. The question below and
 * the menu's say they read it, so they are asked again when one is given; no
 * record of the app, and no choice of another organisation, changes it.
 */
export const ORGANIZATION_NAMES = 'organization-names'

/** Where a person who works in none chooses what she works in next. */
export const CHOOSE_ORGANIZATION_PATH = '/choose-organization'

/**
 * A read of `address` that `response` refused, as the query layer and the
 * blocks read it: the status, and the wait a busy server names, after which the
 * same read is asked once more.
 */
export const refusedRead = (address: string, response: Response): Error =>
  new Error(`${address}: ${response.status}`, {
    cause: { status: response.status, retryAfter: response.headers.get('retry-after') },
  })

/** Her organisations, as the server names them now. */
export const askOrganizations = async (signal: AbortSignal): Promise<OwnOrganizations> => {
  const response = await readAddress(ORGANIZATIONS_ADDRESS, { signal })
  if (!response.ok) throw refusedRead(ORGANIZATIONS_ADDRESS, response)
  return (await response.json()) as OwnOrganizations
}

/**
 * What an organisation is called now: the name the page was drawn with, until
 * her organisations are read again, by the menu that changes the one she works
 * in or after a rename (`renamed`). One question for the page, the menu's own
 * (`navigation/use-own-organizations.ts`), so every block names it the same.
 * `askName` asks it at once, for a name found to have changed elsewhere.
 */
export function useOrganizationName(
  { id, name }: { readonly id: string; readonly name: string },
  renamed = false
): { readonly name: string; readonly askName: () => void } {
  const { data, refetch } = usePlannedQuery({
    queryKey: [ORGANIZATIONS_ADDRESS] as const,
    queryFn: ({ signal }) => askOrganizations(signal),
    enabled: renamed,
    staleTime: 0,
    meta: { reads: [ORGANIZATION_NAMES], class: 'derived' },
  })
  const askName = useCallback(() => void refetch(), [refetch])
  return { name: data?.organizations.find((one) => one.id === id)?.name ?? name, askName }
}

/** What the reader is, once a list of the organisation was read again: gone when she belongs no more. */
export type Standing = 'owner' | 'member' | 'gone' | 'unknown'

/** What a button that opens a chunk does as it is reached for: the first press finds it there. */
export const reaching = (...load: readonly (() => Promise<unknown>)[]): ButtonDoes => {
  const warm = (): void => load.forEach((one) => void one().catch(() => undefined))
  return { onPointerEnter: warm, onFocus: warm }
}

/**
 * The question or the form that is open, and where the focus goes once it
 * closes: back to the button it was opened from, or to the block's heading when
 * that button went with its line.
 */
export function useBlockQuestion<Q>() {
  const title = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLElement>(undefined)
  const [question, setQuestion] = useState<Q>()
  useLayoutEffect(() => {
    if (question !== undefined || opener.current === undefined) return
    const back = opener.current.isConnected ? opener.current : title.current
    opener.current = undefined
    back?.focus()
  }, [question])
  /** Ask; from a dialog that asks something else instead, the first button stays the opener. */
  const ask = useCallback((next: Q, from?: HTMLElement) => {
    if (from !== undefined) opener.current = from
    setQuestion(next)
  }, [])
  const close = useCallback((gone?: boolean) => {
    if (gone === true) opener.current = title.current ?? undefined
    setQuestion(undefined)
  }, [])
  return { title, question, ask, close }
}

/** One write to an organisation, its people, its invitations or its keys. */
export interface OrganizationWrite {
  readonly method: 'POST' | 'PATCH' | 'DELETE'
  readonly address: string
  readonly body?: Readonly<Record<string, unknown>>
  /** What it changes, by the address that reads it: what is drawn from there is read again. */
  readonly changes: string
}

/** Why an answer refused, when it says so. */
export const reasonOf = ({ body }: WriteAnswer): string | undefined =>
  (body as { readonly reason?: string } | undefined)?.reason

/** What a write was answered, and whether it went through. */
export interface SettledAnswer extends WriteAnswer {
  readonly ok: boolean
  /** Its refusal was said already (`wasSaid`): the caller says nothing more, and stays as it is. */
  readonly told: boolean
}

/**
 * Whether a refusal was said already. The write runtime says how long to wait
 * after too many writes, when the answer names nothing there were too many of.
 * The page says that she works in another organisation than the one it was drawn
 * in, in the form that sent, and hands the answer back with an empty message
 * (`organization-changed-script.ts`): one that still has its words was not said.
 */
const wasSaid = ({ status, body }: WriteAnswer): boolean => {
  const { reason, error, message } = (body ?? {}) as Partial<
    Record<'reason' | 'error' | 'message', string>
  >
  return error === 'organization_changed' ? message === '' : status === 429 && reason === undefined
}

/**
 * Send one write through the page's write runtime, loaded as the write starts,
 * and wait until what it changed was read again. A refusal is the caller's to
 * say, unless it was `told` already.
 */
export const sendOrganizationWrite = async ({
  method,
  address,
  body,
  changes,
}: OrganizationWrite): Promise<SettledAnswer> => {
  const { beginWrite, answerOf } = await import('../runtime/apply-write')
  const write = beginWrite({ table: changes, kind: 'create', quiet: true })
  const response = await fetch(address, {
    method,
    credentials: 'include',
    headers: {
      ...write.headers,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  }).catch(() => undefined)
  const answer = await answerOf(response)
  return { ...answer, told: wasSaid(answer), ok: await write.settle(answer) }
}
