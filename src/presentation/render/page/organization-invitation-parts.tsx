/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formatInvitationDeadline } from '@/domain/models/app/pages/invitation-vars-service'
import * as classes from '@/presentation/design/engine-page-default-classes'
import type { EnginePageContext } from './engine-page-document-parts'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'
import type { ReactElement } from 'react'

/**
 * One fact. The word holds both (`Your role: {role}`); its term is drawn
 * without the colon, which stays for whoever hears the page or copies it.
 */
function Fact({
  word,
  slot,
  value,
}: {
  readonly word: string
  readonly slot: string
  readonly value: string
}): ReactElement {
  const [head = ''] = word.split(`{${slot}}`)
  const term = head.replace(/\s?:\s?$/, '').trimEnd()
  return (
    <div className={classes.ENGINE_PAGE_FACT}>
      <dt className={classes.ENGINE_PAGE_FACT_TERM}>
        {term}
        <span className="sr-only">{head.slice(term.length) || ': '}</span>
      </dt>
      <dd className={classes.ENGINE_PAGE_FACT_VALUE}>{value}</dd>
    </div>
  )
}

/** What she is invited as, and the last day she can accept. */
export function Facts({
  context: { locale, words },
  role,
  expiresAt,
  timeZone,
}: {
  readonly context: EnginePageContext
  readonly role: OrganizationRole
  readonly expiresAt: Readonly<Date>
  readonly timeZone: string
}): ReactElement {
  return (
    <dl className={classes.ENGINE_PAGE_FACTS}>
      <Fact
        word={words('organizations.join.facts.role')}
        slot="role"
        value={words(`organizations.role.${role}`)}
      />
      <Fact
        word={words('organizations.join.facts.until')}
        slot="date"
        value={formatInvitationDeadline(expiresAt, locale, timeZone)}
      />
    </dl>
  )
}
