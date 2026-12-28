/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapObjectNodes, stringLeaves } from '@/domain/kernel/config-parsing/config-node-walk'
import { languageOwnAddresses, pageRoutePatterns } from '@/domain/kernel/matching/localized-path'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  ACCOUNT_DELETION_HOLD_ATTR,
  type AccountDeletionHold,
} from '@/presentation/design/account-deletion-words'
import { PART_BUTTON_PRIMARY, PART_BUTTON_SIZE } from '@/presentation/design/button-variant-classes'
import { someComponentInTree } from './component-template-walker'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** The two addresses that delete an account: in some days, or by a mailed link. */
const DELETION_ADDRESSES = new Set<unknown>(['/api/account/delete', '/api/auth/delete-user'])

/** Whether a node is a button whose press asks for the deletion of an account. */
const asksDeletion = (node: { readonly type?: unknown; readonly action?: unknown }): boolean => {
  if (node.type !== 'button') return false
  const action = node.action as { readonly type?: unknown; readonly url?: unknown } | undefined
  return action?.type === 'fetch' && DELETION_ADDRESSES.has(action.url)
}

/**
 * The page of the app that lists the people of an organisation, at the address
 * it has in the language of the page read: the one its members alone may open
 * when there is one, else the first that places the block. A page of one
 * record is none: its address is not whole.
 */
export const peoplePageOf = (
  { pages, components, languages }: App,
  urlLanguage?: string
): string | undefined => {
  const codes = (languages?.supported ?? []).map(({ code }) => code)
  const placing = (pages ?? [])
    .filter((page) =>
      someComponentInTree(page.components, components, ({ type }) => type === 'organization-people')
    )
    .map(({ path, access }) => {
      const patterns = pageRoutePatterns(path)
      const own =
        urlLanguage === undefined ? patterns : languageOwnAddresses(patterns, urlLanguage, codes)
      return { access, address: own.find((address) => !address.includes(':')) }
    })
    .filter(({ address }) => address !== undefined)
  const forMembers = placing.find(({ access }) =>
    stringLeaves(access).some((need) => need.startsWith('organization:'))
  )
  return (forMembers ?? placing[0])?.address
}

/** What the dialog says in the page language, and the page it leads to. */
const holdFor = (
  app: App,
  lang: string | undefined,
  urlLanguage: string | undefined
): AccountDeletionHold => {
  const word = (key: string): string => resolveInterpreterString(key, lang, app.languages)
  return {
    title: word('organizations.accountDeletion.title'),
    body: word('organizations.accountDeletion.body'),
    bodyMany: word('organizations.accountDeletion.bodyMany'),
    close: word('dialog.close'),
    go: word('organizations.accountDeletion.go'),
    failed: word('organizations.failed.body'),
    primary: PART_BUTTON_PRIMARY,
    size: PART_BUTTON_SIZE,
    page: peoplePageOf(app, urlLanguage),
  }
}

/**
 * `components` with every button that asks for the deletion of an account
 * carrying what to say when the account is the only owner of an organisation.
 * An app without organisations, and a page without such a button, come back as
 * they are.
 */
export const stampAccountDeletion = <T extends Page['components'] | App['components']>(
  components: T,
  {
    app,
    lang,
    urlLanguage,
  }: {
    readonly app: App
    readonly lang: string | undefined
    readonly urlLanguage: string | undefined
  }
): T => {
  if (app.auth?.organizations === undefined) return components
  if (!stringLeaves(components).some((leaf) => DELETION_ADDRESSES.has(leaf))) return components
  const hold = JSON.stringify(holdFor(app, lang, urlLanguage))
  return mapObjectNodes(components, (node) =>
    asksDeletion(node)
      ? { ...node, props: { ...(node['props'] as object), [ACCOUNT_DELETION_HOLD_ATTR]: hold } }
      : node
  ) as T
}
