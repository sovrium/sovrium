/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decodeScenarioFile,
  decodeStep,
  faultKindOf,
  MAX_PAUSE_MS,
  ScenarioDecodeError,
  STEP_KINDS,
} from './scenario-schema'

const file = (scenarios: readonly unknown[]): unknown => ({
  matrix: { viewports: ['desktop'], schemes: ['light'] },
  scenarios,
})

const decodeError = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(ScenarioDecodeError)
    return (error as Error).message
  }
  throw new Error('expected a decode error')
}

describe('decodeStep', () => {
  test('decodes every kind of the closed vocabulary', () => {
    expect(decodeStep({ goto: { path: '/users', expectStatus: 404 } }, 's')).toEqual({
      kind: 'goto',
      path: '/users',
      expectStatus: 404,
    })
    expect(decodeStep({ click: { target: { css: '[data-x]' } } }, 's')).toEqual({
      kind: 'click',
      target: { css: '[data-x]' },
    })
    expect(decodeStep({ use: 'openPalette' }, 's')).toEqual({ kind: 'use', macro: 'openPalette' })
    expect(decodeStep({ offline: true }, 's')).toEqual({ kind: 'offline', on: true })
    expect(decodeStep({ clearIntercepts: true }, 's')).toEqual({ kind: 'clearIntercepts' })
    expect(
      decodeStep({ intercept: { match: { source: 'overview' }, status: 500, times: 3 } }, 's')
    ).toEqual({ kind: 'intercept', match: { source: 'overview' }, status: 500, times: 3 })
    expect(STEP_KINDS).toContain('expireSession')
    expect(STEP_KINDS).toHaveLength(25)
    expect(
      decodeStep(
        { waitForAny: { targets: [{ css: '[data-toast]' }, { css: '[data-form-success]' }] } },
        's'
      )
    ).toEqual({
      kind: 'waitForAny',
      targets: [{ css: '[data-toast]' }, { css: '[data-form-success]' }],
    })
    expect(() => decodeStep({ waitForAny: { targets: [] } }, 's')).toThrow()
    expect(decodeStep({ captureUrl: { as: 'rec', param: 'record' } }, 's')).toEqual({
      kind: 'captureUrl',
      as: 'rec',
      param: 'record',
    })
    expect(
      decodeStep({ mailLink: { to: 'admin@crm.local', matching: '/reset-password' } }, 's')
    ).toEqual({
      kind: 'mailLink',
      to: 'admin@crm.local',
      matching: '/reset-password',
    })
  })

  test('refuses an unknown key, naming the vocabulary', () => {
    const message = decodeError(() => decodeStep({ tap: { target: { css: 'a' } } }, 'here[2]'))
    expect(message).toContain('here[2]: unknown step `tap`')
    expect(message).toContain('goto')
  })

  test('refuses a step with two keys or an excess payload key', () => {
    expect(decodeError(() => decodeStep({ goto: { path: '/' }, shot: {} }, 'w'))).toContain(
      'exactly one key, found goto, shot'
    )
    expect(decodeError(() => decodeStep({ goto: { path: '/', wait: 1 } }, 'w'))).toContain(
      'w (goto): Expected no excess property at ["wait"]'
    )
  })

  test('a target is exactly one locator', () => {
    expect(
      decodeError(() => decodeStep({ click: { target: { css: 'a', text: 'b' } } }, 'w'))
    ).toContain('w (click).target')
  })

  test('an intercept must DO something, and abort answers nothing', () => {
    expect(decodeError(() => decodeStep({ intercept: { match: '**/api/x' } }, 'w'))).toContain(
      'needs one of status, abort or delay'
    )
    expect(
      decodeError(() => decodeStep({ intercept: { match: '**', abort: true, status: 500 } }, 'w'))
    ).toContain('abort answers nothing')
  })

  test('scrollTo needs a target', () => {
    expect(decodeError(() => decodeStep({ use: { macro: 'scrollTo' } }, 'w'))).toContain(
      'scrollTo needs a target'
    )
  })

  test('an upload sends a synthesised file or a committed fixture, exactly one', () => {
    const t = { css: 'input[type=file]' }
    expect(
      decodeStep({ upload: { target: t, file: { name: 'a.csv', synth: 'csv' } } }, 's')
    ).toEqual({ kind: 'upload', target: t, file: { name: 'a.csv', synth: 'csv' } })
    expect(
      decodeStep(
        {
          upload: {
            target: t,
            file: { name: 'devis.csv', fixture: 'parity/seed/imports/devis.csv' },
          },
        },
        's'
      )
    ).toEqual({
      kind: 'upload',
      target: t,
      file: { name: 'devis.csv', fixture: 'parity/seed/imports/devis.csv' },
    })
    expect(
      decodeError(() => decodeStep({ upload: { target: t, file: { name: 'a.csv' } } }, 's'))
    ).toContain('exactly one of "synth" and "fixture"')
    expect(
      decodeError(() =>
        decodeStep(
          { upload: { target: t, file: { name: 'a', synth: 'csv', fixture: 'x.csv' } } },
          's'
        )
      )
    ).toContain('s (upload).file: exactly one')
  })

  test('a fixture never leaves behaviour/', () => {
    const t = { css: 'input[type=file]' }
    for (const fixture of ['/etc/passwd', '../secrets.csv', 'parity/../../x.csv', 'parity\\x.csv'])
      expect(
        decodeError(() => decodeStep({ upload: { target: t, file: { name: 'x', fixture } } }, 's'))
      ).toContain('must be a relative path inside behaviour/')
  })
})

