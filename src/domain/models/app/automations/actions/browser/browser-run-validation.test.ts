/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { browserHoldRefusals, validateBrowserRuns } from './browser-run-validation'

const appWith = (steps: readonly unknown[], nested = false) => {
  const browse = {
    name: 'browse',
    type: 'browser',
    operator: 'run',
    props: { allowedHosts: ['portal.example.com'], steps },
  }
  return {
    automations: [
      {
        name: 'file-declaration',
        trigger: { type: 'webhook' },
        actions: nested
          ? [{ name: 'branch', type: 'path', props: { paths: [{ actions: [browse] }] } }]
          : [browse],
      },
    ],
  }
}

describe('validateBrowserRuns', () => {
  test('accepts valid steps', () => {
    const app = appWith([
      { do: 'goto', url: 'https://portal.example.com/' },
      { do: 'goto', url: '{{trigger.data.url}}' },
      { do: 'click', target: { role: 'button', name: 'Go' }, irreversible: true, confirm: {} },
    ])
    expect(validateBrowserRuns(app)).toEqual([])
  })

  test('names the automation and the step of an ambiguous locator', () => {
    const [message] = validateBrowserRuns(
      appWith([{ do: 'click', target: { role: 'button', name: 'Go', text: 'Go' } }])
    )
    expect(message).toContain("Automation 'file-declaration'")
    expect(message).toContain('browser step 1 (click)')
    expect(message).toContain('exactly one of')
  })

  test('checks the locators of extract fields too', () => {
    const app = appWith([
      { do: 'extract', target: { selector: 'tr' }, as: 'rows', fields: { a: { name: 'x' } } },
    ])
    expect(validateBrowserRuns(app)).toHaveLength(1)
  })

  test('refuses confirm on a click not marked irreversible', () => {
    const [message] = validateBrowserRuns(
      appWith([{ do: 'click', target: { text: 'Send' }, confirm: { message: 'Sure?' } }])
    )
    expect(message).toContain('irreversible')
  })

  test('refuses a written-out goto off allowedHosts, even nested in a path', () => {
    const [message] = validateBrowserRuns(
      appWith([{ do: 'goto', url: 'https://help.example.com/x' }], true)
    )
    expect(message).toMatch(/help\.example\.com[\s\S]*allowedHosts/)
  })

  test('reads nothing in a config without automations', () => {
    expect(validateBrowserRuns({})).toEqual([])
    expect(validateBrowserRuns(undefined)).toEqual([])
  })
})

const openPage = (url: string, variables: Record<string, string> = {}) => ({
  name: 'open-page',
  variables,
  action: {
    name: 'browse',
    type: 'browser',
    operator: 'run',
    props: { allowedHosts: ['portal.example.com'], steps: [{ do: 'goto', url }] },
  },
})

const usedBy = (vars: Record<string, string>, name = 'open-from-portal') => ({
  name,
  trigger: { type: 'webhook' },
  actions: [{ name: 'openIt', $ref: 'open-page', $vars: vars }],
})

const secretEnv = [{ key: 'PORTAL_EMAIL' }, { key: 'BASE', secret: false }]

