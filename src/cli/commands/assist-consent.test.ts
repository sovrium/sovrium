/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUILDER_CONSENT_TTL_MS } from '@/domain/models/api/config/builder-channel'
import { inBoth, lostInPart } from '@/domain/models/app/edit-operation-loss-words-service'
import { createConsentBook } from './assist-consent'
import type { ConsentBook } from './assist-consent'

const HASH = 'c'.repeat(64)
const TOKEN = 'd'.repeat(64)
const call = { id: 'call-1', name: 'sovrium_set_access', arguments: { entity: 'Clients' } }

const openCard = (book = createConsentBook('en')) => {
  const card = book.open({
    turnId: undefined,
    subject: { source: 'call', call },
    planHash: HASH,
    losses: [{ what: 'clients', count: 5 }],
  })
  return { book, card, planId: String(card['planId']) }
}

describe('createConsentBook', () => {
  test('draws an open-to-anyone card from the plan, with its count and a five-minute expiry', () => {
    const before = Date.now()
    const { card } = openCard()
    expect(card['kind']).toBe('open-to-anyone')
    expect(card['planHash']).toBe(HASH)
    expect(card['losses']).toEqual([{ what: 'clients', count: 5 }])
    expect(card.text).toContain('5 clients')
    const expires = Date.parse(String(card['expiresAt']))
    expect(expires).toBeGreaterThanOrEqual(before + BUILDER_CONSENT_TTL_MS - 1000)
  })

  test('asks about a send outside the app on its own card, any opening it makes listed with it', () => {
    const automation = { id: 'call-2', name: 'sovrium_add_automation', arguments: {} }
    const losses = [
      { what: 'Invoices sent to compta@cabinet-morel.example', count: 2 },
      { what: 'clients', count: 5 },
    ]
    const card = createConsentBook('fr').open({
      turnId: undefined,
      subject: { source: 'call', call: automation },
      planHash: HASH,
      losses,
      sendsOutside: true,
    })
    expect(card['kind']).toBe('send-outside')
    expect(card.text).toStartWith('Cette automatisation enverrait par e-mail')
    expect(card['losses']).toEqual(losses)
  })

  test("classes a held plan by the writer's mark, never by the words of what it holds", () => {
    const opening = [{ what: 'Clients sent to a@b.c', count: 3 }]
    const card = createConsentBook('en').open({
      turnId: undefined,
      subject: { source: 'call', call },
      planHash: HASH,
      losses: opening,
    })
    expect(card['kind']).toBe('open-to-anyone')
    expect(card.text).toContain('3 Clients sent to a@b.c')
  })

  test('a declined plan is handed back once, and can no longer be allowed', () => {
    const { book, planId } = openCard()
    expect(book.decline(planId)?.planId).toBe(planId)
    expect(book.decline(planId)).toBeUndefined()
    expect(book.spend({ planId, planHash: HASH, token: TOKEN }, Date.now())).toBeUndefined()
  })

  test('allows the held plan once, for its own digest and token', () => {
    const { book, planId } = openCard()
    const plan = book.spend({ planId, planHash: HASH, token: TOKEN }, Date.now())
    expect(plan?.subject).toEqual({ source: 'call', call })
    expect(book.spend({ planId, planHash: HASH, token: TOKEN }, Date.now())).toBeUndefined()
  })

  test('spends nothing for another digest, and the right one still works after', () => {
    const { book, planId } = openCard()
    expect(
      book.spend({ planId, planHash: 'a'.repeat(64), token: TOKEN }, Date.now())
    ).toBeUndefined()
    expect(book.spend({ planId, planHash: HASH, token: TOKEN }, Date.now())).toBeDefined()
  })

  test('refuses a token already spent on another plan', () => {
    const book = createConsentBook('en')
    const first = openCard(book)
    const second = openCard(book)
    expect(
      book.spend({ planId: first.planId, planHash: HASH, token: TOKEN }, Date.now())
    ).toBeDefined()
    expect(
      book.spend({ planId: second.planId, planHash: HASH, token: TOKEN }, Date.now())
    ).toBeUndefined()
  })

  test('refuses a yes given after the card expired, and one for a declined plan', () => {
    const { book, planId } = openCard()
    const late = Date.now() + BUILDER_CONSENT_TTL_MS + 1000
    expect(book.spend({ planId, planHash: HASH, token: TOKEN }, late)).toBeUndefined()
    const declined = openCard()
    declined.book.decline(declined.planId)
    expect(
      declined.book.spend({ planId: declined.planId, planHash: HASH, token: TOKEN }, Date.now())
    ).toBeUndefined()
  })

  test('asks before adding a kind of thing anyone could get into, about every record added later', () => {
    const card = createConsentBook('en').open({
      turnId: undefined,
      subject: {
        source: 'call',
        call: { id: 'call-2', name: 'sovrium_add_entities', arguments: { entities: [] } },
      },
      planHash: HASH,
      losses: [{ what: 'growers', count: 0 }],
    })
    expect(card['kind']).toBe('open-to-anyone')
    expect(card.text).toBe(
      'Anyone can get in to this app by themselves, so every record added to it later can be seen and changed by anyone. Add it anyway?'
    )
  })

  test('names a restore card as a restore', () => {
    const book = createConsentBook('en')
    const card = book.open({
      turnId: undefined,
      subject: { source: 'restore', checkpointId: 'x' },
      kind: 'restore',
      planHash: HASH,
      losses: [{ what: 'clients', count: 2 }],
    })
    expect(card['kind']).toBe('restore')
    expect(card['turnId']).toBeUndefined()
  })

  describe('in the window language', () => {
    const addKinds = {
      source: 'call',
      call: { id: 'call-3', name: 'sovrium_add_entities', arguments: { entities: [] } },
    } as const
    const setAccess = { source: 'call', call } as const
    const restore = { source: 'restore', checkpointId: 'x' } as const
    const removeCall = {
      source: 'call',
      call: { id: 'call-4', name: 'sovrium_remove_sample_data', arguments: {} },
    } as const
    const dropField = {
      source: 'call',
      call: { id: 'call-5', name: 'sovrium_remove_field', arguments: {} },
    } as const
    const CARDS = [
      {
        name: 'new kind open to anyone',
        subject: addKinds,
        kind: undefined,
        losses: [{ what: 'growers', count: 0 }],
      },
      {
        name: 'nothing recorded yet',
        subject: setAccess,
        kind: undefined,
        losses: [{ what: 'clients', count: 0 }],
      },
      {
        name: 'opens records',
        subject: setAccess,
        kind: undefined,
        losses: [{ what: 'clients', count: 5 }],
      },
      {
        name: 'opens an unknown number',
        subject: setAccess,
        kind: undefined,
        losses: [{ what: 'clients', count: null }],
      },
      {
        name: 'restore',
        subject: restore,
        kind: 'restore',
        losses: [{ what: 'clients', count: 2 }],
      },
      {
        name: 'remove sample data',
        subject: removeCall,
        kind: 'remove-sample-data',
        losses: [{ what: 'clients', count: 3 }],
      },
      {
        name: 'data loss on restore',
        subject: restore,
        kind: 'data-loss',
        losses: [
          { what: 'clients', count: 2 },
          { what: 'notes', count: null },
        ],
      },
      {
        name: 'data loss',
        subject: dropField,
        kind: undefined,
        losses: [{ what: 'Email', count: 4 }],
      },
    ] as const

    const textOf = (
      locale: 'en' | 'fr',
      card: Pick<Parameters<ConsentBook['open']>[0], 'subject' | 'kind' | 'losses'>
    ) =>
      createConsentBook(locale).open({
        turnId: undefined,
        subject: card.subject,
        ...(card.kind === undefined ? {} : { kind: card.kind }),
        planHash: HASH,
        losses: card.losses,
      }).text

    test.each(CARDS.map((card) => [card.name, card] as const))(
      'writes the %s card in French, as "tu", apart from the English',
      (_name, card) => {
        const french = textOf('fr', card)
        expect(french).not.toBe(textOf('en', card))
        expect(french).not.toMatch(/\bvous\b|\bvotre\b|\bvos\b/i)
        expect(french).toMatch(/ \?$/)
      }
    )

    test('says what a change deletes, and that asking again does not bring it back', () => {
      const phones = {
        subject: dropField,
        losses: [{ what: 'Phone of 3 clients', count: 3 }],
      } as const
      expect(textOf('en', phones)).toBe(
        'This change deletes data: Phone of 3 clients. Asking again does not bring them back. Allow it?'
      )
      expect(textOf('fr', phones)).toBe(
        'Cette modification supprime des données : Phone of 3 clients. Le redemander ne les fera pas revenir. Autoriser ?'
      )
    })

    test('names what is lost in French where it has French words, and in the rows of the card too', () => {
      const losses = [{ ...inBoth('Phone of 3 clients', 'Phone de 3 clients'), count: 3 }]
      expect(textOf('en', { subject: dropField, losses })).toContain('data: Phone of 3 clients.')
      expect(textOf('fr', { subject: dropField, losses })).toBe(
        'Cette modification supprime des données : Phone de 3 clients. Le redemander ne les fera pas revenir. Autoriser ?'
      )
      const card = createConsentBook('fr').open({
        turnId: 'turn-1',
        planHash: HASH,
        subject: dropField,
        losses,
      })
      expect(card['losses']).toEqual([{ what: 'Phone de 3 clients', count: 3 }])
    })

    test('says an unknown count in French', () => {
      expect(textOf('fr', CARDS[3])).toBe(
        'Ceci ouvre un nombre inconnu de clients à tout le monde, connecté ou non. L’autoriser ?'
      )
    })
  })
})

