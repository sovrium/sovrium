/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SCRIPT_OUTBOUND_REFUSED,
  isOutboundAction,
  scriptOutboundRefusal,
} from './script-outbound-service'

describe('isOutboundAction', () => {
  test.each([
    ['email', 'send'],
    ['http', 'post'],
    ['http', 'readPage'],
    ['webhook', 'send'],
    ['connection', 'call'],
    ['auth', 'inviteUser'],
    ['signature', 'send'],
    ['notification', 'sms'],
    ['notification', 'create'],
    ['ssh', 'command'],
    ['transfer', 'list'],
    ['transfer', 'upload'],
    ['browser', 'run'],
    ['browser', 'agent'],
    ['calendar', 'importIcs'],
    ['computer', 'open'],
  ])('%s.%s speaks to another machine', (type, operator) => {
    expect(isOutboundAction(type, operator)).toBe(true)
  })

  test.each([
    ['record', 'create'],
    ['record', 'list'],
    ['state', 'set'],
    ['automation', 'call'],
    ['auth', 'createUser'],
    ['signature', 'cancel'],
    ['calendar', 'exportIcs'],
    ['computer', 'write'],
    ['ai', 'generate'],
    ['approval', 'request'],
    ['file', 'upload'],
    ['document', 'generatePdf'],
    ['pdf', 'merge'],
  ])('%s.%s stays in the app', (type, operator) => {
    expect(isOutboundAction(type, operator)).toBe(false)
  })
})

describe('a file an action reads', () => {
  const ADDRESS = 'https://carrier.example/rounds'

  test.each([
    ['file', 'upload', { source: ADDRESS }],
    ['file', 'parseCsv', { source: ADDRESS }],
    ['file', 'parseCsv', { key: ADDRESS }],
    ['file', 'parseXlsx', { source: ADDRESS }],
    ['document', 'generatePdf', { template: { inline: '<img>' }, allowRemoteAssets: true }],
    ['document', 'generateImage', { allowRemoteAssets: true }],
    ['document', 'convert', { input: { url: ADDRESS } }],
    ['pdf', 'merge', { inputs: ['a.pdf', { file: { url: ADDRESS } }] }],
    ['pdf', 'stamp', { file: 'a.pdf', image: { url: ADDRESS } }],
    ['pdf', 'inspect', { file: { url: ADDRESS, file: 'a.pdf' } }],
    ['pdf', 'inspect', { file: { file: 'a.pdf', url: ADDRESS } }],
    ['pdf', 'fromImages', { images: ['a.png', { url: ADDRESS, file: { step: 'render' } }] }],
    ['pdf', 'merge', { inputs: { url: ADDRESS, file: null } }],
    ['pdf', 'merge', { inputs: [{ url: 'a.pdf', file: { url: ADDRESS } }] }],
    ['document', 'convert', { input: { url: ADDRESS, key: 'a.docx', bucket: 'plans' } }],
    ['document', 'convert', { input: { url: ADDRESS, file: { key: 'a.docx' } } }],
  ])('%s.%s of %j is read at an address', (type, operator, props) => {
    expect(isOutboundAction(type, operator, props)).toBe(true)
  })

  test.each([
    ['file', 'upload', { source: 'data:text/csv;base64,b3JkZXI=' }],
    ['file', 'upload', { source: 'uploads/plan.pdf' }],
    ['file', 'parseCsv', { content: 'order', source: ADDRESS }],
    ['file', 'generateCsv', { data: [{ page: ADDRESS }] }],
    ['document', 'generatePdf', { data: { url: ADDRESS, file: { url: ADDRESS } } }],
    ['document', 'generatePdf', { allowRemoteAssets: false }],
    ['document', 'convert', { input: { key: 'uploads/plan.docx', bucket: 'plans' } }],
    ['pdf', 'merge', { inputs: ['a.pdf', { file: 'b.pdf', pages: '1' }, { step: 'render' }] }],
    ['pdf', 'inspect', { file: { url: 'data:application/pdf;base64,JVBERg==' } }],
    ['pdf', 'inspect', { file: { url: 'data:application/pdf;base64,JVBERg==', file: 'a.pdf' } }],
    ['pdf', 'fromImages', { images: [{ key: 'a.png', file: { step: 'render' } }] }],
    ['record', 'create', { fields: { website: ADDRESS } }],
  ])('%s.%s of %j is a file the app holds, its bytes, or a value', (type, operator, props) => {
    expect(isOutboundAction(type, operator, props)).toBe(false)
  })
})

describe('scriptOutboundRefusal', () => {
  test('names the call and its code, never a value', () => {
    const sentence = scriptOutboundRefusal('email', 'send')
    expect(sentence.startsWith(`${SCRIPT_OUTBOUND_REFUSED}:`)).toBe(true)
    expect(sentence).toContain('context.actions.email.send')
  })
})
