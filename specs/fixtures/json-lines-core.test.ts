/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assertLoopbackUrl,
  createFrameLog,
  encodeJsonLine,
  loopbackBaseUrl,
} from './json-lines-core'

describe('createFrameLog', () => {
  test('indexes frames by type and keeps non-frames apart', () => {
    const log = createFrameLog()
    log.line('{"v":1,"type":"ready","model":"m"}')
    log.line('not json')
    log.line('[1,2]')
    log.line('{"v":1,"type":"say","text":"Hi"}')
    log.line('{"v":1,"type":"say","text":"there"}')
    expect(log.count()).toBe(3)
    expect(log.frames('say').map((f) => f.frame.text)).toEqual(['Hi', 'there'])
    expect(log.frames('ready')[0]?.index).toBe(0)
    expect(log.nonFrames()).toEqual(['not json', '[1,2]'])
  })

  test('a wait resolves on a frame already written or still to come', async () => {
    const log = createFrameLog()
    log.line('{"type":"ready"}')
    expect((await log.waitFor('ready')).index).toBe(0)
    const later = log.waitFor((f) => f.type === 'done' && f.frame.turnId === 't2')
    log.line('{"type":"done","turnId":"t1"}')
    log.line('{"type":"done","turnId":"t2"}')
    expect((await later).index).toBe(2)
  })

  test('`after` ignores what came before the mark', async () => {
    const log = createFrameLog()
    log.line('{"type":"say","text":"old"}')
    const mark = log.count()
    const next = log.waitFor('say', { after: mark })
    log.line('{"type":"say","text":"new"}')
    expect((await next).frame.text).toBe('new')
  })

  test('a wait times out naming what came instead', async () => {
    const log = createFrameLog()
    log.line('{"type":"ready"}')
    await expect(log.waitFor('confirm', { timeoutMs: 20 })).rejects.toThrow(/types seen: ready/)
  })

  test('closing rejects every pending wait and later ones', async () => {
    const log = createFrameLog()
    const pending = log.waitFor('done')
    log.close('the child exited with 1')
    await expect(pending).rejects.toThrow(/exited with 1/)
    await expect(log.waitFor('done')).rejects.toThrow(/exited with 1/)
  })

  test('oversize lines are counted, not logged', () => {
    const log = createFrameLog()
    log.oversize(300_000)
    expect(log.oversized()).toEqual([300_000])
    expect(log.count()).toBe(0)
  })
})

describe('encodeJsonLine', () => {
  test('writes one line and refuses one over the limit', () => {
    expect(encodeJsonLine({ type: 'stop', turnId: 't' }, 100)).toBe(
      '{"type":"stop","turnId":"t"}\n'
    )
    expect(() => encodeJsonLine({ text: 'x'.repeat(200) }, 100)).toThrow(/100-byte/)
  })
})

describe('loopback URLs', () => {
  test('a base URL is the IPv4 literal by default', () => {
    expect(loopbackBaseUrl(11_434)).toBe('http://127.0.0.1:11434')
    expect(loopbackBaseUrl(11_434, '[::1]')).toBe('http://[::1]:11434')
    expect(() => loopbackBaseUrl(0)).toThrow()
  })

  test('only plain HTTP on loopback passes', () => {
    expect(assertLoopbackUrl('http://127.0.0.1:4000/v1')).toBe('http://127.0.0.1:4000/v1')
    expect(() => assertLoopbackUrl('https://127.0.0.1:4000')).toThrow()
    expect(() => assertLoopbackUrl('http://10.0.0.2:4000')).toThrow()
    expect(() => assertLoopbackUrl('http://cloud.sovrium.com')).toThrow()
  })
})
