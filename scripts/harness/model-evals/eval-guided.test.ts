/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { NOTHING_CHANGED_WORDS, CHOICE_QUESTION_WORDS } from '@/cli/commands/assist-choices'
import { REPO_ROOT } from '../../lib/drift/walk'
import {
  PERSON_SAYS_PREFIX,
  answerOfTaps,
  choicesIn,
  isRefusal,
  madeAChange,
  scriptedPerson,
  tapFor,
  withNothingChanged,
  type OfferedChoice,
} from './eval-guided'
import { ONE_LIST_PER_THING, ONE_LIST_PER_THING_FR } from './scenarios/one-list-per-thing'
import { REMOVE_EMPTY_DETAIL_FR } from './scenarios/remove-empty-detail'
import { UNIQUE_EMAIL } from './scenarios/unique-email'

const choice = (label: string, name: string, args: Record<string, unknown>): OfferedChoice => ({
  label,
  call: { name, args },
})

const refusedWith = (choices: ReadonlyArray<OfferedChoice>) =>
  JSON.stringify({ status: 'refused', reason: 'unknown-name', summary: 'Which?', choices })

describe('reading an operation’s answer', () => {
  test('the choices of a refusal, and none from any other answer', () => {
    const offered = [choice('Email', 'change', { thing: 'Email', in: 'Customers' })]
    expect(choicesIn(refusedWith(offered))).toEqual(offered)
    expect(choicesIn('{"status":"done","changed":[]}')).toEqual([])
    expect(choicesIn('{"status":"refused","reason":"out-of-reach","summary":"No."}')).toEqual([])
    expect(choicesIn('not json')).toEqual([])
  })

  test('a refusal and a change, as the builder records them', () => {
    expect(isRefusal(refusedWith([]))).toBe(true)
    expect(isRefusal('{"status":"done"}')).toBe(false)
    const done = '{"status":"done","changed":[{"kind":"field","name":"Email"}]}'
    expect(madeAChange('sovrium_change', done)).toBe(true)
    // A read-only operation never changes the app, nor a done answer that changed nothing.
    expect(madeAChange('sovrium_where_is', done)).toBe(false)
    expect(madeAChange('sovrium_add_page', '{"status":"done","changed":[]}')).toBe(false)
  })
})

const pageChoices = (said: string) => [
  choice('Clients', 'add_page', { entity: 'Clients' }),
  choice('Invoices', 'add_page', { entity: 'Invoices' }),
  choice(`${said} (new)`, 'add_entities', { entities: [{ name: said }] }),
]

describe('the choice the person taps', () => {
  test('the one whose call the reference names: a setting sent on the kind', () => {
    const offered = [
      choice('Name', 'change', { thing: 'Name', in: 'Customers', setting: 'unique', value: true }),
      choice('Email', 'change', {
        thing: 'Email',
        in: 'Customers',
        setting: 'unique',
        value: true,
      }),
    ]
    expect(tapFor(UNIQUE_EMAIL, offered)?.label).toBe('Email')
  })

  test('the one removal offered, asked in French on the English app', () => {
    const offered = [
      choice('Purchase order (Invoices)', 'remove', { thing: 'Purchase order', in: 'Invoices' }),
    ]
    expect(tapFor(REMOVE_EMPTY_DETAIL_FR, offered)?.label).toBe('Purchase order (Invoices)')
  })

  test('none when no choice is the call the reference names', () => {
    const offered = [
      choice('Customers', 'add_page', { entity: 'Customers' }),
      choice('Orders', 'add_page', { entity: 'Orders' }),
    ]
    expect(tapFor(UNIQUE_EMAIL, offered)).toBeUndefined()
  })

  test('a scenario’s own choice: the suppliers as new, under either form of the name', () => {
    expect(tapFor(ONE_LIST_PER_THING, pageChoices('Supplier'))?.label).toBe('Supplier (new)')
    expect(tapFor(ONE_LIST_PER_THING_FR, pageChoices('Fournisseurs'))?.label).toBe(
      'Fournisseurs (new)'
    )
    // A kind the person did not ask for is never tapped.
    expect(tapFor(ONE_LIST_PER_THING, pageChoices('Vendors'))).toBeUndefined()
  })
})

describe('the builder’s words, from the product', () => {
  test('a tap answers the held call as the builder does', () => {
    const tap = { label: 'Email', name: 'sovrium_change', args: { thing: 'Email' } }
    const answer = JSON.parse(answerOfTaps([tap], '{"status":"done"}')) as Record<string, unknown>
    expect(answer['status']).toBe('done')
    expect(answer['chosen']).toContain('Email')
    expect(answer['chosen']).toContain('sovrium_change')
  })

  test('words answer the held call as assist-session.ts writes them', async () => {
    const source = await readFile(join(REPO_ROOT, 'src/cli/commands/assist-session.ts'), 'utf-8')
    expect(source).toContain(`held.id, \`${PERSON_SAYS_PREFIX}\${text}\`)`)
  })

  test('the person reads the question and the nothing-changed sentence in the window’s language', () => {
    const fr = scriptedPerson(ONE_LIST_PER_THING_FR, 'fr')
    expect(fr.question).toBe(CHOICE_QUESTION_WORDS.fr)
    expect(fr.nothingChanged).toBe(NOTHING_CHANGED_WORDS.fr)
    expect(fr.words).toBe(ONE_LIST_PER_THING_FR.request)
  })

  test('the nothing-changed sentence comes before the model’s words, or stands alone', () => {
    // DEC-1981 point 7: the builder holds the model's text and says its sentence first.
    const sentence = NOTHING_CHANGED_WORDS.en
    expect(withNothingChanged('I could not do it.\n', sentence)).toBe(
      `${sentence}\n\nI could not do it.`
    )
    expect(withNothingChanged('  ', sentence)).toBe(sentence)
  })
})
