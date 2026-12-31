/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MESSAGE_DERIVED_DESTINATION,
  messageDerivedDestinationRefusal,
  messageDerivedSteps,
  stepsSendingToTriggerData,
} from './message-taint-service'

const step = (name: string, type: string, operator: string, props: Record<string, unknown>) => ({
  name,
  type,
  operator,
  props,
})

const send = (to: string, extra: Record<string, unknown> = {}) =>
  step('send', 'email', 'send', { to, subject: 'Hi', body: 'Text', ...extra })

const refusalOf = (destination: ReturnType<typeof step>, earlier: ReturnType<typeof step>[] = []) =>
  messageDerivedDestinationRefusal(
    destination,
    destination.props,
    messageDerivedSteps([...earlier, destination])
  )

describe('what derives from the message', () => {
  test('the trigger data, read directly in a recipient, is refused', () => {
    expect(refusalOf(send('{{trigger.data.from.address}}'))).toContain(MESSAGE_DERIVED_DESTINATION)
    expect(
      refusalOf(send('desk@atelier.example', { bcc: ['{{ trigger.data.cc.0.address }}'] }))
    ).toContain("Step 'send'")
  })

  test('the output of a step whose props read the message is derived, through any chain', () => {
    const copy = step('who', 'data', 'set', { value: '{{trigger.data.from.address}}' })
    const again = step('again', 'data', 'set', { value: '{{steps.who.value}}' })
    expect(refusalOf(send('{{steps.again.value}}'), [copy, again])).toBeDefined()
  })

  test('a template variable filled from the message sits in the expanded props and is derived', () => {
    expect(refusalOf(send('{{trigger.data.replyTo.0.address}}'))).toBeDefined()
  })

  test('a step nested in a loop is read too', () => {
    const loop = step('each', 'flow', 'loop', {
      actions: [step('pick', 'data', 'set', { value: '{{trigger.data.to.0.address}}' })],
    })
    expect(messageDerivedSteps([loop]).has('pick')).toBe(true)
  })

  test('the address of an invitation, the numbers of a text and a URL origin are destinations', () => {
    expect(
      refusalOf(step('invite', 'auth', 'inviteUser', { email: '{{trigger.data.from.address}}' }))
    ).toBeDefined()
    expect(
      refusalOf(step('sms', 'notification', 'sms', { to: '{{trigger.data.subject}}', body: 'x' }))
    ).toBeDefined()
    expect(refusalOf(step('call', 'http', 'post', { url: '{{trigger.data.text}}' }))).toBeDefined()
    expect(
      refusalOf(step('hook', 'webhook', 'send', { url: 'https://{{trigger.data.subject}}/in' }))
    ).toBeDefined()
  })
})

describe('what does not derive from the message', () => {
  test('a literal and an environment value are written destinations', () => {
    expect(refusalOf(send('desk@atelier.example'))).toBeUndefined()
    expect(refusalOf(send('$env.DESK_ADDRESS'))).toBeUndefined()
  })

  test('a record the app held is clean, even when the message chose which one to read', () => {
    const owner = step('owner', 'record', 'list', {
      table: 'quotes',
      filter: {
        conditions: [
          { field: 'requester', operator: 'equals', value: '{{trigger.data.from.address}}' },
        ],
      },
    })
    expect(refusalOf(send('{{steps.owner.records.0.requester_name}}'), [owner])).toBeUndefined()
    const read = step('read', 'record', 'read', { table: 'quotes', id: '{{trigger.data.subject}}' })
    expect(refusalOf(send('{{steps.read.record.email}}'), [read])).toBeUndefined()
  })

  test('a URL whose origin is written may carry the message in its path or query', () => {
    expect(
      refusalOf(
        step('call', 'http', 'post', {
          url: 'https://api.atelier.example/t/{{trigger.data.subject}}',
        })
      )
    ).toBeUndefined()
  })

  test('a step that is no destination is never refused, whatever it reads', () => {
    expect(
      refusalOf(
        step('file', 'record', 'create', { table: 't', data: { a: '{{trigger.data.text}}' } })
      )
    ).toBeUndefined()
    expect(
      refusalOf(send('desk@atelier.example', { subject: '{{trigger.data.subject}}' }))
    ).toBeUndefined()
  })
})

const each = (name: string, items: string, actions: ReturnType<typeof step>[]) =>
  step(name, 'loop', 'each', { items, actions })
const repeat = (name: string, actions: ReturnType<typeof step>[]) =>
  step(name, 'loop', 'repeat', { times: 2, actions })
