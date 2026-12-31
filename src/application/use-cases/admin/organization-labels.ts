/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the console prints of a customer organisation, in the reader's language:
 * what it is called, where it stands, how many people belong to it and who
 * owns it. An erased one keeps no name and has no owner to look for, so its
 * owners are left blank rather than said to be missing.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { ConsoleLanguage } from './operator-language'
import type { StaffOrganizationRecord } from '@/application/ports/repositories/auth/organization-repository'
import type { App } from '@/domain/models/app'

/** The console's words for an organisation, per language. */
const WORDS: Readonly<
  Record<
    ConsoleLanguage,
    {
      readonly status: Readonly<Record<StaffOrganizationRecord['status'], string>>
      readonly people: (count: number) => string
      readonly noOwner: string
      readonly more: (count: number) => string
      readonly owners: (count: number) => string
    }
  >
> = {
  en: {
    status: { open: 'Open', closed: 'Closed', erased: 'Erased' },
    people: (count) => (count === 1 ? '1 person' : `${count} people`),
    noOwner: 'No owner',
    more: (count) => `${count} more`,
    owners: (count) => (count === 1 ? '1 owner' : `${count} owners`),
  },
  fr: {
    status: { open: 'Ouverte', closed: 'Fermée', erased: 'Effacée' },
    people: (count) => (count < 2 ? `${count} personne` : `${count} personnes`),
    noOwner: 'Aucun propriétaire',
    more: (count) => `${count} de plus`,
    owners: (count) => (count === 1 ? '1 propriétaire' : `${count} propriétaires`),
  },
}

/** The first owner's address and how many more there are; their number when none has an address. */
const ownersLabelOf = (
  { status, owners, ownerCount }: Pick<StaffOrganizationRecord, 'status' | 'owners' | 'ownerCount'>,
  language: ConsoleLanguage
): string => {
  const words = WORDS[language]
  if (status === 'erased') return ''
  if (ownerCount === 0) return words.noOwner
  const [first] = owners
  if (first === undefined) return words.owners(ownerCount)
  return ownerCount === 1 ? first : `${first}, ${words.more(ownerCount - 1)}`
}

/** The words of one organisation; `languages` holds the app's own rewording of the engine's. */
export const organizationLabelsOf = (
  organization: Pick<
    StaffOrganizationRecord,
    'name' | 'status' | 'memberCount' | 'owners' | 'ownerCount'
  >,
  language: ConsoleLanguage,
  languages: App['languages']
) => ({
  nameLabel:
    organization.name ??
    resolveInterpreterString('organizations.records.nameErased', language, languages),
  statusLabel: WORDS[language].status[organization.status],
  memberCountLabel: WORDS[language].people(organization.memberCount),
  ownersLabel: ownersLabelOf(organization, language),
})