describe('decodeScenarioFile', () => {
  const ok = {
    id: 'pages',
    as: 'anonymous',
    forEach: 'appPages',
    steps: [{ shot: { state: 'default', mode: 'full' } }],
  }

  test('decodes a minimal file, defaulting setup to empty', () => {
    const decoded = decodeScenarioFile(file([ok]), 'x.json')
    expect(decoded.scenarios[0]?.setup).toEqual([])
    expect(decoded.scenarios[0]?.forEach).toBe('appPages')
  })

  test('errors name the file, the scenario, the step list, the index and the key', () => {
    const bad = { ...ok, steps: [{ goto: { path: '/' } }, { shot: { state: 'x', mode: 'wide' } }] }
    const message = decodeError(() => decodeScenarioFile(file([bad]), 'x.json'))
    expect(message).toStartWith('x.json: scenario "pages" steps[1] (shot): ')
    expect(message).toContain('["mode"]')
  })

  test('a shot after an intercept without fault fails to decode', () => {
    const bad = {
      ...ok,
      steps: [
        { intercept: { match: '**/api/admin/overview', status: 500 } },
        { goto: { path: '/' } },
        { shot: { state: 'error', mode: 'viewport' } },
      ],
    }
    expect(decodeError(() => decodeScenarioFile(file([bad]), 'x.json'))).toContain(
      'steps[2] (shot): an `intercept` step is in force'
    )
  })

  test('the same shot is fine once named, and clearIntercepts ends the fault', () => {
    const good = {
      ...ok,
      steps: [
        { intercept: { match: '**/api/admin/overview', status: 500 } },
        { shot: { state: 'error', mode: 'viewport', fault: 'error-500' } },
        { clearIntercepts: true },
        { shot: { state: 'recovered', mode: 'viewport' } },
      ],
    }
    expect(decodeScenarioFile(file([good]), 'x.json').scenarios[0]?.steps).toHaveLength(4)
  })

  test('offline true starts a fault, offline false ends it', () => {
    const bad = {
      ...ok,
      steps: [{ offline: true }, { shot: { state: 'off', mode: 'viewport' } }],
    }
    expect(decodeError(() => decodeScenarioFile(file([bad]), 'x.json'))).toContain('`offline`')
    const good = {
      ...ok,
      steps: [{ offline: true }, { offline: false }, { shot: { state: 'on', mode: 'viewport' } }],
    }
    expect(() => decodeScenarioFile(file([good]), 'x.json')).not.toThrow()
  })

  test('setup refuses a shot and steps refuse a request', () => {
    expect(
      decodeError(() =>
        decodeScenarioFile(
          file([{ ...ok, setup: [{ shot: { state: 'a', mode: 'full' } }] }]),
          'x.json'
        )
      )
    ).toContain('setup[0] (shot)')
    expect(
      decodeError(() =>
        decodeScenarioFile(
          file([
            {
              ...ok,
              steps: [
                { request: { method: 'POST', path: '/api/x' } },
                { shot: { state: 'a', mode: 'full' } },
              ],
            },
          ]),
          'x.json'
        )
      )
    ).toContain('steps[0] (request)')
  })

  test('refuses duplicate ids, duplicate states and a scenario with no shot', () => {
    expect(decodeError(() => decodeScenarioFile(file([ok, ok]), 'x.json'))).toContain(
      'declared twice'
    )
    const twice = {
      ...ok,
      steps: [{ shot: { state: 'a', mode: 'full' } }, { shot: { state: 'a', mode: 'full' } }],
    }
    expect(decodeError(() => decodeScenarioFile(file([twice]), 'x.json'))).toContain('shot twice')
    expect(
      decodeError(() =>
        decodeScenarioFile(file([{ ...ok, steps: [{ goto: { path: '/' } }] }]), 'x')
      )
    ).toContain('no shot')
  })

  test('faults belong to the consoleSources template only', () => {
    expect(
      decodeError(() => decodeScenarioFile(file([{ ...ok, faults: ['source-500'] }]), 'x.json'))
    ).toContain('consoleSources template only')
  })

  test('refuses an unknown top-level or scenario key', () => {
    expect(
      decodeError(() => decodeScenarioFile({ ...(file([ok]) as object), x: 1 }, 'f'))
    ).toContain('file: Expected no excess property')
    expect(decodeError(() => decodeScenarioFile(file([{ ...ok, role: 'x' }]), 'f'))).toContain(
      'scenario "pages"'
    )
  })
})

