/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fixedPrivateFileWarnings } from './app-fixed-file-reader-validation'
import type { App } from '@/domain/models/app'

const RULES = { key: 'house-rules.pdf', bucket: 'briefs' }
const BY_HER = { type: 'webhook', method: 'POST', auth: { type: 'session' } }

const inspecting = (file: unknown) => ({
  name: 'read',
  type: 'pdf',
  operator: 'inspect',
  props: { file },
})

const portal = (parts: object): App =>
  ({
    name: 'portal',
    auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
    buckets: [{ name: 'briefs' }, { name: 'handbooks', public: true }],
    ...parts,
  }) as unknown as App

const started = (triggers: readonly object[], actions: readonly object[], more: object = {}) =>
  portal({ automations: [{ name: 'check', triggers, actions, ...more }] })

const page = (access: unknown, file: object = RULES) =>
  portal({
    pages: [
      {
        name: 'rules',
        path: '/rules',
        access,
        components: [{ type: 'container', children: [{ type: 'file-preview', file }] }],
      },
    ],
  })

describe('fixedPrivateFileWarnings', () => {
  test('warns of a page showing one, at any depth, once and with the ways out', () => {
    const warnings = fixedPrivateFileWarnings(page('authenticated'))
    expect(warnings).toHaveLength(1)
    for (const word of ["'rules'", 'house-rules.pdf', "'briefs'", 'staff', 'public']) {
      expect(warnings[0]).toContain(word)
    }
    expect(fixedPrivateFileWarnings(page('all'))).toHaveLength(1)
    expect(fixedPrivateFileWarnings(page({ require: ['admin', 'member'] }))).toHaveLength(1)
  })

  test('says nothing of a page administrators alone open, nor of a public bucket', () => {
    expect(fixedPrivateFileWarnings(page(['admin']))).toEqual([])
    expect(fixedPrivateFileWarnings(page({ require: ['admin'] }))).toEqual([])
    expect(fixedPrivateFileWarnings(page('all', { ...RULES, bucket: 'handbooks' }))).toEqual([])
  })

  test('says nothing of a component administrators alone are shown, nor of what stands in it', () => {
    const preview = { type: 'file-preview', file: RULES }
    const inside = (visibility: object | undefined) => ({
      type: 'container',
      children: [{ type: 'container', visibility, children: [preview] }],
    })
    const said = (component: object) =>
      fixedPrivateFileWarnings(
        portal({
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            organizations: {},
            roles: [{ name: 'dispatcher', level: 100 }],
          },
          pages: [{ name: 'rules', path: '/rules', access: 'all', components: [component] }],
        })
      ).length
    expect(said({ ...preview, visibility: { roles: ['admin'] } })).toBe(0)
    expect(said({ ...preview, props: { visibility: { roles: ['admin'] } } })).toBe(0)
    expect(said(inside({ roles: ['admin'] }))).toBe(0)
    expect(said(inside({ roles: ['admin', 'dispatcher'] })), 'the top role of the app').toBe(0)
    for (const visibility of [
      undefined,
      { roles: [] },
      { roles: ['admin', 'member'] },
      { roles: ['admin', 'group:drivers'] },
      { when: 'authenticated' },
    ]) {
      expect(said(inside(visibility)), JSON.stringify(visibility)).toBe(1)
    }
    const shared = { name: 'footer', ...preview, visibility: { roles: ['admin'] } }
    expect(fixedPrivateFileWarnings(portal({ components: [shared] }))).toEqual([])
  })

  test('warns of a shared component', () => {
    const app = portal({ components: [{ name: 'footer', type: 'file-preview', file: RULES }] })
    expect(fixedPrivateFileWarnings(app)).toEqual([expect.stringContaining("'footer'")])
  })

  test('warns of a step a person starts, through a session webhook or by hand', () => {
    const steps = [inspecting(RULES)]
    expect(fixedPrivateFileWarnings(started([BY_HER], steps))).toHaveLength(1)
    expect(
      fixedPrivateFileWarnings(started([{ type: 'manual', requiredRole: 'member' }], steps))
    ).toHaveLength(1)
  })

  test('says nothing of a step staff, a clock or a machine start, nor of a job of every organisation', () => {
    const steps = [inspecting(RULES)]
    const machine = { ...BY_HER, auth: { type: 'session', requiredRole: 'node', runAs: 'system' } }
    for (const trigger of [
      { type: 'manual' },
      { type: 'manual', requiredRole: 'admin' },
      { type: 'cron', expression: '0 8 * * *' },
      { type: 'webhook', auth: { type: 'public' } },
      { ...BY_HER, auth: { type: 'session', requiredRole: 'admin' } },
      machine,
    ]) {
      expect(fixedPrivateFileWarnings(started([trigger], steps))).toEqual([])
    }
    expect(fixedPrivateFileWarnings(started([BY_HER], steps, { organizations: 'all' }))).toEqual([])
  })

  test('reads every prop naming a file, and none naming where one is written', () => {
    const steps = [
      { name: 'merge', type: 'pdf', operator: 'merge', props: { inputs: [{ file: RULES }] } },
      { name: 'print', type: 'computer', operator: 'print', props: RULES },
      { name: 'write', type: 'pdf', operator: 'merge', props: { inputs: [], output: RULES } },
      {
        name: 'hear',
        type: 'ai',
        operator: 'transcribe',
        props: { source: 'a.mp3', bucket: 'briefs' },
      },
    ]
    const warnings = fixedPrivateFileWarnings(started([BY_HER], steps))
    expect(warnings.map((text) => /step '(\w+)'/.exec(text)?.[1])).toEqual([
      'merge',
      'print',
      'hear',
    ])
  })

  test('says nothing of a key a template fills, nor of one with no bucket', () => {
    const steps = [inspecting({ ...RULES, key: '{{trigger.data.key}}' }), inspecting('a.pdf')]
    expect(fixedPrivateFileWarnings(started([BY_HER], steps))).toEqual([])
  })

  test('says nothing of an app serving no organisation', () => {
    const app = { ...page('all'), auth: { strategies: [{ type: 'emailAndPassword' }] } } as App
    expect(fixedPrivateFileWarnings(app)).toEqual([])
  })
})
