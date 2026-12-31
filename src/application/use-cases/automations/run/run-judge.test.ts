/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { judgeFrom, mergedReadings, NOTHING_KEPT, readingsOf, type KeptReadings } from './run-judge'
import type { App } from '@/domain/models/app'

const SINCE = new Date('2026-12-01T00:00:00Z')
const AFTER = SINCE.getTime() + 1000
const BEFORE = SINCE.getTime() - 1000

const open = (password: string) => ({
  name: 'open',
  type: 'auth',
  operator: 'createUser',
  props: { email: '{{trigger.data.courriel}}', name: 'Newcomer', password },
})
const script = (name: string, code: string) => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code, inputData: { p: '{{trigger.data.first_secret}}' } },
})
const followed = [open('{{trigger.data.first_secret}}')]
const tidied = [script('tidy', 'return { pw: p }'), open('{{steps.tidy.pw}}')]
const scripted = [script('join', 'await context.actions.auth.createUser(inputData)')]
const announce = [script('say', 'return 1')]

const release = (
  automations: Readonly<Record<string, readonly unknown[]>>,
  rest: object = {}
): App =>
  ({
    name: 'atelier',
    ...rest,
    automations: Object.entries(automations).map(([name, actions]) => ({
      name,
      triggers: [{ type: 'manual' }],
      actions,
    })),
  }) as unknown as App

const keptFrom = (releases: readonly App[], rest: Partial<KeptReadings> = {}): KeptReadings => ({
  readings: mergedReadings(releases.map(readingsOf)),
  since: SINCE,
  unreadable: false,
  appNames: releases.map(({ name }) => name),
  ...rest,
})

describe('a past run', () => {
  test('is concerned as soon as one kept configuration says so, whatever the app does now', () => {
    const then = release({ join: scripted, leave: scripted })
    const judge = judgeFrom(
      release({ join: followed }),
      keptFrom([then, release({ join: followed })])
    )
    expect(judge.pastRunsOf('join', AFTER)).toMatchObject({
      concerned: true,
      unknown: false,
      answering: new Set(['join']),
    })
    // Removed since: judged the same way.
    expect(judge.pastRunsOf('leave', AFTER)).toMatchObject({ concerned: true, unknown: false })
  })

  test('is not when every one follows its password, or opens no account', () => {
    const then = release({ join: followed, tell: announce })
    const judge = judgeFrom(release({}), keptFrom([then]))
    expect(judge.pastRunsOf('join', AFTER).concerned).toBe(false)
    expect(judge.pastRunsOf('tell', AFTER).concerned).toBe(false)
    // The place one of them followed the password to is hidden for every run.
    expect(judge.sourcesOf('join').paths).toEqual(['trigger.data.first_secret'])
  })

  test('older than the oldest configuration kept, or of no known date, is concerned', () => {
    const judge = judgeFrom(release({ tell: announce }), keptFrom([release({ tell: announce })]))
    expect(judge.pastRunsOf('tell', BEFORE)).toMatchObject({ concerned: true, unknown: true })
    expect(judge.pastRunsOf('tell', undefined)).toMatchObject({ concerned: true, unknown: true })
    expect(judge.pastRunsOf('tell', AFTER).concerned).toBe(false)
  })

  test('of an automation no kept configuration declares is concerned', () => {
    const judge = judgeFrom(release({ tell: announce }), keptFrom([release({})]))
    expect(judge.pastRunsOf('tell', AFTER)).toMatchObject({ concerned: true, unknown: true })
    expect(judge.pastRunsOf('gone', AFTER)).toMatchObject({ concerned: true, unknown: true })
  })

  test('is concerned when a kept configuration could not be read', () => {
    const kept = keptFrom([release({ tell: announce })], { unreadable: true })
    const judge = judgeFrom(release({ tell: announce }), kept)
    expect(judge.pastRunsOf('tell', AFTER)).toMatchObject({ concerned: true, unknown: true })
    expect(judge.plain).toEqual([])
    const blind = judgeFrom(release({ tell: announce }), NOTHING_KEPT)
    expect(blind.pastRunsOf('tell', AFTER).concerned).toBe(true)
    expect(blind.plain).toEqual([])
  })

  test('is judged by the automation it called, as it was in that configuration', () => {
    const call = {
      name: 'hand',
      type: 'automation',
      operator: 'call',
      props: { name: 'called', inputData: { p: '{{trigger.data.first_secret}}' } },
    }
    const judge = judgeFrom(
      release({ caller: [call], called: announce }),
      keptFrom([release({ caller: [call], called: scripted })])
    )
    expect(judge.pastRunsOf('caller', AFTER)).toMatchObject({
      concerned: true,
      answering: new Set(['hand']),
    })
  })

  test('is judged by the shared action its script called, by its name or one it worked out', () => {
    const actions = [{ name: 'open-one', action: followed[0] }]
    const byName = [script('join', "await context.actions.ref('open-one', {})")]
    const workedOut = [script('join', 'await context.actions.ref(inputData.p, {})')]
    const then = release({ 'by-name': byName, 'worked-out': workedOut }, { actions })
    const judge = judgeFrom(release({}), keptFrom([then]))
    expect(judge.pastRunsOf('by-name', AFTER).concerned).toBe(true)
    expect(judge.pastRunsOf('worked-out', AFTER).concerned).toBe(true)
    // The action opened nothing then: the script that calls it by its name is not concerned.
    const quiet = release(
      { 'by-name': byName },
      { actions: [{ name: 'open-one', action: announce[0] }] }
    )
    const calm = judgeFrom(quiet, keptFrom([quiet]))
    expect(calm.pastRunsOf('by-name', AFTER).concerned).toBe(false)
  })
})

