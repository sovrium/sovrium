/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bareMessageId,
  cutReceivedText,
  headerValues,
  MAX_RECEIVED_TEXT_CHARACTERS,
  messageIdsFor,
  messageIdsOf,
  receivedTextOf,
  sanitizeReceivedHtml,
  withoutControlCharacters,
  withoutControlCharactersDeep,
} from './email-message-service'

describe('message ids', () => {
  test('lose their angle brackets', () => {
    expect(bareMessageId(' <a1@mail.example> ')).toBe('a1@mail.example')
    expect(messageIdsOf('<m1@x.example> <m2@x.example>')).toEqual(['m1@x.example', 'm2@x.example'])
    expect(messageIdsOf('m1@x.example m2@x.example')).toEqual(['m1@x.example', 'm2@x.example'])
    expect(messageIdsOf(undefined)).toEqual([])
  })

  test('a thread is the first reference, else the reply, else the message itself', () => {
    expect(
      messageIdsFor(
        { messageId: '<m3@x>', inReplyTo: '<m2@x>', references: '<m1@x> <m2@x>' },
        'minted'
      )
    ).toEqual({
      messageId: 'm3@x',
      inReplyTo: 'm2@x',
      references: ['m1@x', 'm2@x'],
      threadId: 'm1@x',
    })
    expect(
      messageIdsFor({ messageId: '<m2@x>', inReplyTo: '<m1@x>', references: undefined }, 'minted')
        .threadId
    ).toBe('m1@x')
    expect(
      messageIdsFor({ messageId: undefined, inReplyTo: undefined, references: undefined }, 'minted')
    ).toEqual({ messageId: 'minted', inReplyTo: undefined, references: [], threadId: 'minted' })
  })
})

describe('headerValues', () => {
  test('lists every header of a name, topmost first', () => {
    const email = {
      headers: [
        { key: 'received', value: 'top' },
        { key: 'subject', value: 's' },
        { key: 'received', value: 'below' },
      ],
    }
    expect(headerValues(email, 'received')).toEqual(['top', 'below'])
    expect(headerValues(email, 'list-id')).toEqual([])
  })
})

describe('text', () => {
  test('is cut at its ceiling and says so', () => {
    const long = 'a'.repeat(MAX_RECEIVED_TEXT_CHARACTERS + 5)
    expect(cutReceivedText(long)).toEqual({
      text: 'a'.repeat(MAX_RECEIVED_TEXT_CHARACTERS),
      truncated: true,
    })
    expect(cutReceivedText('short')).toEqual({ text: 'short', truncated: false })
  })

  test('comes from the plain part, else from the sanitised HTML', () => {
    expect(receivedTextOf({ text: 'Plain words' }, '<p>Other</p>').text).toBe('Plain words')
    expect(receivedTextOf({ text: undefined }, '<p>From the <b>HTML</b></p>').text).toBe(
      'From the HTML'
    )
    expect(receivedTextOf({ text: undefined }, undefined)).toEqual({ text: '', truncated: false })
  })
})

describe('sanitizeReceivedHtml', () => {
  const html = [
    '<html><head><style>body { background: url(https://t.example/bg.png) }</style>',
    '<link rel="stylesheet" href="https://t.example/mail.css"></head>',
    '<body onload="steal()"><p style="color:#fff">Hidden words.</p>',
    '<img src="https://t.example/pixel.png" alt="">',
    '<img src="cid:logo@atelier" srcset="https://t.example/logo-2x.png 2x">',
    '<script>fetch("https://attacker.example/")</script>',
    '<table background="https://t.example/table.png"><tr><td>',
    'Order <a href="https://shop.example/orders/1042" onclick="x()">#1042</a> arrived.',
    '<a href="javascript:alert(1)">bad</a>',
    '</td></tr></table><iframe src="https://t.example/frame"></iframe></body></html>',
  ].join('')

  test('keeps no script, handler, style, frame or remote reference', () => {
    const sanitized = sanitizeReceivedHtml(html)
    for (const banned of [
      '<script',
      'onload',
      'onclick',
      'style',
      '<link',
      '<iframe',
      '<img',
      'cid:',
      'srcset',
      'background',
      't.example',
      'javascript:',
    ]) {
      expect(sanitized).not.toContain(banned)
    }
  })

  test('keeps the links a person may follow, and the words', () => {
    const sanitized = sanitizeReceivedHtml(html)
    expect(sanitized).toContain('href="https://shop.example/orders/1042"')
    expect(sanitized).toContain('Hidden words.')
    expect(sanitizeReceivedHtml('<a href="mailto:desk@shop.example">write</a>')).toContain(
      'href="mailto:desk@shop.example"'
    )
  })
})

describe('control characters', () => {
  test('a NUL and the other C0 controls are removed, tab, line feed and carriage return kept', () => {
    expect(withoutControlCharacters('a\u0000b\u0007c\td\ne\rf\u001F')).toBe('abc\td\ne\rf')
  })

  test('every string of a value is cleaned, nested ones included', () => {
    expect(
      withoutControlCharactersDeep({ subject: 'Hi\u0000', to: [{ name: 'A\u0001' }], n: 2 })
    ).toEqual({
      subject: 'Hi',
      to: [{ name: 'A' }],
      n: 2,
    })
  })
})
