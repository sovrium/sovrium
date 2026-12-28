/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { computePartButtonClasses } from './button-variant-classes'
import { PEOPLE_PANEL, PEOPLE_TAB, PEOPLE_TABS } from './organization-block-default-classes'
import { PLUS, renderBlockHead, renderStrokes, type ButtonDoes } from './organization-block-markup'
import type { OrganizationPeopleWords } from './organization-people-words'
import type { ReactElement, ReactNode, Ref } from 'react'

/**
 * The heading of the people of an organisation, an owner's two tabs, and what
 * each opens, as the server and the browser both draw them.
 */

/** Which of the block's two lists is open. */
export type PeopleTab = 'people' | 'invitations'

/** The heading of the people: the sentence that says who manages them, and the buttons of her part. */
export const renderPeopleHead = ({
  words,
  organization,
  owner,
  titleRef,
  leave,
  invite,
}: {
  readonly words: OrganizationPeopleWords
  readonly organization: string
  readonly owner: boolean
  readonly titleRef?: Ref<HTMLHeadingElement>
  readonly leave: ButtonDoes
  readonly invite: ButtonDoes
}): ReactElement =>
  renderBlockHead({
    title: words['people.title'],
    intro: fillPlaceholders(words[owner ? 'people.intro' : 'people.introMember'], { organization }),
    titleRef,
    buttons: (
      <>
        <button
          type="button"
          data-slot="button"
          className={computePartButtonClasses({ variant: 'outline' })}
          {...leave}
        >
          {words['people.leave']}
        </button>
        {owner && (
          <button
            type="button"
            data-slot="button"
            className={computePartButtonClasses()}
            {...invite}
          >
            {renderStrokes(PLUS)}
            {words['people.invite']}
          </button>
        )}
      </>
    ),
  })

/** The ids tying a tab to what it opens, under the block's own `id`. */
export const tabIds = (id: string, tab: PeopleTab) => ({
  tab: `${id}-${tab}-tab`,
  panel: `${id}-${tab}`,
})

/** The two tabs of an owner: the people, and how many invitations wait, none included. */
export const renderPeopleTabs = ({
  id,
  words,
  open,
  waiting,
  tab: doesOf,
}: {
  /** Absent from the server's draw, which opens no other tab. */
  readonly id?: string
  readonly words: OrganizationPeopleWords
  readonly open: PeopleTab
  readonly waiting: number
  readonly tab: (tab: PeopleTab) => ButtonDoes
}): ReactElement => {
  const labels = [
    ['people', words['people.title']],
    ['invitations', fillPlaceholders(words['invitations.tab'], { count: waiting })],
  ] as const
  return (
    <div
      role="tablist"
      aria-label={words['people.title']}
      className={PEOPLE_TABS}
    >
      {labels.map(([tab, label]) => (
        <button
          key={tab}
          type="button"
          role="tab"
          {...(id !== undefined && {
            id: tabIds(id, tab).tab,
            'aria-controls': tabIds(id, tab).panel,
          })}
          aria-selected={open === tab}
          tabIndex={open === tab ? 0 : -1}
          className={PEOPLE_TAB}
          {...doesOf(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** One of the two lists, and what is under it: the panel of its tab, when it has one. */
export const renderPeoplePanel = (
  children: ReactNode,
  tab?: { readonly id: string; readonly of: PeopleTab; readonly open: PeopleTab }
): ReactElement => (
  <div
    className={PEOPLE_PANEL}
    {...(tab !== undefined && {
      role: 'tabpanel',
      id: tabIds(tab.id, tab.of).panel,
      'aria-labelledby': tabIds(tab.id, tab.of).tab,
      hidden: tab.of !== tab.open,
    })}
  >
    {children}
  </div>
)
