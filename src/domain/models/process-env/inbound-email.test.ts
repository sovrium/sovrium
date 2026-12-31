/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_INBOUND_ATTACHMENT_BYTES,
  DEFAULT_INBOUND_MESSAGE_BYTES,
  parseInboundEmailBounds,
  resolveInboundEmailBounds,
  SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR,
  SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR,
} from './inbound-email'

const env = (message: string | undefined, attachment?: string) => ({
  [SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR]: message,
  [SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR]: attachment,
})

describe('inbound email bounds', () => {
  test('unset or blank is 10 MiB a message and 5 MiB an attachment', () => {
    expect(parseInboundEmailBounds(env(undefined))).toEqual({
      messageBytes: 10_485_760,
      attachmentBytes: 5_242_880,
    })
    expect(parseInboundEmailBounds(env('  ', ''))).toEqual({
      messageBytes: DEFAULT_INBOUND_MESSAGE_BYTES,
      attachmentBytes: DEFAULT_INBOUND_ATTACHMENT_BYTES,
    })
  })

  test('the range ends are accepted', () => {
    expect(parseInboundEmailBounds(env('1024', '26214400'))).toEqual({
      messageBytes: 1024,
      attachmentBytes: 26_214_400,
    })
  })

  test.each([['512'], ['1023'], ['26214401'], ['10MB'], ['1e6'], ['-2048'], ['65536.5']])(
    'a message bound of %s refuses the boot naming its variable',
    (value) => {
      expect(() => parseInboundEmailBounds(env(value))).toThrow(SOVRIUM_EMAIL_INBOUND_MAX_BYTES_VAR)
    }
  )

  test('an attachment bound out of range refuses the boot naming its variable', () => {
    expect(() => parseInboundEmailBounds(env(undefined, String(26 * 1024 * 1024)))).toThrow(
      SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES_VAR
    )
  })

  test('a message under way reads the defaults when a value is malformed', () => {
    expect(resolveInboundEmailBounds(env('512', 'ten'))).toEqual({
      messageBytes: DEFAULT_INBOUND_MESSAGE_BYTES,
      attachmentBytes: DEFAULT_INBOUND_ATTACHMENT_BYTES,
    })
    expect(resolveInboundEmailBounds(env('65536', '16384'))).toEqual({
      messageBytes: 65_536,
      attachmentBytes: 16_384,
    })
  })
})
