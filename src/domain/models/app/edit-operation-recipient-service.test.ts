/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import {
  isOwnerSaid,
  onlyToAGivenAddress,
  ownerRecipient,
  recipientOf,
} from './edit-operation-recipient-service'
import type { EditPlan } from './edit-operation-plan-service'

const entityWith = (fields: readonly object[]): EntityPart => {
  const [entity] = readAppParts({ tables: [{ id: 1, name: 'deals', fields }] }).entities
  if (entity === undefined) throw new Error('no entity')
  return entity
}

const TITLE = { id: 1, name: 'title', label: 'Title', type: 'single-line-text' }
const EMAIL = { id: 2, name: 'client_email', label: 'Client email', type: 'email' }
const FOLLOWED = { id: 3, name: 'followed_by', label: 'Followed by', type: 'user' }
const TEAM = { id: 4, name: 'team', label: 'Team', type: 'user', allowMultiple: true }
const OWNER = { id: 5, name: 'owner', label: 'Owner', type: 'user' }

const DEALS = entityWith([TITLE, EMAIL, FOLLOWED, TEAM])

/** What a refusal says; `undefined` when it is a recipient. */
const refusal = (found: ReturnType<typeof recipientOf>): string | undefined =>
  'kind' in found && found.kind === 'answer' ? found.result.summary : undefined

describe('isOwnerSaid', () => {
  test('is her word for herself, in any letter case', () => {
    expect(
      ['me', ' Me ', 'moi', 'myself', 'the owner'].map((to) => isOwnerSaid(DEALS, to))
    ).toEqual([true, true, true, true, true])
    expect(isOwnerSaid(DEALS, 'Client email')).toBe(false)
  })

  test('is the detail when the record has one called that', () => {
    const owned = entityWith([TITLE, OWNER])
    expect(isOwnerSaid(owned, 'the owner')).toBe(false)
    expect(isOwnerSaid(owned, 'owner')).toBe(false)
    expect(isOwnerSaid(owned, 'me')).toBe(true)
  })
})

describe('ownerRecipient', () => {
  test('is her address, named in the answer', () => {
    expect(
      ownerRecipient({ kind: 'address', address: 'helene@atelier-lune.example' }, true)
    ).toEqual({
      to: 'helene@atelier-lune.example',
      words: 'the owner of the app, helene@atelier-lune.example',
    })
  })

  test('says what to do when there is no account, none possible, or none readable', () => {
    expect(refusal(ownerRecipient({ kind: 'none' }, true))).toBe(
      `"me" is the owner of the app, and nobody has an owner's account yet. Nothing was changed. Open the app to make the owner's account, or give the address the email goes to.`
    )
    expect(refusal(ownerRecipient({ kind: 'none' }, false))).toContain('this app has no accounts')
    expect(refusal(ownerRecipient({ kind: 'unknown' }, true))).toContain('could not be read')
  })
})

describe('recipientOf', () => {
  test('is an address as said, or an email detail every record holds', () => {
    expect(recipientOf(DEALS, ' a@studio.example ', 'loop.item')).toEqual({
      to: 'a@studio.example',
      words: 'a@studio.example',
    })
    const sure = entityWith([TITLE, { ...EMAIL, required: true }])
    expect(recipientOf(sure, 'client email', 'loop.item')).toEqual({
      to: '{{loop.item.client_email}}',
      words: 'the client email',
    })
  })

  test('is an email detail that may be empty, which the record must then hold', () => {
    expect(recipientOf(DEALS, 'client email', 'loop.item')).toMatchObject({
      to: '{{loop.item.client_email}}',
      words: 'the client email, when there is one',
      needs: { name: 'client_email' },
    })
  })

  test('is the account of the person a detail names, which the record must hold', () => {
    expect(recipientOf(DEALS, 'Followed by', 'trigger.data.record')).toMatchObject({
      to: '{{trigger.data.record.followed_by.email}}',
      words: 'the person in Followed by, when there is one',
      needs: { name: 'followed_by' },
    })
  })

  test('is refused when it is no address and names nobody to write to', () => {
    expect(refusal(recipientOf(DEALS, 'a{Title}@studio.example', 'loop.item'))).toContain(
      'An email goes to one address'
    )
    expect(refusal(recipientOf(DEALS, 'Title', 'loop.item'))).toBe(
      'Title is not an email detail of Deals. It can go to: Client email, Followed by, "me" (the owner of the app), an address, as in {"to": "Client email"}. Nothing was changed.'
    )
    expect(refusal(recipientOf(DEALS, 'Team', 'loop.item'))).toContain('can name several people')
    expect(refusal(recipientOf(DEALS, 'Colour', 'loop.item'))).toContain('no detail "Colour"')
    expect(refusal(recipientOf(entityWith([TITLE]), 'Title', 'loop.item'))).toContain(
      'It can go to: "me" (the owner of the app), an address, as in {"to": "me"}.'
    )
  })
})

describe('onlyToAGivenAddress', () => {
  const WRITE: EditPlan = { kind: 'write', content: '', changed: [], summary: 'Added.' }
  const planFor = (to: string, personSaid?: readonly string[]) =>
    onlyToAGivenAddress({ personSaid, signIn: true }, to, WRITE)

  test('takes an address she wrote, whatever stands around it, and any at a door with no messages', () => {
    for (const said of [
      'Tell Helene@Atelier-Lune.example.',
      '« helene@atelier-lune.example », merci',
      'a@b.example,helene@atelier-lune.example',
    ])
      expect(planFor('helene@atelier-lune.example', ['Hello', said])).toBe(WRITE)
    expect(planFor('user@example.com')).toBe(WRITE)
    expect(planFor('Client email', ['Hello'])).toBe(WRITE)
  })

  test('asks whether an account has one she did not write, and refuses it when none does', () => {
    const plan = planFor('user@example.com', [
      'Write to superuser@example.com or user@example.com.test',
    ])
    if (plan.kind !== 'count') throw new Error(plan.kind)
    expect(plan.targets).toEqual([{ account: 'user@example.com' }])
    expect(plan.then([1])).toBe(WRITE)
    for (const accounts of [0, undefined])
      expect(refusal(plan.then([accounts]) as ReturnType<typeof recipientOf>)).toBe(
        'The person never gave the address user@example.com, and no account of the app has it. Nothing was changed. Ask the person which address the email goes to, or use "me" for the owner of the app.'
      )
  })
})
