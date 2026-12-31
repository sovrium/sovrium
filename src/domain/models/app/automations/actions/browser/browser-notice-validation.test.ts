/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectBrowserActionNotices } from './browser-notice-validation'

const agent = (props: Record<string, unknown>) => ({
  automations: [
    {
      name: 'read-statement',
      actions: [{ name: 'browse', type: 'browser', operator: 'agent', props }],
    },
  ],
})

describe('collectBrowserActionNotices', () => {
  test('names a credential written alone in an agent on several hosts, its host and the remedy', () => {
    const notices = collectBrowserActionNotices(
      agent({
        startUrl: 'https://portal.example.com/login',
        allowedHosts: ['portal.example.com', 'id.example.com'],
        credentials: {
          portalPassword: '$env.PORTAL_PASSWORD',
          idPassword: { value: '$env.ID_PASSWORD', hosts: ['id.example.com'] },
        },
      })
    )
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/portalPassword[\s\S]*portal\.example\.com[\s\S]*hosts/)
  })

  test('says nothing of an agent on one host', () => {
    expect(
      collectBrowserActionNotices(
        agent({
          startUrl: 'https://portal.example.com/login',
          allowedHosts: ['portal.example.com'],
          credentials: { portalPassword: '$env.PORTAL_PASSWORD' },
        })
      )
    ).toEqual([])
  })

  test('says a templated start leaves a short-form credential on no host', () => {
    const [notice] = collectBrowserActionNotices(
      agent({
        startUrl: '{{trigger.data.url}}',
        allowedHosts: ['portal.example.com', 'id.example.com'],
        credentials: { portalPassword: '$env.PORTAL_PASSWORD' },
      })
    )
    expect(notice).toContain('on no host')
  })

  test('names heal: true on a fill typing a secret, and not on a plain fill', () => {
    const notices = collectBrowserActionNotices({
      automations: [
        {
          name: 'declare',
          actions: [
            {
              name: 'run',
              type: 'browser',
              operator: 'run',
              props: {
                steps: [
                  { do: 'fill', target: { label: 'Amount' }, value: '$env.AMOUNT', heal: true },
                  {
                    do: 'fill',
                    target: { label: 'Code' },
                    value: 'x',
                    sensitive: true,
                    heal: true,
                  },
                  { do: 'fill', target: { label: 'Note' }, value: 'plain', heal: true },
                ],
              },
            },
          ],
        },
      ],
    })
    expect(notices).toHaveLength(2)
    expect(notices[0]).toContain('browser step 1')
    expect(notices[1]).toContain('browser step 2')
  })
})
