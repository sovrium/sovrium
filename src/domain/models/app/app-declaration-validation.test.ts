/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema, type App } from './app'
import { validateAppDeclarations } from './app-declaration-validation'

/** The message `AppSchema` refuses `raw` with — the inline filter's verdict, for parity. */
const decodeMessage = (raw: unknown): string => {
  try {
    Schema.decodeUnknownSync(AppSchema)(raw)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('validateAppDeclarations', () => {
  test('accepts the decoded App and refuses nothing on a clean config', () => {
    const asFilter: (app: App) => unknown = validateAppDeclarations
    expect(asFilter(Schema.decodeSync(AppSchema)({ name: 'app' }))).toBe(true)
  })

  test('refuses an undeclared $env reference, as the schema does', () => {
    const raw = {
      name: 'app',
      automations: [
        {
          name: 'ping',
          triggers: [{ name: 'nightly', type: 'cron', expression: '0 2 * * *' }],
          actions: [
            {
              name: 'call',
              type: 'http',
              operator: 'get',
              props: { url: '$env.MISSING_URL' },
            },
          ],
        },
      ],
    }
    const message = validateAppDeclarations(raw as never)
    expect(typeof message).toBe('string')
    expect(decodeMessage(raw)).toContain(message as string)
  })

  test('refuses a page script gated on an undeclared purpose, as the schema does', () => {
    const raw = {
      name: 'app',
      consent: {
        purposes: [
          {
            id: 'analytics',
            label: 'Measurement',
            description: 'Counts visits to improve the site.',
          },
        ],
        policyHref: '/privacy',
      },
      pages: [
        {
          name: 'home',
          path: '/',
          scripts: {
            externalScripts: [
              { src: 'https://chat.example.com/widget.js', consent: 'support-chat' },
            ],
          },
          components: [{ type: 'text', content: 'Welcome' }],
        },
      ],
    }
    const message = validateAppDeclarations(raw as never)
    expect(message).toContain('support-chat')
    expect(decodeMessage(raw)).toContain(message as string)
  })
})
