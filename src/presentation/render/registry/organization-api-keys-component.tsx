/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderApiKeys } from '@/presentation/design/organization-api-keys-markup'
import {
  KEYS_BORROWED_WORDS,
  KEYS_MEMBER_WORDS,
  KEYS_OWNER_WORDS,
  type OrganizationApiKeysWord,
} from '@/presentation/design/organization-api-keys-words'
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
    ...organizationWordKeys([...KEYS_MEMBER_WORDS, ...(owner ? KEYS_OWNER_WORDS : [])]),
    ...KEYS_BORROWED_WORDS,
  }) as Readonly<Record<OrganizationApiKeysWord, string>>

/**
 * The server's draw of an `organization-api-keys`: every key that works in the
 * organisation its reader works in for an owner, her own for a member, and
 * nothing of a key that would let anybody use it. Nothing at all is drawn for
 * somebody who works in none.
 */
export const organizationApiKeysComponent: ComponentRenderer<'organization-api-keys'> = ({
  component,
  elementProps,
  currentLang,
  languages,
}) => {
  const keys = stampedOrganizationFacts(component)
  if (keys === undefined) return null
  const words = organizationBlockWords(wordKeysFor(keys.owner), currentLang, languages)
  const locale = pageLocaleOf(currentLang, languages)
  return (
    <div
      {...organizationWideHost(elementProps)}
      {...organizationBlockIsland('api-keys', { keys, words, locale })}
    >
      {renderApiKeys({
        keys,
        words,
        locale: locale ?? 'en-US',
        create: UNREADY,
        revoke: unready,
      })}
    </div>
  )
}
