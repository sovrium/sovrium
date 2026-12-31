/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  timeLeftUntil,
  type WaitingInvitation,
} from '@/domain/models/app/auth/organization-people-service'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import {
  BLOCK_BUTTONS_CELL,
  INVITATION_ROWS,
  PEOPLE_WAITING,
  QUIET_CELL,
} from '@/presentation/design/organization-block-default-classes'
import { renderBlockEmpty } from '@/presentation/design/organization-block-empty'
import {
  pendingProps,
  renderBlockCell,
  renderBlockTable,
  renderRefusal,
  renderSpinner,
} from '@/presentation/design/organization-block-markup'
import { renderMore } from '@/presentation/design/organization-people-more'
import { renderToast } from '../runtime/toast'
import {
  failedRefusal,
  refusalOfInvitation,
  toastRefusal,
  unsentInvitation,
} from './people-refusals'
import { addressesOf, useMore, type usePeople } from './use-people'
import { usePeopleAct } from './use-people-act'
import type { PeopleDialogProps, PeopleQuestion } from './people-question'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'
import type { MouseEvent, ReactElement, RefObject } from 'react'

/** lucide's `mail`. */
const MAIL = [
  'm22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7',
  'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
] as const

/** What the tab of the invitations is drawn from. */
interface WaitingInvitationsProps extends PeopleDialogProps {
  readonly invitations: ReturnType<typeof usePeople>['invitations']
  /** How many wait, as the tab says. */
  readonly waiting: number
  readonly askFrom: (question: PeopleQuestion, from: HTMLElement) => void
  /** The block's heading, which takes the focus when the line it was on is not shown. */
  readonly title: RefObject<HTMLElement | null>
}

/** What a line of the invitations is drawn with. */
interface InvitationLine extends WaitingInvitationsProps {
  /** Unique in the page: what the ids of its lines start with. */
  readonly base: string
  /** Say which invitation is sent again, and that it was not after all. */
  readonly onAgain: (again: WaitingInvitation | undefined) => void
}

/** The ids of a line: the address its buttons are about, and the button that sends it again. */
const lineIds = (base: string, { id }: WaitingInvitation) => ({
  address: `${base}-${id}`,
  resend: `${base}-${id}-resend`,
})

/** How many grey lines stand for the invitations being read, at most. */
const GREY_LINES = 5

const columnsOf = (words: OrganizationPeopleWords) => [
  { label: words['invitations.columns.email'] },
  { label: words['invitations.columns.role'], width: 'w-28' },
  { label: words['invitations.columns.left'], width: 'w-32' },
  { width: 'w-48' },
]

/** While they are read: a grey line for each, as the count on the tab says. */
const renderReading = (words: OrganizationPeopleWords, count: number): ReactElement =>
  renderBlockTable(
    INVITATION_ROWS,
    columnsOf(words),
    Array.from({ length: Math.min(count, GREY_LINES) }, (_, line) => (
      <tr
        key={line}
        aria-hidden="true"
      >
        {['w-3/5', 'w-1/2', 'w-1/2', 'ml-auto w-3/4'].map((width, column) => (
          <td
            key={column}
            className="@max-2xl:h-6!"
          >
            <span className={`${PEOPLE_WAITING} ${width}`} />
          </td>
        ))}
      </tr>
    )),
    true
  )

/** Send the invitation again: a new message at once, and what became of it said after. */
const useResend = (props: InvitationLine, invitation: WaitingInvitation) => {
  const { words, organization, onAgain } = props
  const { email, role } = invitation
  const { pending, act } = usePeopleAct(props)
  const [sending, setSending] = useState(false)
  const resend = useCallback(async () => {
    if (sending) return
    setSending(true)
    onAgain(invitation)
    const { invitations } = addressesOf(organization.id)
    const outcome = await act({
      method: 'POST',
      address: invitations,
      body: { email, role },
      changes: invitations,
    })
    setSending(false)
    if (!outcome?.ok) onAgain(undefined)
    if (outcome === undefined) return
    const refusal = outcome.ok
      ? unsentInvitation(outcome, words)
      : refusalOfInvitation(outcome, words, { organization: organization.name, email })
    if (refusal !== undefined) return toastRefusal(refusal)
    renderToast(words['invitations.resent.body'], 'success', undefined, {
      title: fillPlaceholders(words['invitations.resent.title'], { email }),
    })
  }, [act, sending, invitation, email, role, words, organization, onAgain])
  return { pending: pending && sending, resend }
}

