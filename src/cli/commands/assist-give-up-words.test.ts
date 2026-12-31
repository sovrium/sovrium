/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { giveUpWords, unfinishedWords } from './assist-give-up-words'

describe('giveUpWords', () => {
  test('quotes the request, says nothing changed and offers one request to try, in English', () => {
    const words = giveUpWords('en', 'Add a due date to invoices')
    expect(words).toBe(
      'I understood this request: “Add a due date to invoices”. I could not make it with what this app has now, so nothing changed. You can ask for one thing at a time, for example: “Add a list of suppliers”.'
    )
  })

  test('speaks French as tu, and cuts a long request to 120 characters', () => {
    const words = giveUpWords('fr', 'x'.repeat(200))
    expect(words).toContain(`« ${'x'.repeat(120)}… »`)
    expect(words).toContain('Tu peux demander une chose à la fois')
  })

  test('after a change, says what was done from the first sentence of each card, in English', () => {
    const words = giveUpWords('en', 'Add suppliers and their page', [
      'Added Suppliers. You see them now.',
      'Added a due date to Invoices.',
    ])
    expect(words).toBe(
      'I made part of this request: Added Suppliers and Added a due date to Invoices. I could not make the rest with what this app has now. You can ask for one thing at a time, for example: “Add a list of suppliers”.'
    )
  })

  test('after a change, says what was done in French, and never that nothing changed', () => {
    const words = giveUpWords('fr', 'Ajoute des fournisseurs', ['Fournisseurs ajoutés.'])
    expect(words).toContain('J’ai fait une partie de ta demande : Fournisseurs ajoutés.')
    expect(words).not.toContain('rien n’a changé')
  })
})

describe('unfinishedWords', () => {
  test('says it stopped before the end, and that nothing was changed', () => {
    expect(unfinishedWords('en', [])).toBe(
      'I stopped before the end of this request. Nothing was changed in your app. Send your message again, or ask for one thing at a time.'
    )
    expect(unfinishedWords('fr', [''])).toBe(
      'Je n’ai pas terminé cette demande. Rien n’a été modifié dans ton app. Renvoie ton message, ou demande une chose à la fois.'
    )
  })

  test('says what was done once something was, never that nothing changed', () => {
    expect(unfinishedWords('en', ['Added Suppliers. You see them now.', 'Added Due.'])).toBe(
      'I stopped before the end of this request. What was done: Added Suppliers and Added Due. If something is missing, ask only for that.'
    )
    expect(unfinishedWords('fr', ['Fournisseurs ajoutés.'])).toBe(
      'Je n’ai pas terminé cette demande. Voici ce qui est fait : Fournisseurs ajoutés. S’il manque quelque chose, demande seulement ça.'
    )
  })
})