describe('DSL gaps', () => {
  const ok = {
    id: 'pages',
    as: 'admin',
    steps: [{ goto: { path: '/' } }, { shot: { state: 'a', mode: 'full' } }],
  }

  test('captureUrl names a value a later goto reads; reading it first fails', () => {
    expect(decodeStep({ captureUrl: { as: 'ticket' } }, 's')).toEqual({
      kind: 'captureUrl',
      as: 'ticket',
    })
    const good = {
      ...ok,
      steps: [
        { goto: { path: '/tickets' } },
        { click: { target: { css: 'tr >> nth=0' } } },
        { captureUrl: { as: 'ticket' } },
        { goto: { path: '$captured.ticket' } },
        { shot: { state: 'a', mode: 'full' } },
      ],
    }
    expect(() => decodeScenarioFile(file([good]), 'x')).not.toThrow()
    const bad = {
      ...ok,
      steps: [{ goto: { path: '$captured.ticket' } }, { shot: { state: 'a', mode: 'full' } }],
    }
    expect(decodeError(() => decodeScenarioFile(file([bad]), 'x'))).toContain(
      '`$captured.ticket` is used before any captureUrl names it'
    )
  })

  test('setLanguage is a setup step taking a language code', () => {
    expect(decodeStep({ setLanguage: 'fr' }, 's')).toEqual({ kind: 'setLanguage', language: 'fr' })
    expect(decodeError(() => decodeStep({ setLanguage: 'French' }, 's'))).toContain('language code')
    const inSteps = { ...ok, steps: [{ setLanguage: 'fr' }, ...ok.steps] }
    expect(decodeError(() => decodeScenarioFile(file([inSteps]), 'x'))).toContain(
      '(setLanguage): an API call is setup-only'
    )
    expect(() =>
      decodeScenarioFile(file([{ ...ok, setup: [{ setLanguage: 'fr' }] }]), 'x')
    ).not.toThrow()
  })

  test('signIn switches a setup to one seeded account, by email, and is setup-only', () => {
    expect(decodeStep({ signIn: { email: 'lea@atelier-nord.example' } }, 's')).toEqual({
      kind: 'signIn',
      email: 'lea@atelier-nord.example',
    })
    expect(decodeError(() => decodeStep({ signIn: { email: 'lea' } }, 's'))).toContain('signIn')
    const inSteps = { ...ok, steps: [{ signIn: { email: 'a@b.c' } }, ...ok.steps] }
    expect(decodeError(() => decodeScenarioFile(file([inSteps]), 'x'))).toContain(
      '(signIn): an API call is setup-only'
    )
    expect(() =>
      decodeScenarioFile(file([{ ...ok, setup: [{ signIn: { email: 'a@b.c' } }] }]), 'x')
    ).not.toThrow()
  })

  test('pause waits a bounded real time, names its reason, and is setup-only', () => {
    expect(decodeStep({ pause: { ms: 61_000, reason: 'form limit' } }, 's')).toEqual({
      kind: 'pause',
      ms: 61_000,
      reason: 'form limit',
    })
    expect(decodeError(() => decodeStep({ pause: { ms: 61_000 } }, 's'))).toContain('pause')
    expect(decodeError(() => decodeStep({ pause: { ms: 0, reason: 'r' } }, 's'))).toContain('pause')
    expect(
      decodeError(() => decodeStep({ pause: { ms: MAX_PAUSE_MS + 1, reason: 'r' } }, 's'))
    ).toContain('pause')
    const inSteps = { ...ok, steps: [{ pause: { ms: 1, reason: 'r' } }, ...ok.steps] }
    expect(decodeError(() => decodeScenarioFile(file([inSteps]), 'x'))).toContain(
      '(pause): a pause is setup-only'
    )
    expect(() =>
      decodeScenarioFile(file([{ ...ok, setup: [{ pause: { ms: 1, reason: 'r' } }] }]), 'x')
    ).not.toThrow()
  })

  test('aiMock scripts text or a tool-call turn, exactly one of the two, setup-only', () => {
    const toolCalls = [{ name: 'record.list', arguments: { table: 'quotes' } }]
    expect(decodeStep({ aiMock: { pattern: 'expire', toolCalls, once: true } }, 's')).toEqual({
      kind: 'aiMock',
      seed: { pattern: 'expire', toolCalls, once: true },
    })
    expect(decodeStep({ aiMock: { pattern: 'expire', response: 'Four.' } }, 's')).toEqual({
      kind: 'aiMock',
      seed: { pattern: 'expire', response: 'Four.' },
    })
    expect(decodeError(() => decodeStep({ aiMock: { pattern: 'expire' } }, 's'))).toContain(
      'exactly one of "response" and "toolCalls"'
    )
    expect(
      decodeError(() => decodeStep({ aiMock: { pattern: 'x', response: 'y', toolCalls } }, 's'))
    ).toContain('exactly one of')
    expect(
      decodeError(() => decodeStep({ aiMock: { pattern: 'x', toolCalls: [] } }, 's'))
    ).toContain('aiMock')
    const inSteps = { ...ok, steps: [{ aiMock: { pattern: 'x', response: 'y' } }, ...ok.steps] }
    expect(decodeError(() => decodeScenarioFile(file([inSteps]), 'x'))).toContain(
      '(aiMock): an API call is setup-only'
    )
  })

  test('requires and phase decode; an unknown requirement key is refused', () => {
    const decoded = decodeScenarioFile(
      file([
        {
          ...ok,
          phase: 'after-app',
          requires: {
            roles: ['viewer'],
            records: [{ table: 'tickets', key: 't1' }],
            hosts: ['kitchen-sink'],
          },
        },
      ]),
      'x'
    ).scenarios[0]
    expect(decoded?.phase).toBe('after-app')
    expect(decoded?.requires?.records).toEqual([{ table: 'tickets', key: 't1' }])
    expect(
      decodeError(() => decodeScenarioFile(file([{ ...ok, requires: { plan: 'pro' } }]), 'x'))
    ).toContain('scenario "pages"')
  })
})

