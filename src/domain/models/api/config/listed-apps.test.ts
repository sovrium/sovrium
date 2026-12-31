/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OperationRefusedSchema, SUMMARY_MAX_BYTES } from './edit-operation-result'
import {
  chooseApp,
  chooseWindowApp,
  SovriumAppsAnswerSchema,
  type AppChoice,
  type ListedApp,
} from './listed-apps'

const app = (id: string, name: string, folder = name, reachable = true): ListedApp => ({
  id,
  name,
  folder,
  reachable,
})

const ATELIER = app('atl1', 'Atelier Lune')
const BAKERY = app('bkr2', 'Boulangerie Martin', 'Boulangerie')
const GARAGE = app('grg3', 'Garage Dupont', 'Garage')

const refused = (choice: AppChoice) => {
  if (choice.kind !== 'refused') throw new Error(`expected a refusal, got ${choice.app.id}`)
  return choice
}

/** Every refusal must be a valid operation answer once its status is added. */
const asOperationAnswer = (choice: AppChoice) => {
  const { kind: _kind, ...rest } = refused(choice)
  return Schema.decodeSync(OperationRefusedSchema)({ status: 'refused', ...rest })
}

describe('chooseApp', () => {
  test('chooses the only app when none is named', () => {
    expect(chooseApp([BAKERY], undefined)).toEqual({ kind: 'chosen', app: BAKERY })
    expect(chooseApp([BAKERY], '  ')).toEqual({ kind: 'chosen', app: BAKERY })
    expect(chooseApp([BAKERY], null)).toEqual({ kind: 'chosen', app: BAKERY })
  })

  test('reads an app sent as nothing as none named when several are listed', () => {
    expect(refused(chooseApp([ATELIER, BAKERY], null)).reason).toBe('ambiguous-name')
  })

  test('refuses an unlisted app when one is listed, naming it and how to change it', () => {
    for (const asked of ['Atelier Lune', 'your-app-name']) {
      const choice = refused(chooseApp([BAKERY], asked))
      expect(choice.reason).toBe('unknown-name')
      expect(choice.summary).toContain('Boulangerie Martin')
      expect(choice.summary).toContain('call again without app')
      expect(choice.summary).not.toContain(asked)
      asOperationAnswer(choice)
    }
  })

  test('asks which app, naming every one, when several are listed and none is named', () => {
    const choice = refused(chooseApp([ATELIER, BAKERY, GARAGE], undefined))
    expect(choice.reason).toBe('ambiguous-name')
    for (const name of ['Atelier Lune', 'Boulangerie Martin', 'Garage Dupont'])
      expect(choice.summary).toContain(name)
    asOperationAnswer(choice)
  })

  test('chooses by id, and by business name in any letter case', () => {
    expect(chooseApp([ATELIER, BAKERY], 'atl1')).toEqual({ kind: 'chosen', app: ATELIER })
    expect(chooseApp([ATELIER, BAKERY], 'boulangerie MARTIN')).toEqual({
      kind: 'chosen',
      app: BAKERY,
    })
  })

  test('refuses a shared name with the ids, told apart by folder', () => {
    const copy = app('bkr7', 'Boulangerie Martin', 'Boulangerie 2027')
    const choice = refused(chooseApp([BAKERY, copy], 'Boulangerie Martin'))
    expect(choice.reason).toBe('ambiguous-name')
    expect(choice.suggestions).toEqual(['bkr2', 'bkr7'])
    expect(choice.summary).toContain('Boulangerie 2027')
    expect(chooseApp([BAKERY, copy], 'bkr7')).toEqual({ kind: 'chosen', app: copy })
  })

  test('refuses an unlisted app, a path or a relative path, without repeating it', () => {
    for (const asked of ['Garage Dupont', '/Users/marie/Garage', '../Garage', 'garage']) {
      const choice = refused(chooseApp([ATELIER, BAKERY], asked))
      expect(choice.reason).toBe('unknown-name')
      expect(choice.summary).not.toContain(asked)
      expect(choice.suggestions).toEqual(['Atelier Lune', 'Boulangerie Martin'])
    }
  })

  test('refuses an app whose folder was moved or deleted, by its last name', () => {
    const moved = app('grg3', 'Garage Dupont', 'Garage', false)
    const choice = refused(chooseApp([BAKERY, moved], 'Garage Dupont'))
    expect(choice.reason).toBe('missing-prerequisite')
    expect(choice.summary).toMatch(/moved or deleted/)
  })

  test('refuses every call when no app is listed', () => {
    expect(refused(chooseApp([], undefined)).reason).toBe('missing-prerequisite')
    expect(refused(chooseApp([], 'atl1')).reason).toBe('missing-prerequisite')
  })

  test('keeps a summary naming thirty apps within its budget, and five suggestions', () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      app(`id${String(index)}`, `A business with a fairly long name number ${String(index)}`)
    )
    const choice = refused(chooseApp(many, undefined))
    expect(new TextEncoder().encode(choice.summary).length).toBeLessThanOrEqual(SUMMARY_MAX_BYTES)
    expect(choice.summary).toMatch(/and \d+ more/)
    expect(choice.suggestions).toHaveLength(5)
    asOperationAnswer(choice)
  })
})

describe('chooseWindowApp', () => {
  test('chooses the listed app with that id, whatever else is listed', () => {
    expect(chooseWindowApp([ATELIER, BAKERY, GARAGE], 'bkr2')).toEqual({
      kind: 'chosen',
      app: BAKERY,
    })
  })

  test('never reads the id as a name', () => {
    expect(refused(chooseWindowApp([BAKERY], 'Boulangerie Martin')).reason).toBe(
      'missing-prerequisite'
    )
  })

  test('refuses an id the list does not hold, an app moved, and an empty list', () => {
    for (const choice of [
      chooseWindowApp([ATELIER, BAKERY], 'grg3'),
      chooseWindowApp([app('grg3', 'Garage Dupont', 'Garage', false)], 'grg3'),
      chooseWindowApp([], 'bkr2'),
    ]) {
      expect(refused(choice).reason).toBe('missing-prerequisite')
      asOperationAnswer(choice)
    }
  })
})

describe('SovriumAppsAnswerSchema', () => {
  test('decodes each app with its id, name, folder name and reachability', () => {
    const answer = Schema.decodeSync(SovriumAppsAnswerSchema)({
      apps: [ATELIER, app('grg3', 'Garage Dupont', 'Garage', false)],
    })
    expect(answer.apps.map((listed) => listed.reachable)).toEqual([true, false])
  })
})
