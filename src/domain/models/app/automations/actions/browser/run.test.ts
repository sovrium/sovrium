/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BROWSER_HOST_PATTERN, BrowserRunActionSchema } from './run'

const decode = Schema.decodeUnknownSync(BrowserRunActionSchema)

const action = (props: Record<string, unknown>) => ({
  name: 'submitDeclaration',
  type: 'browser',
  operator: 'run',
  props: {
    allowedHosts: ['portal.example.com'],
    steps: [{ do: 'goto', url: 'https://portal.example.com/' }],
    ...props,
  },
})

describe('BrowserRunActionSchema', () => {
  test('accepts a full run: session, idempotency, timeouts, artifacts and steps', () => {
    const decoded = decode(
      action({
        allowedHosts: ['portal.example.com', 'login.example.com:8443', '*.cdn.example.com'],
        session: 'portal-admin',
        idempotencyKey: 'declaration-{{trigger.data.period}}',
        timeouts: { stepMs: 20_000, runMs: 600_000 },
        artifacts: { bucket: 'browser-evidence', screenshots: 'steps' },
        steps: [
          { do: 'goto', url: 'https://portal.example.com/login' },
          { do: 'fill', target: { label: 'Email' }, value: '$env.PORTAL_EMAIL', optional: true },
          {
            do: 'fill',
            target: { label: 'Password' },
            value: '$env.PORTAL_PASSWORD',
            optional: true,
          },
          { do: 'click', target: { role: 'button', name: 'Sign in' }, optional: true },
          { do: 'dismiss', target: { role: 'button', name: 'Accept all' } },
          {
            do: 'click',
            target: { role: 'button', name: 'Submit' },
            irreversible: true,
            confirm: { message: 'Submit the declaration?' },
          },
          { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
        ],
      })
    )
    expect(decoded.props.steps).toHaveLength(7)
    expect(decoded.props.artifacts?.screenshots).toBe('steps')
  })

  test('requires at least one allowed host and one step', () => {
    expect(() => decode(action({ allowedHosts: [] }))).toThrow()
    expect(() => decode(action({ steps: [] }))).toThrow()
    const { allowedHosts: _omitted, ...withoutHosts } = action({}).props
    expect(() => decode({ ...action({}), props: withoutHosts })).toThrow()
  })

  test('refuses an allowed host written as a URL, a path or a template', () => {
    expect(() => decode(action({ allowedHosts: ['https://portal.example.com'] }))).toThrow()
    expect(() => decode(action({ allowedHosts: ['portal.example.com/login'] }))).toThrow()
    expect(() => decode(action({ allowedHosts: ['{{trigger.data.host}}'] }))).toThrow()
  })

  test('refuses a session name that is not a lowercase slug', () => {
    expect(() => decode(action({ session: 'Portal Admin' }))).toThrow()
    expect(() => decode(action({ session: '{{trigger.data.account}}' }))).toThrow()
  })

  test('refuses timeouts outside their bounds and an unknown screenshot mode', () => {
    expect(() => decode(action({ timeouts: { runMs: 900_001 } }))).toThrow()
    expect(() => decode(action({ timeouts: { stepMs: 99 } }))).toThrow()
    expect(() => decode(action({ artifacts: { screenshots: 'always' } }))).toThrow()
  })

  test('refuses more than 200 steps', () => {
    const steps = Array.from({ length: 201 }, () => ({ do: 'press', key: 'Tab' }))
    expect(() => decode(action({ steps }))).toThrow()
  })

  test('reads $env only in the value of a fill step, its one unrecorded field', () => {
    expect(() =>
      decode(
        action({
          steps: [
            { do: 'goto', url: 'https://portal.example.com/login' },
            { do: 'fill', target: { label: 'Password' }, value: '$env.PORTAL_PASSWORD' },
            { do: 'fill', target: { label: 'Code' }, value: '{{totp $env.PORTAL_TOTP_SECRET}}' },
          ],
        })
      )
    ).not.toThrow()
  })

  test('lets a goto address read $env through, for the start-up check of `secret: false`', () => {
    // The schema cannot see the `env` declarations: whether PORTAL_BASE_URL is
    // declared, and declared `secret: false`, is decided when the app starts.
    const decoded = decode(
      action({ steps: [{ do: 'goto', url: '$env.PORTAL_BASE_URL/declarations' }] })
    )
    expect(decoded.props.steps[0]).toEqual({ do: 'goto', url: '$env.PORTAL_BASE_URL/declarations' })
  })

  test.each([
    [
      'a one-time code in a goto address',
      { do: 'goto', url: 'https://portal.example.com/?code={{totp $env.PORTAL_TOTP_SECRET}}' },
      'url',
    ],
    [
      'a select option',
      { do: 'select', target: { label: 'Account' }, option: '$env.PORTAL_ACCOUNT' },
      'option',
    ],
    [
      'an assert text',
      { do: 'assert', target: { role: 'heading' }, text: '$env.PORTAL_NAME' },
      'text',
    ],
    [
      'a locator name',
      { do: 'click', target: { role: 'button', name: '$env.PORTAL_BUTTON' } },
      'target.name',
    ],
    [
      'a locator label',
      { do: 'fill', target: { label: '$env.PORTAL_FIELD' }, value: 'Acme' },
      'target.label',
    ],
    [
      'a one-time code outside a fill value',
      { do: 'waitFor', target: { text: '{{totp $env.PORTAL_TOTP_SECRET}}' } },
      'target.text',
    ],
  ])('refuses $env in %s, naming the step and the field', (_, step, field) => {
    expect(() =>
      decode(
        action({
          steps: [
            { do: 'goto', url: 'https://portal.example.com/' },
            { label: 'Leaky step', ...step },
          ],
        })
      )
    ).toThrow(
      new RegExp(
        `browser step 2 "Leaky step" \\(${String(step.do)}\\) reads \\$env in \`${field.replace('.', '\\.')}\``
      )
    )
  })

  test('the host pattern takes names, wildcards and ports only', () => {
    expect(BROWSER_HOST_PATTERN.test('127.0.0.1:4100')).toBe(true)
    expect(BROWSER_HOST_PATTERN.test('*.example.com')).toBe(true)
    expect(BROWSER_HOST_PATTERN.test('*')).toBe(false)
    expect(BROWSER_HOST_PATTERN.test('example.com.')).toBe(false)
    expect(BROWSER_HOST_PATTERN.test('-example.com')).toBe(false)
  })

  test('selfHeal is true, or names the declared agent whose model answers', () => {
    expect(decode(action({ selfHeal: true })).props.selfHeal).toBe(true)
    expect(decode(action({ selfHeal: { agent: 'portal-helper' } })).props.selfHeal).toEqual({
      agent: 'portal-helper',
    })
    expect(decode(action({ selfHeal: {} })).props.selfHeal).toEqual({})
  })

  test('refuses selfHeal: false and an agent name that is not a slug', () => {
    expect(() => decode(action({ selfHeal: false }))).toThrow()
    expect(() => decode(action({ selfHeal: { agent: 'Portal Helper' } }))).toThrow()
  })

  test('self-healing reads no $env: the agent is named, and a step only switches it on or off', () => {
    expect(() => decode(action({ selfHeal: { agent: '$env.HEAL_AGENT' } }))).toThrow()
    expect(() =>
      decode(
        action({
          steps: [
            { do: 'goto', url: 'https://portal.example.com/' },
            { do: 'click', target: { role: 'button', name: 'Open' }, heal: '$env.HEAL' },
          ],
        })
      )
    ).toThrow()
  })
})
