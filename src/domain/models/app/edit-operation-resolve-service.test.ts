/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { glossaryMeaningOf, resolveCall } from './edit-operation-resolve-service'
import type { PlanInput } from './edit-operation-plan-service'

const TEXT = `name: atelier
tables:
  - id: 1
    name: deals
    label: Deal
    labelPlural: Deals
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text }
      - { id: 2, name: stage, label: Stage, type: single-select, options: [Open, Won, Lost] }
      - { id: 3, name: owner, label: Owner, type: user }
  - id: 2
    name: projects
    label: Project
    labelPlural: Projects
    fields:
      - { id: 1, name: status, label: Status, type: single-select, options: [Brief, In progress] }
      - { id: 2, name: phase, label: Phase, type: single-select, options: [Brief, Build] }
pages:
  - name: deals
    path: /deals
    components:
      - type: table
        dataSource:
          table: deals
`

const INPUT: PlanInput = {
  text: TEXT,
  parts: {
    ...readAppParts(Bun.YAML.parse(TEXT)),
    glossary: [
      { term: 'Affaires', table: 'deals' },
      { term: 'Porteur', table: 'deals', field: 'owner' },
    ],
  },
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
}

describe('resolveCall', () => {
  test('sets a default asked of new records on the one choice detail offering the value', () => {
    const read = resolveCall(INPUT, 'change', {
      thing: 'new projects',
      setting: 'default',
      value: 'In progress',
    })
    expect(read.args).toEqual({
      thing: 'Status',
      in: 'Projects',
      setting: 'default',
      value: 'In progress',
    })
    expect(read.assumed.join(' ')).toContain('Status')
  })

  test('sets a default asked of the kind of thing itself on its one choice detail offering it', () => {
    const kind = resolveCall(INPUT, 'change', {
      thing: 'Projects',
      setting: 'default',
      value: 'In progress',
    })
    expect(kind.args).toEqual({
      thing: 'Status',
      in: 'Projects',
      setting: 'default',
      value: 'In progress',
    })
  })

  test('leaves a default two choice details offer, or none offers, as sent', () => {
    const two = { thing: 'new projects', setting: 'default', value: 'Brief' }
    expect(resolveCall(INPUT, 'change', two)).toEqual({ args: two, assumed: [] })
    const none = { thing: 'Projects', setting: 'default', value: 'On hold' }
    expect(resolveCall(INPUT, 'change', none)).toEqual({ args: none, assumed: [] })
  })

  test('reads a kind of page sent as page, and no kind at all, as the kind of page', () => {
    const misplaced = resolveCall(INPUT, 'add_page', { entity: 'Deals', page: 'board' })
    expect(misplaced.args).toEqual({ entity: 'Deals', pattern: 'board' })
    const bare = resolveCall(INPUT, 'add_page', { entity: 'Deals' })
    expect(bare.args).toEqual({ entity: 'Deals', pattern: 'list' })
    expect(bare.assumed).toHaveLength(1)
  })

  test('keeps a page the app has as the page to place it on', () => {
    const read = resolveCall(INPUT, 'add_page', { entity: 'Deals', page: 'deals' })
    expect(read.args).toEqual({ entity: 'Deals', page: 'deals', pattern: 'list' })
  })

  test('reads one condition, or a detail and its value, as a list of that condition', () => {
    const alone = { detail: 'Stage', is: 'equal-to', value: 'Won' }
    expect(
      resolveCall(INPUT, 'add_page', { pattern: 'list', entity: 'Deals', if: alone }).args
    ).toEqual({ pattern: 'list', entity: 'Deals', if: [alone] })
    const keyed = resolveCall(INPUT, 'add_page', {
      pattern: 'list',
      entity: 'Deals',
      if: { Stage: 'Won' },
    })
    expect(keyed.args).toEqual({
      pattern: 'list',
      entity: 'Deals',
      if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
    })
  })

  test('leaves a sentence, or a group of two details, for the refusal to answer', () => {
    const sentence = { pattern: 'list', entity: 'Deals', if: 'won deals' }
    expect(resolveCall(INPUT, 'add_page', sentence).args).toEqual(sentence)
    const two = { pattern: 'list', entity: 'Deals', if: { Stage: 'Won', Owner: 'me' } }
    expect(resolveCall(INPUT, 'add_page', two).args).toEqual(two)
  })

  test('reads a value opening with a test as that test, and says the condition as written', () => {
    const read = resolveCall(INPUT, 'add_page', {
      pattern: 'list',
      entity: 'Deals',
      if: { Stage: 'not Lost' },
    })
    expect(read.args).toEqual({
      pattern: 'list',
      entity: 'Deals',
      if: [{ detail: 'Stage', is: 'not-equal-to', value: 'Lost' }],
    })
    expect(read.assumed).toEqual(['Read the condition as Stage is not Lost.'])
  })

  test('reads an if sent as text when each part names a detail, a test and a value', () => {
    const read = resolveCall(INPUT, 'add_page', {
      pattern: 'list',
      entity: 'Deals',
      if: "Stage != 'Lost' AND Owner is me",
    })
    expect(read.args).toEqual({
      pattern: 'list',
      entity: 'Deals',
      if: [
        { detail: 'Stage', is: 'not-equal-to', value: 'Lost' },
        { detail: 'Owner', is: 'equal-to', value: 'me' },
      ],
    })
    const either = { pattern: 'list', entity: 'Deals', if: 'Stage = Won or Stage = Open' }
    expect(resolveCall(INPUT, 'add_page', either).args).toEqual(either)
  })

  test('refuses a condition with two readings, whatever is read after it', () => {
    const dated = readAppParts({
      tables: [
        {
          name: 'calls',
          label: 'Call',
          labelPlural: 'Calls',
          fields: [{ id: 1, name: 'called_on', label: 'Called on', type: 'date' }],
        },
      ],
    })
    const read = resolveCall({ ...INPUT, parts: dated }, 'add_page', {
      pattern: 'list',
      entity: 'Calls',
      if: [{ detail: 'Called on', is: '>', value: '30 days ago' }],
    })
    expect(read.refused).toContain('can mean two things')
  })

  test('reads add_field of a detail the kind has as setting it, and a new unique one as two calls', () => {
    const existing = resolveCall(INPUT, 'add_field', {
      entity: 'Deals',
      name: 'Name',
      kind: 'text',
      unique: true,
    })
    expect(existing.operation).toBe('change')
    expect(existing.args).toEqual({ thing: 'Name', in: 'Deals', setting: 'unique', value: true })
    const added = resolveCall(INPUT, 'add_field', {
      entity: 'Deals',
      name: 'Reference',
      kind: 'text',
      unique: true,
    })
    expect(added.args).toEqual({ entity: 'Deals', name: 'Reference', kind: 'text' })
    expect(added.then).toEqual([
      {
        operation: 'change',
        args: { thing: 'Reference', in: 'Deals', setting: 'unique', value: true },
      },
    ])
  })

  test('reads a who outside its words, kept to their own records, as signed-in people', () => {
    const read = resolveCall(INPUT, 'set_access', {
      entity: 'Deals',
      can: 'see',
      who: 'salesperson',
      if: { who: 'me' },
    })
    expect(read.args).toEqual({
      entity: 'Deals',
      can: 'see',
      who: 'signed-in',
      if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
    })
    expect(read.assumed.join(' ')).toMatch(/signed-in/)
  })

  test('leaves a who outside its words alone, or naming a role, as sent', () => {
    const alone = { entity: 'Deals', can: 'see', who: 'salesperson' }
    expect(resolveCall(INPUT, 'set_access', alone).args).toEqual(alone)
    const role = {
      entity: 'Deals',
      can: 'see',
      who: 'members',
      if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
    }
    expect(resolveCall(INPUT, 'set_access', role).args).toEqual(role)
  })

  test('reads a glossary word as its kind of thing or detail, never in remove', () => {
    const access = resolveCall(INPUT, 'set_access', {
      entity: 'affaires',
      can: 'see',
      who: 'signed-in',
    })
    expect(access.args).toEqual({ entity: 'Deals', can: 'see', who: 'signed-in' })
    expect(access.assumed.join(' ')).toMatch(/glossary/)
    const detail = resolveCall(INPUT, 'change', {
      thing: 'porteur',
      setting: 'required',
      value: true,
    })
    expect(detail.args).toEqual({ thing: 'Owner', in: 'Deals', setting: 'required', value: true })
    const removal = { thing: 'affaires' }
    expect(resolveCall(INPUT, 'remove', removal)).toEqual({ args: removal, assumed: [] })
  })

  test('never reads a close spelling', () => {
    const close = { entity: 'Deal s', can: 'see', who: 'signed-in' }
    const read = resolveCall(INPUT, 'set_access', { ...close, entity: 'Dels' })
    expect(read.args).toEqual({ ...close, entity: 'Dels' })
  })

  test('names what a glossary word stands for, and nothing for a name the app has', () => {
    expect(glossaryMeaningOf(INPUT, 'affaires')).toBe('Deals')
    expect(glossaryMeaningOf(INPUT, 'porteur')).toBe('Owner')
    expect(glossaryMeaningOf(INPUT, 'Deals')).toBeUndefined()
  })
})

