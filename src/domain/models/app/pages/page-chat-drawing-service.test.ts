/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chatDrawingsShownTo } from './page-chat-drawing-service'
import type { App } from '@/domain/models/app'

const appOf = (app: Readonly<Record<string, unknown>>): App =>
  ({ name: 'app', auth: { strategies: [{ type: 'emailAndPassword' }] }, ...app }) as never

const chat = (id: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  type: 'ai-chat',
  id,
  attachments: { bucket: 'files' },
  ...extra,
})

const page = (name: string, components: readonly unknown[], access?: unknown) => ({
  name,
  path: `/${name}`,
  components,
  ...(access === undefined ? {} : { access }),
})

const member = { userId: 'u1', role: 'member' }
const admin = { userId: 'u2', role: 'admin' }

/** What each drawing holds, in short. */
const drawn = (app: App, id: string, session: typeof member | undefined) =>
  chatDrawingsShownTo(app, id, session).map((drawing) => [
    drawing.page.name,
    drawing.agent,
    drawing.policy.bucket,
  ])

describe('chatDrawingsShownTo', () => {
  test('one id drawn twice: each drawing keeps its own page, agent and rules', () => {
    const app = appOf({
      pages: [
        page('desk', [chat('help', { agent: 'payroll', attachments: { bucket: 'pay' } })]),
        page('office', [chat('help', { agent: 'intake' })], ['admin']),
      ],
    })
    expect(drawn(app, 'help', member)).toEqual([['desk', 'payroll', 'pay']])
    expect(drawn(app, 'help', admin)).toEqual([
      ['desk', 'payroll', 'pay'],
      ['office', 'intake', 'files'],
    ])
  })

  test('a chat hidden from the reader, or inside something hidden from her, is not drawn', () => {
    const forAdmins = { visibility: { roles: ['admin'] } }
    const app = appOf({
      pages: [
        page('desk', [
          { ...chat('own'), ...forAdmins },
          { type: 'container', ...forAdmins, children: [{ type: 'div', children: [chat('in')] }] },
          { type: 'div', responsive: { md: { children: [chat('wide')] } } },
        ]),
      ],
    })
    expect(drawn(app, 'own', member)).toEqual([])
    expect(drawn(app, 'in', member)).toEqual([])
    expect(drawn(app, 'own', admin)).toHaveLength(1)
    expect(drawn(app, 'in', admin)).toHaveLength(1)
    expect(drawn(app, 'wide', member)).toHaveLength(1)
  })

  test('a template is drawn once per placement, with the values it is passed', () => {
    const app = appOf({
      components: [
        { name: 'help', ...chat('$id', { agent: '$agent' }) },
        { name: 'box', type: 'div', children: [{ component: 'help', vars: { id: 'a' } }] },
        { name: 'loop', type: 'div', children: [{ $ref: 'loop' }, chat('looped')] },
      ],
      pages: [
        page('desk', [
          { component: 'help', vars: { id: 'a', agent: 'intake' } },
          { $ref: 'help', vars: { id: 'b', agent: 'payroll' }, visibility: { roles: ['admin'] } },
          { $ref: 'box' },
          { $ref: 'loop' },
        ]),
      ],
    })
    // A value the placement leaves out names no agent the app declares.
    expect(drawn(app, 'a', member)).toEqual([
      ['desk', 'intake', 'files'],
      ['desk', '$agent', 'files'],
    ])
    expect(drawn(app, 'b', member)).toEqual([])
    expect(drawn(app, 'b', admin)).toEqual([['desk', 'payroll', 'files']])
    expect(drawn(app, 'looped', member)).toHaveLength(1)
  })

  test("a chat in a card's footer is drawn, and one passed to a template is held by what the template draws it in", () => {
    const app = appOf({
      components: [
        {
          name: 'shell',
          type: 'div',
          children: [
            { type: 'div', children: '$children' },
            { type: 'div', visibility: { roles: ['admin'] }, children: '$slots.aside' },
          ],
        },
      ],
      pages: [
        page('desk', [
          { type: 'card', footer: [{ type: 'container', children: [chat('foot')] }] },
          { $ref: 'shell', children: [chat('open')], slots: { aside: [chat('kept')] } },
        ]),
      ],
    })
    expect(drawn(app, 'foot', member)).toHaveLength(1)
    expect(drawn(app, 'open', member)).toHaveLength(1)
    expect(drawn(app, 'kept', member)).toEqual([])
    expect(drawn(app, 'kept', admin)).toHaveLength(1)
  })

  test('the agent is read beside the type, else in the older props', () => {
    const app = appOf({
      pages: [
        page('desk', [
          chat('new', { agent: 'intake', props: { agent: 'payroll' } }),
          chat('old', { props: { agent: 'payroll' } }),
          chat('none'),
        ]),
      ],
    })
    expect(drawn(app, 'new', member)[0]?.[1]).toBe('intake')
    expect(drawn(app, 'old', member)[0]?.[1]).toBe('payroll')
    expect(drawn(app, 'none', member)[0]?.[1]).toBeUndefined()
  })

  test('a chat that keeps its files in the browser, a template placed nowhere, an unknown id', () => {
    const app = appOf({
      components: [{ name: 'spare', ...chat('spare') }],
      pages: [page('desk', [{ type: 'ai-chat', id: 'local', allowAttachments: true }])],
    })
    expect(drawn(app, 'local', admin)).toEqual([])
    expect(drawn(app, 'spare', admin)).toEqual([])
    expect(drawn(app, 'ghost', admin)).toEqual([])
    expect(drawn(appOf({}), 'ghost', undefined)).toEqual([])
  })
})
