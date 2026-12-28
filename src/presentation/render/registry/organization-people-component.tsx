/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { BLOCK_ROOT } from '@/presentation/design/organization-block-default-classes'
import { renderPeopleList } from '@/presentation/design/organization-people-list'
import {
  renderPeopleHead,
  renderPeoplePanel,
  renderPeopleTabs,
} from '@/presentation/design/organization-people-markup'
import {
  BORROWED_WORDS,
  MEMBER_WORDS,
  OWNER_WORDS,
  type OrganizationPeopleWord,
} from '@/presentation/design/organization-people-words'
import { pageLocaleOf } from '@/presentation/render/i18n/page-locale'
import { stampedOrganizationFacts } from '@/presentation/render/resolve/organization-blocks-stamp'
import {
  organizationBlockIsland,
  organizationBlockWords,
  organizationWideHost,
  organizationWordKeys,
  UNREADY,
  unready,
} from './organization-block-host'
import type { ComponentRenderer } from './component-dispatch-config'

/** The catalogue key of each word her part in the organisation needs: a member's has none of an owner's. */
const wordKeysFor = (owner: boolean) =>
  ({
    ...organizationWordKeys([...MEMBER_WORDS, ...(owner ? OWNER_WORDS : [])]),
    ...BORROWED_WORDS,
  }) as Readonly<Record<OrganizationPeopleWord, string>>

/**
 * The server's draw of an `organization-people`: the first people of the
 * organisation its reader works in, and their true number. A member's page says
 * nothing of what is an owner's: no tab, no menu, no word and no count of it.
 * Nothing at all is drawn for somebody who works in none.
 */
export const organizationPeopleComponent: ComponentRenderer<'organization-people'> = ({
  component,
  elementProps,
  currentLang,
  languages,
}) => {
  const people = stampedOrganizationFacts(component)
  if (people === undefined) return null
  const { waitingInvitations: waiting, organization, readerId } = people
  const owner = waiting !== undefined
  const words = organizationBlockWords(wordKeysFor(owner), currentLang, languages)
  const locale = pageLocaleOf(currentLang, languages)
  return (
    <div
      {...organizationWideHost(elementProps)}
      {...organizationBlockIsland('people', { people, words, locale })}
    >
      <div className={BLOCK_ROOT}>
        {renderPeopleHead({
          words,
          organization: organization.name,
          owner,
          leave: UNREADY,
          invite: UNREADY,
        })}
        {waiting !== undefined &&
          renderPeopleTabs({ words, open: 'people', waiting, tab: unready })}
        {renderPeoplePanel(
          renderPeopleList(
            people,
            { words, locale: locale ?? 'en-US', readerId, menu: owner ? unready : undefined },
            UNREADY
          )
        )}
      </div>
    </div>
  )
}
