/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { staffProveThemselves } from '@/domain/models/app/auth/organizations-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { PASSKEY_ASK_ATTR, type PasskeyAskWords } from '@/presentation/design/passkey-ask-words'
import { stampTree } from './auth-form-facts-stamp'
import type { App } from '@/domain/models/app'

/** The acts on a customer organisation that ask an administrator for her passkey again. */
const ENDING_ADDRESS = /^\/api\/admin\/organizations\/[^/]+\/(?:close|erase)$/

/** A button whose press closes or erases an organisation. */
const endsOrganization = ({ type, action }: Readonly<Record<string, unknown>>): boolean =>
  type === 'button' &&
  isRecord(action) &&
  action['type'] === 'fetch' &&
  typeof action['url'] === 'string' &&
  ENDING_ADDRESS.test(action['url'])

const wordsIn = (lang: string | undefined, languages: App['languages']): PasskeyAskWords => {
  const word = (key: string): string => resolveInterpreterString(key, lang, languages)
  return {
    title: word('organizations.passkey.title'),
    text: word('organizations.passkey.text'),
    device: word('organizations.passkey.device'),
    cancel: word('dialog.cancel'),
    use: word('organizations.passkey.use'),
    failed: word('organizations.passkey.failed'),
    primary: computePartButtonClasses({ size: 'sm' }),
  }
}

/**
 * `components` with every button that closes or erases an organisation handed
 * the words of the dialog asking for her passkey again, in `lang` as
 * `languages` rewords the engine. The same reference unless `app`, the app
 * whose organisations are ended (the operator's own on a mounted console),
 * asks its administrators for one.
 */
export function stampPasskeyAsk<T>(
  components: T,
  app: App,
  lang: string | undefined,
  languages: App['languages']
): T {
  if (!staffProveThemselves(app)) return components
  const words = JSON.stringify(wordsIn(lang, languages))
  return stampTree(components, (node) =>
    endsOrganization(node)
      ? { ...node, props: { ...(node['props'] as object), [PASSKEY_ASK_ATTR]: words } }
      : node
  ) as T
}
