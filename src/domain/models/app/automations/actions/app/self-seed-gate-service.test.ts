/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appSeedModesOf,
  selfSeedBootNotice,
  withholdSelfSeedAutomations,
  withholdSelfSeedAutomationsForHost,
} from './self-seed-gate-service'
import type { App } from '@/domain/models/app'

const seedStep = (name: string, mode: string) => ({
  name,
  type: 'app',
  operator: 'seed',
  props: { mode },
})

const automation = (name: string, actions: readonly unknown[]) => ({
  name,
  trigger: { type: 'cron', expression: '0 4 * * *' },
  actions,
})

const appWith = (automations: readonly unknown[]): App =>
  ({ name: 'demo', automations }) as unknown as App

describe('appSeedModesOf', () => {
  test('finds a top-level app/seed step', () => {
    expect(appSeedModesOf({}, automation('a', [seedStep('reset', 'reset')]))).toEqual(['reset'])
  })

  test('finds steps nested in a path branch and in a loop', () => {
    const nested = automation('a', [
      {
        name: 'branch',
        type: 'path',
        operator: 'branch',
        props: { paths: [{ name: 'one', actions: [seedStep('inner', 'replace')] }] },
      },
      {
        name: 'each',
        type: 'loop',
        operator: 'each',
        props: { actions: [seedStep('deep', 'upsert')] },
      },
    ])
    expect(appSeedModesOf({}, nested)).toEqual(['replace', 'upsert'])
  })

  test('follows an action template and a called automation, naming what holds the step', () => {
    const app = {
      actions: [{ name: 'wipe-to-seed', action: seedStep('wipe', 'reset') }],
      automations: [
        automation('by-template', [{ name: 'reset', $ref: 'wipe-to-seed' }]),
        automation('by-call', [
          { name: 'call', type: 'automation', operator: 'call', props: { name: 'by-template' } },
        ]),
      ],
    }
    expect(appSeedModesOf(app, app.automations[0])).toEqual(['reset'])
    expect(appSeedModesOf(app, app.automations[1])).toEqual(['reset'])
    const { withheld } = withholdSelfSeedAutomations(app as unknown as App, 'off')
    expect(withheld).toEqual([
      {
        automation: 'by-template',
        refusedModes: ['reset'],
        through: { kind: 'template', name: 'wipe-to-seed' },
      },
      {
        automation: 'by-call',
        refusedModes: ['reset'],
        through: { kind: 'automation', name: 'by-template' },
      },
    ])
    const notice = selfSeedBootNotice(withheld[1]!, 'off')
    expect(notice).toContain("'by-call'")
    expect(notice).toContain('a called automation')
    expect(notice).not.toContain("'by-template'")
  })

  test('ignores every other step', () => {
    const other = automation('a', [{ name: 'x', type: 'code', operator: 'runTypescript' }])
    expect(appSeedModesOf({}, other)).toEqual([])
  })
})

describe('withholdSelfSeedAutomations', () => {
  const app = appWith([
    automation('nightly-reset', [seedStep('reset', 'reset')]),
    automation('top-up', [seedStep('fill', 'if-empty')]),
    automation('digest', [{ name: 'x', type: 'code', operator: 'runTypescript' }]),
  ])

  test('switch off: every automation holding the step is withheld', () => {
    const { app: kept, withheld } = withholdSelfSeedAutomations(app, 'off')
    expect(kept.automations?.map((a) => a.name)).toEqual(['digest'])
    expect(withheld.map((w) => w.automation)).toEqual(['nightly-reset', 'top-up'])
  })

  test('additive switch: only the destructive modes are withheld', () => {
    const { app: kept, withheld } = withholdSelfSeedAutomations(app, 'additive')
    expect(kept.automations?.map((a) => a.name)).toEqual(['top-up', 'digest'])
    expect(withheld).toEqual([{ automation: 'nightly-reset', refusedModes: ['reset'] }])
  })

  test('reset switch: nothing is withheld and the app is returned as it came', () => {
    const result = withholdSelfSeedAutomations(app, 'reset')
    expect(result.app).toBe(app)
    expect(result.withheld).toEqual([])
  })
})

describe('selfSeedBootNotice', () => {
  test('names the automation and the variable on one line', () => {
    const notice = selfSeedBootNotice(
      { automation: 'nightly-reset', refusedModes: ['reset'] },
      'off'
    )
    expect(notice).toContain('nightly-reset')
    expect(notice).toContain('SOVRIUM_SELF_SEED')
    expect(notice).not.toContain('\n')
  })
})

describe('withholdSelfSeedAutomationsForHost', () => {
  const app = appWith([automation('nightly-reset', [seedStep('reset', 'reset')])])

  test('reads the switch from the environment and owes one notice per withheld automation', () => {
    const { app: kept, notices } = withholdSelfSeedAutomationsForHost(app, {})
    expect(kept.automations).toEqual([])
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('nightly-reset')
  })

  test('a host set to reset keeps everything and owes no notice', () => {
    const { app: kept, notices } = withholdSelfSeedAutomationsForHost(app, {
      SOVRIUM_SELF_SEED: 'reset',
    })
    expect(kept).toBe(app)
    expect(notices).toEqual([])
  })
})
