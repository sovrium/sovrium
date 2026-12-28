/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formatCalendarDate } from '@/domain/kernel/format/calendar-date'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  nameOfPerson,
  type OrganizationPeoplePage,
  type OrganizationPerson,
} from '@/domain/models/app/auth/organization-people-service'
import { computePartButtonClasses } from './button-variant-classes'
import {
  BLOCK_BUTTONS_CELL,
  MENU_CELL,
  PERSON_ROWS,
  QUIET_CELL,
  ROLE_CELL,
} from './organization-block-default-classes'
import {
  renderBlockCell,
  renderBlockTable,
  renderStrokes,
  type ButtonDoes,
} from './organization-block-markup'
import { renderMore } from './organization-people-more'
import type { OrganizationPeopleWords } from './organization-people-words'
import type { ReactElement } from 'react'

/**
 * The people of an organisation, one line each, as the server and the browser
 * both draw them.
 */

/** lucide's `ellipsis`: three dots, each a circle of radius 1, drawn in one stroke. */
const ELLIPSIS = [
  'M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
] as const

/** What the recipe of a button says of a label, of a field and of a glyph it sizes: nothing here. */
const SAID_OF_NO_GLYPH = /invalid|svg|has-|haspopup|select|^(?:group|text|font|white|gap|px|h-)/

/**
 * The button of a person's menu, a glyph alone: the quiet button, less what its
 * recipe says of what it does not hold, because it is on every line.
 */
export const PERSON_MENU = `${computePartButtonClasses({ variant: 'ghost' })
  .split(' ')
  .filter((name) => !SAID_OF_NO_GLYPH.test(name))
  .join(' ')} size-8 pointer-coarse:size-11`

/** What a line of the people is drawn with. */
interface PersonLine {
  readonly words: OrganizationPeopleWords
  readonly locale: string
  readonly readerId: string
  /** What the button of a person's menu does; absent for a member, who has none. */
  readonly menu?: ((person: OrganizationPerson) => ButtonDoes) | undefined
}

/** One person: her name, her address, her role, when she joined, and her menu for an owner. */
const renderPerson = (person: OrganizationPerson, line: PersonLine): ReactElement => {
  const { words, locale, readerId, menu } = line
  const name = nameOfPerson(person)
  return (
    <tr
      key={person.id}
      role="row"
      data-slot="table-row"
    >
      {renderBlockCell(
        'font-medium',
        name,
        <>
          {name}
          {person.userId === readerId && (
            <span className="text-muted-foreground font-normal"> {words['people.you']}</span>
          )}
        </>
      )}
      {renderBlockCell(
        // Where it is narrow, the address standing for a name is not said twice.
        name === person.email ? `${QUIET_CELL} @max-2xl:hidden` : QUIET_CELL,
        person.email,
        person.email
      )}
      {renderBlockCell(ROLE_CELL, undefined, words[`role.${person.role}`])}
      {renderBlockCell(
        QUIET_CELL,
        undefined,
        <>
          <span className="@2xl:hidden">{`${words['people.columns.joined']} `}</span>
          {formatCalendarDate(person.joinedAt, locale) ?? person.joinedAt}
        </>
      )}
      {menu !== undefined && (
        <td
          role="cell"
          className={`${BLOCK_BUTTONS_CELL} ${MENU_CELL}`}
        >
          <button
            type="button"
            aria-haspopup="menu"
            aria-label={fillPlaceholders(words['people.actions'], { name })}
            className={PERSON_MENU}
            {...menu(person)}
          >
            {renderStrokes(ELLIPSIS)}
          </button>
        </td>
      )}
    </tr>
  )
}

/** The people, one line each. */
const renderPeople = (members: readonly OrganizationPerson[], line: PersonLine): ReactElement =>
  renderBlockTable(
    PERSON_ROWS,
    [
      { label: line.words['people.columns.name'] },
      { label: line.words['people.columns.email'], width: 'w-[32%]' },
      { label: line.words['people.columns.role'], width: 'w-28' },
      { label: line.words['people.columns.joined'], width: 'w-28' },
      ...(line.menu === undefined ? [] : [{ width: 'w-14' }]),
    ],
    members.map((person) => renderPerson(person, line))
  )

/** The people an owner or a member reads first: the list, and what is under it. */
export const renderPeopleList = (
  { members, total }: OrganizationPeoplePage,
  line: PersonLine,
  more: ButtonDoes
): ReactElement => (
  <>
    {renderPeople(members, line)}
    {renderMore(
      line.words['people.shown'],
      { shown: members.length, total },
      line.words['people.more'],
      more
    )}
  </>
)