const branch = (name: string, actions: ReturnType<typeof step>[]) =>
  step(name, 'path', 'branch', { mode: 'all-matching', paths: [{ name: 'always', actions }] })

/** The refusal the nested `destination` meets, inside the loops named. */
const nestedRefusal = (
  root: ReturnType<typeof step>[],
  destination: ReturnType<typeof step>,
  loops: readonly string[]
) =>
  messageDerivedDestinationRefusal(destination, destination.props, messageDerivedSteps(root), loops)

describe('a destination at any depth', () => {
  test('loop/each: the item of a loop over the message is derived, a written address is not', () => {
    const copied = send('{{loop.item.address}}')
    const desk = send('desk@atelier.example')
    const root = [each('everyone', '{{trigger.data.cc}}', [copied, desk])]
    expect(nestedRefusal(root, copied, ['everyone'])).toContain(MESSAGE_DERIVED_DESTINATION)
    expect(nestedRefusal(root, desk, ['everyone'])).toBeUndefined()
  })

  test('loop/each: the item of a loop over a written list is not derived', () => {
    const copied = send('{{loop.item.address}}')
    const root = [each('everyone', '{{steps.staff.records}}', [copied])]
    expect(nestedRefusal(root, copied, ['everyone'])).toBeUndefined()
  })

  test('loop/repeat: its body reads the message through a step, refused; its count is clean', () => {
    const who = step('who', 'data', 'set', { value: '{{trigger.data.from.address}}' })
    const mail = send('{{steps.who.value}}')
    const counted = send('{{loop.index}}@atelier.example')
    const root = [who, repeat('twice', [mail, counted])]
    expect(nestedRefusal(root, mail, ['twice'])).toBeDefined()
    expect(nestedRefusal(root, counted, ['twice'])).toBeUndefined()
  })

  test('path: a branch step reading a derived step is refused, a written one sent', () => {
    const who = step('who', 'data', 'set', { value: '{{trigger.data.from.address}}' })
    const mail = send('{{steps.who.value}}')
    const desk = send('desk@atelier.example')
    const root = [who, branch('route', [mail, desk])]
    expect(nestedRefusal(root, mail, [])).toBeDefined()
    expect(nestedRefusal(root, desk, [])).toBeUndefined()
  })

  test('an expanded template sits in its place: its filled props are judged as written', () => {
    const expanded = send('{{trigger.data.replyTo.0.address}}')
    expect(nestedRefusal([branch('route', [expanded])], expanded, [])).toBeDefined()
  })

  test('depth 2: a loop in a loop, the outer item read by name or through the inner items', () => {
    const byName = send('{{loops.outer.item.address}}')
    const byInner = send('{{loop.item}}')
    const inner = each('inner', '{{loop.item.addresses}}', [byName, byInner])
    const root = [each('outer', '{{trigger.data.to}}', [inner])]
    expect(nestedRefusal(root, byName, ['outer', 'inner'])).toBeDefined()
    expect(nestedRefusal(root, byInner, ['outer', 'inner'])).toBeDefined()
  })

  test('depth 2: a branch in a loop over a written list reads its own item, clean', () => {
    const mail = send('{{loop.item.email}}')
    const root = [each('staff', '{{steps.list.records}}', [branch('route', [mail])])]
    expect(nestedRefusal(root, mail, ['staff'])).toBeUndefined()
  })

  test('a step setting a value from a derived item is derived in its turn', () => {
    const pick = step('pick', 'data', 'set', { value: '{{loop.item.address}}' })
    const mail = send('{{steps.pick.value}}')
    const root = [each('everyone', '{{trigger.data.cc}}', [pick, mail])]
    expect(messageDerivedSteps(root).has('pick')).toBe(true)
    expect(nestedRefusal(root, mail, ['everyone'])).toBeDefined()
  })
})

describe('stepsSendingToTriggerData', () => {
  test('names each step whose destination reads the trigger data, at any depth', () => {
    const who = step('who', 'data', 'set', { value: '{{trigger.data.email}}' })
    const direct = step('direct', 'email', 'send', { to: '{{trigger.data.email}}' })
    const nested = step('loop', 'loop', 'each', {
      items: '{{trigger.data.list}}',
      actions: [step('each', 'http', 'post', { url: '{{loop.item.url}}' })],
    })
    const written = step('desk', 'email', 'send', { to: 'desk@atelier.example' })
    expect(stepsSendingToTriggerData([who, direct, nested, written])).toEqual(['direct', 'each'])
  })
})
