/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PASSKEY_ASK_ATTR, type PasskeyAskWords } from '@/presentation/design/passkey-ask-words'
import { stampPasskeyAsk } from './passkey-ask-stamp'
import type { App } from '@/domain/models/app'

const appWith = (auth: object): App =>
  ({ name: 'joinery', auth: { strategies: [{ type: 'emailAndPassword' }], ...auth } }) as App

const ASKING = appWith({ organizations: {}, passkeys: { requireForAdmin: true } })

const button = (url: string) => ({
  type: 'button',
  label: 'Go',
  props: { type: 'button' },
  action: { type: 'fetch', url, method: 'POST' },
})

const wordsOf = (node: unknown): PasskeyAskWords | undefined => {
  const raw = (node as { readonly props: Record<string, string> }).props[PASSKEY_ASK_ATTR]
  return raw === undefined ? undefined : (JSON.parse(raw) as PasskeyAskWords)
}

describe('stampPasskeyAsk', () => {
  test('hands the words to the buttons that close and erase, at any depth, and to no other', () => {
    const tree = [
      {
        type: 'container',
        children: [
          button('/api/admin/organizations/org-1/close'),
          button('/api/admin/organizations/org-1/erase'),
          button('/api/admin/organizations'),
          button('/api/organizations/org-1/close'),
        ],
      },
    ]
    const [box] = stampPasskeyAsk(tree, ASKING, 'en', undefined)
    const [close, erase, open, hers] = (box as (typeof tree)[number]).children.map(wordsOf)
    expect(close).toMatchObject({
      title: 'Confirm it is you',
      cancel: 'Cancel',
      use: 'Use my passkey',
      failed: 'Your passkey was not confirmed. Nothing changed. Try again.',
    })
    expect(erase).toEqual(close as PasskeyAskWords)
    expect([open, hers]).toEqual([undefined, undefined])
  })

  test('words them in the language of the page', () => {
    const [close] = stampPasskeyAsk(
      [button('/api/admin/organizations/org-1/close')],
      ASKING,
      'fr',
      undefined
    )
    expect(wordsOf(close)?.title).toBe('Confirme que c’est toi')
  })

  test('changes nothing where administrators need no passkey, or no organisation is served', () => {
    const tree = [button('/api/admin/organizations/org-1/close')]
    for (const app of [
      appWith({ organizations: {} }),
      appWith({ passkeys: { requireForAdmin: true } }),
    ]) {
      expect(stampPasskeyAsk(tree, app, 'en', undefined)).toBe(tree)
    }
  })
})
