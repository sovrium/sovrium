/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PEOPLE_ALREADY_SIGN_IN } from '@/domain/models/app/edit-operation-sign-in-service'
import { builderWords } from './assist-words'
import type { OperationDone } from '@/domain/models/api/config'

const call = (name: string, args: Record<string, unknown>) => ({
  id: 'call-1',
  name: `sovrium_${name}`,
  arguments: args,
})

const done = (changed: OperationDone['changed'], live = false): OperationDone => ({
  status: 'done',
  summary: 'Added Purchase order. Tell the person it can be made required; call set_access.',
  changed,
  live,
})

const ENGINE_WORDS = /the person|\bask\b|\bcall\b|tool|add_page|set_access|add_entities/i

describe('builderWords', () => {
  test('a change card says what changed, never the engine words meant for the model', () => {
    const words = builderWords('en')
    const card = words.change(
      call('add_field', { entity: 'Invoices', name: 'Purchase order', kind: 'text' }),
      done([{ kind: 'field', name: 'Purchase order', entity: 'Invoices' }])
    )
    expect(card).toContain('Purchase order')
    expect(card).not.toMatch(ENGINE_WORDS)
  })

  test('in French, the step and the card speak to the person as tu', () => {
    const words = builderWords('fr')
    const page = call('add_page', { pattern: 'list', entity: 'Fournisseurs' })
    const card = words.change(
      page,
      done(
        [
          { kind: 'sign-in', name: 'Sign-in', showMe: '/login' },
          { kind: 'page', name: 'fournisseurs', showMe: '/fournisseurs' },
        ],
        true
      )
    )
    for (const text of [words.step(page), card]) {
      expect(text).not.toMatch(/\b(vous|votre|vos|the|will|your|shows|starts)\b/i)
      expect(text).not.toMatch(ENGINE_WORDS)
    }
    expect(card).toContain('/fournisseurs')
    expect(card).toContain('connexion')
    expect(card).toContain('déjà visible')
  })

  test('a page card for signed-in people says what anyone can still do, never only them', () => {
    const page = call('add_page', { pattern: 'list', entity: 'Bookings' })
    const parts: OperationDone['changed'] = [
      { kind: 'page', name: 'Bookings', showMe: '/bookings' },
    ]
    const en = builderWords('en')
    expect(en.change(page, done(parts))).toContain('Only signed-in people can open it.')

    const open = { ...done(parts), openToAnyone: ['records', 'sign-up'] as const }
    const card = en.change(page, open)
    expect(card).not.toContain('Only signed-in people')
    expect(card).toContain('Anyone can get in by themselves')
    expect(card).toContain('can still be seen by anyone')

    const fr = builderWords('fr').change(page, { ...open, openToAnyone: ['records'] })
    expect(fr).not.toContain('Seules les personnes connectées')
    expect(fr).toContain('reste visible par tout le monde')
    expect(fr).not.toContain('compte')
    expect(fr).not.toMatch(/\b(vous|votre|vos)\b/i)
  })

  test('a kind of thing added where anyone can get in says anyone can see and change them', () => {
    const add = call('add_entities', { entities: [{ name: 'Growers' }] })
    const parts: OperationDone['changed'] = [{ kind: 'entity', name: 'Growers' }]
    const open = { ...done(parts), openToAnyone: ['sign-up'] as const }
    expect(builderWords('en').change(add, open)).toContain(
      'Anyone can get in by themselves, so anyone can see and change them.'
    )
    expect(builderWords('fr').change(add, open)).toContain(
      'N’importe qui peut entrer de lui-même, donc tout le monde peut les voir et les modifier.'
    )
    expect(builderWords('en').change(add, done(parts))).not.toContain('Anyone can get in')
  })

  test('a step whose call leaves out a name it needs says the general step, never a sentence with a hole', () => {
    expect(builderWords('fr').step(call('add_page', { pattern: 'form' }))).toBe(
      'Modification de ton app'
    )
    expect(builderWords('en').step(call('add_field', { name: 'Due date' }))).toBe('Making a change')
    expect(
      builderWords('fr').step(call('add_page', { pattern: 'form', entity: 'Fournisseurs' }))
    ).toBe('Ajout d’une page de formulaire pour Fournisseurs')
  })

  test('a board or calendar step names the pattern in the person words', () => {
    expect(
      builderWords('en').step(call('add_page', { pattern: 'calendar', entity: 'Bookings' }))
    ).toContain('calendar')
  })
})

describe('the sign-in card', () => {
  const signIn = { kind: 'sign-in', name: 'Sign-in', showMe: '/login' } as const

  test('opens on sign-in, says the app on the right asks for the account, names no terminal way', () => {
    const card = builderWords('en').change(
      call('set_access', { entity: 'Suppliers', can: 'see', who: 'signed-in' }),
      done([signIn])
    )
    expect(card).toMatch(/^Sign-in is now on/)
    expect(card).toContain('on the right')
    expect(card).not.toMatch(
      /admin create|one-time token|sovrium dev|terminal|first time the app opens/i
    )
    expect(card).not.toMatch(/^Changed/)
  })

  test('in French, the same, as tu, never the first opening', () => {
    const card = builderWords('fr').change(
      call('set_access', { entity: 'Fournisseurs', can: 'see', who: 'signed-in' }),
      done([signIn])
    )
    expect(card).toContain('l’app à droite')
    expect(card).not.toMatch(/première ouverture|\b(vous|votre|vos)\b/i)
  })

  test('a write that did not turn sign-in on says nothing of it', () => {
    const card = builderWords('en').change(
      call('add_field', { entity: 'Invoices', name: 'Purchase order', kind: 'text' }),
      done([{ kind: 'field', name: 'Purchase order', entity: 'Invoices' }])
    )
    expect(card).not.toMatch(/sign-in/i)
  })
})

describe('builderWords steps and refusals', () => {
  test('a step naming what the app does not have is the general step', () => {
    const words = builderWords('en', (name) => name === 'Invoices')
    expect(words.step(call('add_page', { pattern: 'list', entity: 'Invoices' }))).toBe(
      'Adding a list page of Invoices'
    )
    expect(words.step(call('add_page', { pattern: 'form', entity: 'login' }))).toBe(
      'Making a change'
    )
  })

  test('a page asked for to sign in, where people already do, is said in the person’s words', () => {
    const words = builderWords('fr')
    const refused = {
      status: 'refused' as const,
      reason: 'already-exists' as const,
      summary: `${PEOPLE_ALREADY_SIGN_IN}, on the engine's own sign-in page, at /login.`,
    }
    const found = {
      status: 'found' as const,
      summary: `${PEOPLE_ALREADY_SIGN_IN}, on its page, /login. Nothing was changed.`,
      places: [],
      showMe: '/login',
    }
    expect(words.unchanged(call('add_page', { pattern: 'form' }), refused)).toContain('déjà')
    expect(words.unchanged(call('add_page', { entity: 'login' }), found)).toContain('déjà')
    expect(words.unchanged(call('add_field', {}), refused)).toBeUndefined()
    // POSITIVE CONTROL: a found answer of anything else is not said
    expect(
      words.unchanged(call('add_page', { entity: 'Clients' }), { ...found, summary: 'Here.' })
    ).toBeUndefined()
  })
})