const routesWalk = (forEach: unknown) => ({
  id: 'routes',
  as: 'admin',
  forEach,
  steps: [{ shot: { state: 'default', mode: 'full' } }],
})

describe('forEach consoleRoutes selector', () => {
  test('the object form names the parts; the bare string means all three', () => {
    const split = decodeScenarioFile(
      file([routesWalk({ consoleRoutes: { include: ['static'] } })]),
      'x'
    ).scenarios[0]
    expect(split?.forEach).toBe('consoleRoutes')
    expect(split?.routesInclude).toEqual(['static'])
    const bare = decodeScenarioFile(file([routesWalk('consoleRoutes')]), 'x').scenarios[0]
    expect(bare?.forEach).toBe('consoleRoutes')
    expect(bare?.routesInclude).toBeUndefined()
  })

  test('an empty or unknown part, or another source in object form, is refused', () => {
    expect(
      decodeError(() =>
        decodeScenarioFile(file([routesWalk({ consoleRoutes: { include: [] } })]), 'x')
      )
    ).toContain('scenario "routes"')
    expect(() =>
      decodeScenarioFile(file([routesWalk({ consoleRoutes: { include: ['pages'] } })]), 'x')
    ).toThrow()
    expect(() =>
      decodeScenarioFile(file([routesWalk({ appPages: { include: ['static'] } })]), 'x')
    ).toThrow()
  })
})

describe('faultKindOf', () => {
  test('reads the proof a fault needs off its name', () => {
    expect(faultKindOf('source-loading')).toBe('loading')
    expect(faultKindOf('error-network')).toBe('network')
    expect(faultKindOf('offline')).toBe('network')
    expect(faultKindOf('session-expired')).toBe('session')
    expect(faultKindOf('source-404')).toBe('empty')
    expect(faultKindOf('source-empty')).toBe('empty')
    expect(faultKindOf('action-500')).toBe('error')
  })
})