describe('the places of its starting data', () => {
  test('are those any configuration names, and only the password ones when none covers the run', () => {
    const judge = judgeFrom(release({ join: tidied }), keptFrom([release({ join: followed })]))
    expect(judge.pastRunsOf('join', AFTER).places).toEqual({
      addresses: new Set(['courriel']),
      passwords: new Set(['first_secret']),
    })
    expect(judge.pastRunsOf('join', BEFORE).places).toEqual({
      addresses: new Set(),
      passwords: new Set(['first_secret']),
    })
    expect(judge.placesOf('join').addresses).toEqual(new Set(['courriel']))
    expect(judge.placesOf('gone').addresses).toEqual(new Set())
  })
})

describe('an app renamed since', () => {
  test('is known by each name it was started under', () => {
    const then = release({ join: scripted }, { name: 'old-atelier' })
    const judge = judgeFrom(release({ join: followed }), keptFrom([then]))
    expect(judge.appNames).toEqual(['atelier', 'old-atelier'])
    expect(judge.pastRunsOf('join', AFTER).concerned).toBe(true)
  })
})

describe('whether a run may have been started by one that held a password', () => {
  test('it may not in an app no kept configuration of which opens an account', () => {
    const app = release({ tell: announce })
    const judge = judgeFrom(app, keptFrom([app]))
    expect([AFTER, BEFORE, undefined].map(judge.mayHaveOpened)).toEqual([false, true, true])
  })

  test('it may once any does, however long ago, or when nothing says that none did', () => {
    const app = release({ tell: announce })
    expect(judgeFrom(app, keptFrom([release({ join: followed })])).mayHaveOpened(AFTER)).toBe(true)
    expect(judgeFrom(release({ join: scripted }), keptFrom([app])).mayHaveOpened(AFTER)).toBe(true)
    expect(judgeFrom(app, keptFrom([app], { unreadable: true })).mayHaveOpened(AFTER)).toBe(true)
    expect(judgeFrom(app, NOTHING_KEPT).mayHaveOpened(AFTER)).toBe(true)
  })
})

test('the automations read as they are stored are those that carry no password at all', () => {
  const app = release({ tell: announce, join: followed, tidy: tidied })
  expect(judgeFrom(app, keptFrom([app])).plain).toEqual(['tell'])
})