describe('resolveCall: calls with one reading in another operation or shape', () => {
  test('a detail added again with a default is a change of its default', () => {
    const read = resolveCall(INPUT, 'add_field', {
      entity: 'Deals',
      name: 'Stage',
      kind: 'choice',
      choices: ['Won', 'Open', 'Lost'],
      default: 'Open',
    })
    expect(read.operation).toBe('change')
    expect(read.args).toEqual({ thing: 'Stage', in: 'Deals', setting: 'default', value: 'Open' })
    expect(read.assumed.join(' ')).toContain('Stage')
  })

  test('a detail added again with other options is left as sent', () => {
    const sent = {
      entity: 'Deals',
      name: 'Stage',
      kind: 'choice',
      choices: ['New'],
      default: 'New',
    }
    const read = resolveCall(INPUT, 'add_field', sent)
    expect(read.operation).toBeUndefined()
    expect(read.args).toEqual(sent)
  })

  test('a kind of thing named alone in a removal is that kind; a detail stays a group', () => {
    expect(resolveCall(INPUT, 'remove', { thing: { entity: 'Deals' } }).args).toEqual({
      thing: 'Deals',
    })
    expect(resolveCall(INPUT, 'remove', { thing: { entity: 'Stage' } }).args).toEqual({
      thing: { entity: 'Stage' },
    })
  })
})
