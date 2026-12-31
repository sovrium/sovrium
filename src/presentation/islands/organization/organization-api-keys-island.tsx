/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense } from 'react'
import { renderApiKeys } from '@/presentation/design/organization-api-keys-markup'
import { resolvePageLocale } from '../runtime/page-locale'
import { reaching, useBlockQuestion, useOrganizationName } from './organization-block'
import { useApiKeys } from './use-api-keys'
import type {
  OrganizationApiKey,
  OrganizationApiKeys,
} from '@/domain/models/app/auth/organization-api-keys-service'
import type { OrganizationApiKeysWords } from '@/presentation/design/organization-api-keys-words'
import type { ReactElement } from 'react'

const loadCreate = () => import('./create-api-key-dialog')
const loadRevoke = () => import('./revoke-api-key-dialog')
const CreateApiKeyDialog = lazy(loadCreate)
const RevokeApiKeyDialog = lazy(loadRevoke)
const FOR_CREATE = reaching(loadCreate)
const FOR_REVOKE = reaching(loadRevoke)

/** What the server draws the block from, sent with it. */
interface ApiKeysProps {
  readonly keys: OrganizationApiKeys
  readonly words: OrganizationApiKeysWords
  /** The locale the app declares for the page language, when it declares one. */
  readonly locale?: string
}

/**
 * `organization-api-keys`: the keys that work in the organisation its reader
 * works in, every one for an owner and her own for a member. She makes one, sees
 * it once, and ends any she may. What the server drew stays as it is, and
 * nothing is asked of it until she acts.
 */
export default function OrganizationApiKeysIsland({
  keys: drawn,
  words,
  locale = resolvePageLocale(),
}: ApiKeysProps): ReactElement {
  const { keys: read, reread } = useApiKeys(drawn)
  const organization = { ...drawn.organization, ...useOrganizationName(drawn.organization) }
  const keys = { ...read, organization }
  const { title, question, ask, close } = useBlockQuestion<'create' | OrganizationApiKey>()
  return renderApiKeys({
    keys,
    words,
    locale,
    titleRef: title,
    create: { ...FOR_CREATE, onClick: (event) => ask('create', event.currentTarget) },
    revoke: (key) => ({ ...FOR_REVOKE, onClick: (event) => ask(key, event.currentTarget) }),
    children: question !== undefined && (
      <Suspense fallback={null}>
        {question === 'create' ? (
          <CreateApiKeyDialog
            {...{ organization, words }}
            onClose={() => close()}
          />
        ) : (
          <RevokeApiKeyDialog
            {...{ apiKey: question, keys, words, reread }}
            onClose={close}
          />
        )}
      </Suspense>
    ),
  })
}
