/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useId } from 'react'
import {
  isOnlyOwner,
  type OrganizationPeople,
} from '@/domain/models/app/auth/organization-people-service'
import { BLOCK_ROOT } from '@/presentation/design/organization-block-default-classes'
import { renderPeopleList } from '@/presentation/design/organization-people-list'
import {
  renderPeopleHead,
  renderPeoplePanel,
  renderPeopleTabs,
} from '@/presentation/design/organization-people-markup'
import { resolvePageLocale } from '../runtime/page-locale'
import { useBlockQuestion, useOrganizationName } from './organization-block'
import { useMore, usePeople } from './use-people'
import {
  FOR_DIALOG,
  loadDialogs,
  loadInvitations,
  loadMenu,
  usePeopleTabs,
  usePersonMenu,
} from './use-people-controls'
import type { PeopleDialogProps, PeopleQuestion } from './people-question'
import type { ButtonDoes } from '@/presentation/design/organization-block-markup'
import type { OrganizationPeopleWords } from '@/presentation/design/organization-people-words'
import type { MouseEvent, ReactElement } from 'react'

const PersonMenu = lazy(loadMenu)
const PeopleDialogs = lazy(loadDialogs)
const WaitingInvitations = lazy(loadInvitations)

/** Everything the block draws, whichever tab, menu or dialog is open. */
interface Block extends PeopleDialogProps {
  /** Asks before an act, from the button it was pressed on. */
  readonly askFrom: (next: PeopleQuestion, from: HTMLElement) => void
}

/**
 * Ask before an act of the reader's. One of hers that would leave the
 * organisation without an owner asks for another first, and removing herself is
 * leaving.
 */
const questionFor = (
  next: PeopleQuestion,
  { members, readerId }: Pick<PeopleDialogProps, 'members' | 'readerId'>
): PeopleQuestion => {
  const own = 'person' in next && next.person.userId === readerId
  if ((own || next.kind === 'leave') && isOnlyOwner(members, readerId)) {
    return { kind: 'last-owner' }
  }
  return own && next.kind === 'remove' ? { kind: 'leave' } : next
}

/** What a button of the heading does. */
const opening = ({ askFrom }: Block, kind: 'invite' | 'leave'): ButtonDoes => ({
  ...FOR_DIALOG,
  onClick: (event: MouseEvent<HTMLElement>) => askFrom({ kind }, event.currentTarget),
})

/** The menu of a person and the dialog of an act, each on a chunk of its own. */
function Asking({
  block,
  menu,
  question,
}: {
  readonly block: Block
  readonly menu: ReturnType<typeof usePersonMenu>
  readonly question: PeopleQuestion | undefined
}): ReactElement {
  const { askFrom, ...props } = block
  const { open } = menu
  return (
    <Suspense fallback={null}>
      {open !== undefined && (
        <PersonMenu
          key={open.person.id}
          {...open}
          words={props.words}
          onAsk={(next) => askFrom(next, open.button)}
          onClose={menu.close}
        />
      )}
      {question !== undefined && (
        <PeopleDialogs
          key={question.kind}
          {...props}
          question={question}
        />
      )}
    </Suspense>
  )
}

/** What the server draws the block from, sent with it. */
interface PeopleProps {
  readonly people: OrganizationPeople
  readonly words: OrganizationPeopleWords
  /** The locale the app declares for the page language, when it declares one. */
  readonly locale?: string
}

/**
 * `organization-people`: the people of the organisation its reader works in.
 * An owner invites, changes a role, removes and follows the invitations; a
 * member reads the list and may leave. What the server drew stays as it is, and
 * nothing is asked of it until the reader acts.
 */
export default function OrganizationPeopleIsland({
  people: drawn,
  words,
  locale = resolvePageLocale(),
}: PeopleProps): ReactElement {
  const id = useId()
  const tabs = usePeopleTabs(id)
  const menu = usePersonMenu(id)
  const { title, question, ask, close } = useBlockQuestion<PeopleQuestion>()
  const { people, invitations, waiting, ...read } = usePeople(drawn, tabs.read)
  const more = useMore(people, words)
  const { readerId } = drawn
  const organization = { ...drawn.organization, ...useOrganizationName(drawn.organization) }
  const block: Block = {
    ...{ words, organization, readerId, ...read },
    more,
    onAsk: ask,
    onClose: close,
    askFrom: (next, from) => ask(questionFor(next, { ...read, readerId }), from),
  }
  const list = renderPeopleList(
    read,
    { words, locale, readerId, menu: waiting === undefined ? undefined : menu.doesOf },
    block.more
  )
  return (
    <div className={BLOCK_ROOT}>
      {renderPeopleHead({
        words,
        organization: organization.name,
        owner: waiting !== undefined,
        titleRef: title,
        leave: opening(block, 'leave'),
        invite: opening(block, 'invite'),
      })}
      {waiting === undefined ? (
        renderPeoplePanel(list)
      ) : (
        <>
          {renderPeopleTabs({ id, words, open: tabs.open, waiting, tab: tabs.doesOf })}
          {renderPeoplePanel(list, { id, of: 'people', open: tabs.open })}
          {renderPeoplePanel(
            tabs.read && (
              <Suspense fallback={null}>
                <WaitingInvitations {...{ ...block, invitations, waiting, title }} />
              </Suspense>
            ),
            { id, of: 'invitations', open: tabs.open }
          )}
        </>
      )}
      <Asking {...{ block, menu, question }} />
    </div>
  )
}