/** Its two acts: sent again at once, cancelled after a question. */
function InvitationActs({
  invitation,
  props,
}: {
  readonly invitation: WaitingInvitation
  readonly props: InvitationLine
}): ReactElement {
  const { words, base, askFrom } = props
  const ids = lineIds(base, invitation)
  const { pending, resend } = useResend(props, invitation)
  const button = {
    type: 'button',
    'data-slot': 'button',
    'data-size': 'sm',
    // Moving by button, whom it is about.
    'aria-describedby': ids.address,
    className: computePartButtonClasses({ variant: 'outline', size: 'sm' }),
  } as const
  return (
    <span className="flex justify-end gap-2 @max-2xl:justify-start">
      <button
        {...button}
        id={ids.resend}
        onClick={() => void resend()}
        {...pendingProps(pending)}
      >
        {pending && renderSpinner()}
        {words['invitations.resend']}
      </button>
      <button
        {...button}
        onClick={(event: MouseEvent<HTMLElement>) =>
          askFrom({ kind: 'cancel-invitation', invitation }, event.currentTarget)
        }
      >
        {words['invitations.cancel']}
      </button>
    </span>
  )
}

/** One invitation: whom it was sent to, as what, the time it has left, and its two acts. */
const renderInvitation = (invitation: WaitingInvitation, props: InvitationLine): ReactElement => {
  const { words, base } = props
  const { id, email, role, expiresAt } = invitation
  const { unit, count } = timeLeftUntil(expiresAt, Date.now())
  return (
    <tr
      key={id}
      role="row"
      data-slot="table-row"
    >
      {renderBlockCell(
        '@max-2xl:col-span-full @max-2xl:font-medium',
        email,
        email,
        lineIds(base, invitation).address
      )}
      {renderBlockCell(
        '@max-2xl:text-xs @max-2xl:text-muted-foreground',
        undefined,
        words[`role.${role}`]
      )}
      {renderBlockCell(
        QUIET_CELL,
        undefined,
        <>
          <span
            aria-hidden="true"
            className="@2xl:hidden"
          >
            {'· '}
          </span>
          {fillPlaceholders(words[`invitations.left.${unit}`], { count })}
        </>
      )}
      <td
        role="cell"
        className={`${BLOCK_BUTTONS_CELL} @max-2xl:col-span-full @max-2xl:mt-2`}
      >
        <InvitationActs {...{ invitation, props }} />
      </td>
    </tr>
  )
}

/**
 * The focus of "Resend" once the invitation was sent again: another took its
 * place, and its line went. It goes to the same button of the new line of that
 * address, or to the heading when that line is not shown.
 */
const useFocusAgain = (
  base: string,
  held: readonly WaitingInvitation[],
  title: WaitingInvitationsProps['title']
) => {
  const again = useRef<WaitingInvitation>(undefined)
  useLayoutEffect(() => {
    const sent = again.current
    if (sent === undefined || held.some(({ id }) => id === sent.id)) return
    again.current = undefined
    if (document.activeElement !== document.body) return
    const now = held.find(({ email }) => email === sent.email)
    const button = now && document.getElementById(lineIds(base, now).resend)
    ;(button ?? title.current)?.focus()
  }, [base, held, title])
  return useCallback((sent: WaitingInvitation | undefined) => {
    again.current = sent
  }, [])
}

/** The invitations nobody has answered, read when their tab opens. */
export default function WaitingInvitations(props: WaitingInvitationsProps): ReactElement {
  const { words, invitations, waiting, title } = props
  const { data, isError, refetch } = invitations
  const base = useId()
  const held = useMemo(() => data?.pages.flatMap((page) => page.invitations) ?? [], [data])
  const onAgain = useFocusAgain(base, held, title)
  const more = useMore(invitations, words)
  if (data === undefined) {
    return isError ? (
      <>
        {renderRefusal(failedRefusal(words))}
        <button
          type="button"
          data-slot="button"
          onClick={() => void refetch()}
          className={`${computePartButtonClasses({ variant: 'outline' })} self-start`}
        >
          {words.retry}
        </button>
      </>
    ) : (
      renderReading(words, waiting)
    )
  }
  if (held.length === 0) {
    // Nobody is awaited.
    return renderBlockEmpty(MAIL, words['invitations.empty.title'], words['invitations.empty.body'])
  }
  return (
    <>
      {renderBlockTable(
        INVITATION_ROWS,
        columnsOf(words),
        held.map((invitation) => renderInvitation(invitation, { ...props, base, onAgain }))
      )}
      {renderMore(
        words['invitations.shown'],
        { shown: held.length, total: data.pages.at(-1)?.total ?? held.length },
        words['people.more'],
        more
      )}
    </>
  )
}