/** The sentence of a going back's card. */
const cardOf = (
  locale: 'en' | 'fr',
  {
    later = 0,
    ...plan
  }: Pick<Parameters<ConsentBook['open']>[0], 'kind' | 'losses'> & {
    readonly later?: number
    readonly missing?: NonNullable<Parameters<ConsentBook['open']>[0]['goingBack']>['missing']
    readonly found?: NonNullable<Parameters<ConsentBook['open']>[0]['goingBack']>['found']
  }
): string =>
  createConsentBook(locale).open({
    turnId: undefined,
    subject: { source: 'restore', checkpointId: 'x' },
    planHash: HASH,
    kind: plan.kind,
    losses: plan.losses,
    goingBack: { later, missing: plan.missing ?? [], found: plan.found },
  }).text

describe('the card of a going back', () => {
  const NOTHING_FOUND = { sent: [], run: [], opened: [] }
  test('says how many later changes go too, and that no record is lost', () => {
    const nothing = { kind: 'restore', losses: [] } as const
    expect(cardOf('en', nothing)).toBe(
      'Go back to how your app was before this change? No record is lost.'
    )
    expect(cardOf('en', { ...nothing, later: 1 })).toBe(
      'Go back to how your app was before this change? The change made after it goes too. No record is lost.'
    )
    expect(cardOf('fr', { ...nothing, later: 2 })).toBe(
      'Revenir à ton app telle qu’elle était avant ce changement ? Les 2 changements faits après partent aussi. Aucune fiche n’est perdue.'
    )
  })

  test('says just before it asks which values cannot come back, by number when it is known', () => {
    const missing = [
      { what: 'phone of clients', count: 5 },
      { what: 'note of clients', count: null },
    ]
    const nothing = { kind: 'restore', losses: [], missing } as const
    expect(cardOf('en', nothing)).toEndWith(
      'No record is lost. Values that cannot come back: 5 phone of clients, note of clients.'
    )
    expect(cardOf('fr', nothing)).toEndWith(
      'Aucune fiche n’est perdue. Valeurs qui ne peuvent pas revenir : 5 phone of clients, note of clients.'
    )
    const losses = [{ what: 'clients', count: 2 }]
    for (const kind of ['restore', 'data-loss'] as const)
      expect(cardOf('en', { kind, losses, missing })).toEndWith(
        'Values that cannot come back: 5 phone of clients, note of clients. Go back?'
      )
    const found = { ...NOTHING_FOUND, opened: losses }
    expect(cardOf('en', { kind: 'open-to-anyone', losses, missing, found })).toEndWith(
      'Values that cannot come back: 5 phone of clients, note of clients. Allow it?'
    )
  })

  test('never says that nothing is lost when a value comes back in part', () => {
    const missing = [
      { ...lostInPart({ what: 'price of quotes' }), count: 2, inPart: true as const },
    ]
    const nothing = { kind: 'restore', losses: [], missing } as const
    expect(cardOf('en', nothing)).toBe(
      'Go back to how your app was before this change? Values that cannot come back: 2 price of quotes (in part).'
    )
    expect(cardOf('fr', nothing)).toBe(
      'Revenir à ton app telle qu’elle était avant ce changement ? Valeurs qui ne peuvent pas revenir : 2 price of quotes (en partie).'
    )
  })

  test('counts the records that stay, or the values it deletes, never saying nothing is lost', () => {
    const losses = [
      { what: 'clients', count: 2 },
      { what: 'notes', count: null },
    ]
    expect(cardOf('en', { kind: 'restore', losses, later: 1 })).toBe(
      'Going back puts your app back as it was before this change, and does not touch your records. What was recorded since stays: 2 clients, an unknown number of notes. The change made after it goes too. Go back?'
    )
    const phones = [{ what: 'phone numbers', count: 5 }]
    expect(cardOf('en', { kind: 'data-loss', losses: phones, later: 1 })).toBe(
      'Going back deletes data: 5 phone numbers. The change made after it goes too. Your records stay. Go back?'
    )
    const numeros = [{ what: 'numéros de téléphone', count: 5 }]
    expect(cardOf('fr', { kind: 'data-loss', losses: numeros, later: 1 })).toBe(
      'Revenir en arrière supprime des données : 5 numéros de téléphone. Le changement fait après part aussi. Tes fiches restent. Revenir en arrière ?'
    )
  })

  test('says in French what the app would send or do by itself again', () => {
    const sent = [{ ...inBoth('Bills sent to a@b.c', 'Bills, à a@b.c'), count: 2 }]
    expect(
      cardOf('fr', { kind: 'send-outside', losses: sent, found: { ...NOTHING_FOUND, sent } })
    ).toBe(
      'Revenir à ton app telle qu’elle était avant ce changement ? Cela remet une automatisation qui envoie hors de ton app à chaque fois qu’elle tourne : Bills, à a@b.c. L’autoriser ?'
    )
  })

  test('says what the app would send, do by itself or open again', () => {
    const losses = [{ what: 'clients', count: 2 }]
    expect(
      cardOf('en', { kind: 'send-outside', losses, found: { ...NOTHING_FOUND, sent: losses } })
    ).toBe(
      'Go back to how your app was before this change? This brings back an automation that sends outside your app each time it runs: clients. Allow it?'
    )
    expect(
      cardOf('fr', { kind: 'data-loss', losses, found: { ...NOTHING_FOUND, run: losses } })
    ).toBe(
      'Revenir à ton app telle qu’elle était avant ce changement ? Cela remet une automatisation qui agit d’elle-même : clients. L’autoriser ?'
    )
    expect(
      cardOf('en', { kind: 'open-to-anyone', losses, found: { ...NOTHING_FOUND, opened: losses } })
    ).toBe(
      'Go back to how your app was before this change? This opens 2 clients to anyone, signed in or not. Allow it?'
    )
  })
})