describe('validateBrowserRuns: action templates', () => {
  test("refuses a template's own goto reading a secret, naming the template", () => {
    const refusals = validateBrowserRuns({
      env: secretEnv,
      actions: [openPage('https://portal.example.com/?a=$env.PORTAL_EMAIL')],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toStartWith(
      "Action template 'open-page', action 'browse', browser step 1 (goto) reads $env.PORTAL_EMAIL"
    )
  })

  test('refuses a secret or an unlisted host passed in $vars, naming the automation', () => {
    const secret = validateBrowserRuns({
      env: secretEnv,
      actions: [openPage('https://portal.example.com/?a=$who')],
      automations: [usedBy({ who: '$env.PORTAL_EMAIL' })],
    })
    expect(secret).toEqual([
      expect.stringContaining(
        "Action template 'open-page', action 'browse', browser step 1 (goto), through automation 'open-from-portal' reads $env.PORTAL_EMAIL"
      ),
    ])
    const host = validateBrowserRuns({
      actions: [openPage('$page', { page: 'https://portal.example.com/' })],
      automations: [usedBy({ page: 'https://help.example.com/x' })],
    })
    expect(host).toHaveLength(1)
    expect(host[0]).toMatch(/through automation 'open-from-portal': https:\/\/help\.example\.com/)
  })

  test('names a refusal the template already makes once, whoever uses it', () => {
    const refusals = validateBrowserRuns({
      actions: [openPage('https://help.example.com/x')],
      automations: [usedBy({}), usedBy({}, 'second-user')],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).not.toContain('through')
  })

  test('accepts a listed page and a variable declared secret: false', () => {
    expect(
      validateBrowserRuns({
        env: secretEnv,
        actions: [openPage('$page', { page: 'https://portal.example.com/' })],
        automations: [usedBy({ page: '$env.BASE/declarations' })],
      })
    ).toEqual([])
  })

  test('judges the step of a called automation once, as its own', () => {
    const called = appWith([{ do: 'goto', url: 'https://help.example.com/x' }])
    const caller = {
      name: 'caller',
      trigger: { type: 'webhook' },
      actions: [
        { name: 'c', type: 'automation', operator: 'call', props: { name: 'file-declaration' } },
      ],
    }
    const refusals = validateBrowserRuns({ automations: [...called.automations, caller] })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain("Automation 'file-declaration'")
  })
})

const confirmIn = (timeout: string) =>
  appWith([
    {
      do: 'click',
      target: { text: 'Send' },
      irreversible: true,
      confirm: { message: 'm', timeout },
    },
  ])

describe('browserHoldRefusals', () => {
  test('refuses a hold longer than BROWSER_HOLD_MAX_MS', () => {
    const [message] = browserHoldRefusals(confirmIn('15m'), 600_000)
    expect(message).toContain('BROWSER_HOLD_MAX_MS')
  })

  test('accepts a hold within the limit, and none at all', () => {
    expect(browserHoldRefusals(confirmIn('5m'), 600_000)).toEqual([])
    expect(
      browserHoldRefusals(appWith([{ do: 'goto', url: 'https://portal.example.com' }]), 1)
    ).toEqual([])
  })
})

const withEnv = (steps: readonly unknown[], env: readonly unknown[]) => ({
  ...appWith(steps),
  env,
})

describe('a goto address that reads $env', () => {
  const env = [
    { key: 'PORTAL_BASE_URL', secret: false },
    { key: 'PORTAL_EMAIL' },
    { key: 'PORTAL_TOKEN', secret: true },
  ]

  test('accepts a variable declared secret: false, and leaves its host to the step', () => {
    const app = withEnv([{ do: 'goto', url: '$env.PORTAL_BASE_URL/login' }], env)
    expect(validateBrowserRuns(app)).toEqual([])
  })

  test('refuses a declared variable without secret: false, naming the step, never the value', () => {
    const app = withEnv(
      [
        { do: 'goto', url: 'https://portal.example.com/?a=$env.PORTAL_EMAIL', label: 'Open' },
        { do: 'goto', url: '$env.PORTAL_TOKEN' },
      ],
      env
    )
    const refusals = validateBrowserRuns(app)
    expect(refusals).toHaveLength(2)
    expect(refusals[0]).toContain(
      "Automation 'file-declaration', action 'browse', browser step 1 (goto \"Open\") reads $env.PORTAL_EMAIL in `url`"
    )
    expect(refusals[0]).toContain('PORTAL_EMAIL is not declared `secret: false`')
    expect(refusals[1]).toContain('browser step 2 (goto) reads $env.PORTAL_TOKEN')
  })

  test('refuses $env read without naming a variable while a declared one is secret', () => {
    for (const url of [
      'https://portal.example.com/?a={{lookup $env "PORTAL_EMAIL"}}',
      'https://portal.example.com/?a={{$env.[PORTAL_TOKEN]}}',
      'https://portal.example.com/{{#each $env}}{{this}}{{/each}}',
    ]) {
      const refusals = validateBrowserRuns(withEnv([{ do: 'goto', url }], env))
      expect(refusals, url).toEqual([
        expect.stringContaining('browser step 1 (goto) reads $env in `url` without naming'),
      ])
    }
    const plainOnly = [{ key: 'PORTAL_BASE_URL', secret: false }]
    const lookup = '{{lookup $env "PORTAL_BASE_URL"}}/login'
    expect(validateBrowserRuns(withEnv([{ do: 'goto', url: lookup }], plainOnly))).toEqual([])
    expect(
      validateBrowserRuns(
        withEnv([{ do: 'goto', url: 'https://portal.example.com/$environment' }], env)
      )
    ).toEqual([])
  })

  test('leaves an undeclared variable to the check every $env reference meets', () => {
    expect(validateBrowserRuns(withEnv([{ do: 'goto', url: '$env.UNKNOWN/x' }], env))).toEqual([])
  })

  test('reads no $env outside a goto address', () => {
    const app = withEnv(
      [{ do: 'fill', target: { label: 'Email' }, value: '$env.PORTAL_EMAIL' }],
      env
    )
    expect(validateBrowserRuns(app)).toEqual([])
  })
})
