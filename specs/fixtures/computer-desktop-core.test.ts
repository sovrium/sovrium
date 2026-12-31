/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  CHANNEL_VERSION,
  COMPUTER_FAILURE_CODES,
  DEFAULT_HOST_ANSWERS,
  MAX_LINE_BYTES,
  checkHostAnswer,
  classifyEngineLine,
  createLineSplitter,
  desktopArgRefusal,
  encodeFrame,
  generateChannelKey,
  grantsFrame,
  helloFrame,
  holdStretches,
  isChannelKey,
  keyMatches,
  parseHostCalls,
  refusalMessage,
  replyFrame,
  resolveOpenFile,
  type HostCall,
  type RequestFrame,
} from './computer-desktop-core'

const KEY = 'a'.repeat(64)
const OTHER_KEY = 'b'.repeat(64)
const ID = '0b5f4a52-6f8e-4a3e-9d1c-2f6a7b8c9d0e'

const request = (overrides: Partial<RequestFrame> = {}): RequestFrame => ({
  v: 1,
  k: KEY,
  type: 'request',
  id: ID,
  op: 'notify',
  args: { title: 'Invoice 12 paid' },
  ...overrides,
})

const OFFERED = ['notify', 'open', 'clipboard'] as const

const asLine = (value: unknown) => JSON.stringify(value)

const refused = (args: Record<string, unknown>) =>
  desktopArgRefusal(request({ op: 'open', args }), OFFERED)?.code

const jsonl = (calls: readonly unknown[]) => calls.map((c) => JSON.stringify(c)).join('\n') + '\n'

const hostCall = (overrides: Partial<HostCall>): HostCall => ({
  v: 1,
  seq: 1,
  at: '2026-12-17T10:00:00.000Z',
  op: 'keepAwake.take',
  runId: 'run-1',
  automation: 'nightly-export',
  args: { reason: 'step' },
  enginePid: 4242,
  answer: { ok: true },
  ...overrides,
})

/** Feed `chunks` to a splitter and collect what it reported. */
const split = (chunks: readonly Buffer[], max?: number) => {
  const lines: string[] = []
  const oversize: number[] = []
  const splitter = createLineSplitter(
    { onLine: (line) => lines.push(line), onOversize: (bytes) => oversize.push(bytes) },
    max
  )
  for (const chunk of chunks) splitter.push(chunk)
  splitter.end()
  return { lines, oversize }
}

describe('channel keys', () => {
  test('a key is 32 random bytes as 64 lower-case hex characters', () => {
    const key = generateChannelKey(() => Buffer.alloc(32, 0xab))
    expect(key).toBe('ab'.repeat(32))
    expect(isChannelKey(generateChannelKey())).toBe(true)
  })

  test('two keys from the real source differ', () => {
    expect(generateChannelKey()).not.toBe(generateChannelKey())
  })

  test('a key shape is exact: upper case, short or non-hex values are not keys', () => {
    expect(isChannelKey('A'.repeat(64))).toBe(false)
    expect(isChannelKey('a'.repeat(63))).toBe(false)
    expect(isChannelKey('g'.repeat(64))).toBe(false)
    expect(isChannelKey(undefined)).toBe(false)
  })

  test('keys match only when equal, whatever the candidate is', () => {
    expect(keyMatches(KEY, KEY)).toBe(true)
    expect(keyMatches(KEY, OTHER_KEY)).toBe(false)
    expect(keyMatches(KEY, KEY.slice(1))).toBe(false)
    expect(keyMatches(KEY, 42)).toBe(false)
    expect(keyMatches(KEY, undefined)).toBe(false)
  })
})

describe('encoding desktop frames', () => {
  test('a frame is one JSON line ending with a newline', () => {
    const line = encodeFrame(helloFrame(KEY, { os: 'macos', ops: ['notify'] }))
    expect(line.endsWith('\n')).toBe(true)
    expect(line.slice(0, -1)).not.toContain('\n')
    expect(JSON.parse(line)).toEqual({ v: 1, k: KEY, type: 'hello', os: 'macos', ops: ['notify'] })
  })

  test('a frame over the line limit is refused rather than sent', () => {
    const folders = Array.from({ length: 2000 }, (_, index) => ({
      name: `folder-${index}`,
      path: `/Users/someone/${'x'.repeat(40)}/${index}`,
    }))
    expect(() => encodeFrame(grantsFrame(KEY, folders))).toThrow(/65536-byte line limit/)
  })

  test('a grant whose name breaks the folder-name grammar is refused', () => {
    expect(() => grantsFrame(KEY, [{ name: 'Invoices', path: '/x' }])).toThrow(/folder name/)
    expect(() => grantsFrame(KEY, [{ name: '1st', path: '/x' }])).toThrow(/folder name/)
    expect(grantsFrame(KEY, [{ name: 'invoices-2026', path: '/x' }]).folders).toHaveLength(1)
  })

  test('a reply carries the id, and a refusal its code at the start of its message', () => {
    expect(replyFrame(KEY, ID, { kind: 'ok' })).toEqual({
      v: 1,
      k: KEY,
      type: 'reply',
      id: ID,
      ok: true,
    })
    const refused = replyFrame(KEY, ID, {
      kind: 'refuse',
      code: 'computer_permission_denied',
      message: 'notifications are off for Sovrium',
    })
    expect(refused).toMatchObject({ ok: false, code: 'computer_permission_denied' })
    expect(refused && !refused.ok && refused.message).toBe(
      'computer_permission_denied: notifications are off for Sovrium'
    )
  })

  test('a silent answer produces no reply at all', () => {
    expect(replyFrame(KEY, ID, { kind: 'silent' })).toBeUndefined()
  })

  test('a refusal message already starting with its code is kept, an empty one is filled', () => {
    expect(refusalMessage('computer_rate_limited', 'computer_rate_limited: 10 a minute')).toBe(
      'computer_rate_limited: 10 a minute'
    )
    expect(refusalMessage('computer_rate_limited', undefined)).toBe(
      'computer_rate_limited: refused by the desktop app'
    )
  })
})

describe('classifying a line of the engine stdout', () => {
  test('a keyed request is a request', () => {
    expect(classifyEngineLine(asLine(request()), KEY)).toEqual({
      kind: 'request',
      frame: request(),
    })
  })

  test('a keyed folders frame is a folders frame', () => {
    const frame = { v: 1, k: KEY, type: 'folders', names: ['invoices', 'scans'] } as const
    expect(classifyEngineLine(asLine(frame), KEY)).toEqual({ kind: 'folders', frame })
  })

  test('a log line, plain or JSON-shaped without the frame fields, is text', () => {
    expect(classifyEngineLine('09:30:01 [server] listening on 127.0.0.1:5201', KEY).kind).toBe(
      'text'
    )
    expect(classifyEngineLine('{"level":"info","msg":"hello"}', KEY).kind).toBe('text')
    expect(classifyEngineLine('{ not json', KEY).kind).toBe('text')
    expect(classifyEngineLine('[1,2]', KEY).kind).toBe('text')
  })

  test('a frame written before hello is early, whatever key it carries', () => {
    expect(classifyEngineLine(asLine(request()), undefined).kind).toBe('early')
  })

  test('a frame with another key, or none, is unkeyed and never a request', () => {
    expect(classifyEngineLine(asLine(request({ k: OTHER_KEY })), KEY).kind).toBe('unkeyed')
    const { k: _k, ...withoutKey } = request()
    expect(classifyEngineLine(asLine(withoutKey), KEY).kind).toBe('unkeyed')
  })

  test('a keyed frame of another version is malformed, naming the version', () => {
    const result = classifyEngineLine(asLine({ ...request(), v: 2 }), KEY)
    expect(result).toMatchObject({ kind: 'malformed', reason: 'v is 2, not 1' })
  })

  test('a keyed request without a UUID id, an op or object args is malformed', () => {
    expect(classifyEngineLine(asLine(request({ id: '42' })), KEY)).toMatchObject({
      kind: 'malformed',
      reason: 'request.id is not a UUID',
    })
    expect(classifyEngineLine(asLine(request({ op: '' })), KEY)).toMatchObject({
      kind: 'malformed',
      reason: 'request.op is not a name',
    })
    expect(classifyEngineLine(asLine({ ...request(), args: ['title'] }), KEY)).toMatchObject({
      kind: 'malformed',
      reason: 'request.args is not an object',
    })
  })

  test('a keyed frame of a desktop-side type is malformed when the engine writes it', () => {
    expect(classifyEngineLine(asLine({ v: 1, k: KEY, type: 'hello' }), KEY)).toMatchObject({
      kind: 'malformed',
      reason: '"hello" is not an engine frame type',
    })
  })

  test('folders names must all be text', () => {
    expect(
      classifyEngineLine(asLine({ v: 1, k: KEY, type: 'folders', names: ['a', 2] }), KEY)
    ).toMatchObject({ kind: 'malformed' })
  })
})

describe('splitting the stdout byte stream into lines', () => {
  test('lines are reassembled however the chunks cut them', () => {
    const { lines } = split([Buffer.from('{"a":'), Buffer.from('1}\nsec'), Buffer.from('ond\n')])
    expect(lines).toEqual(['{"a":1}', 'second'])
  })

  test('several lines in one chunk come out in order', () => {
    expect(split([Buffer.from('one\ntwo\nthree\n')]).lines).toEqual(['one', 'two', 'three'])
  })

  test('a UTF-8 character cut across two chunks decodes whole', () => {
    const bytes = Buffer.from('Facture réglée\n')
    const cut = bytes.indexOf(0xc3) + 1
    const { lines } = split([bytes.subarray(0, cut), bytes.subarray(cut)])
    expect(lines).toEqual(['Facture réglée'])
  })

  test('a carriage return before the newline is dropped', () => {
    expect(split([Buffer.from('line\r\n')]).lines).toEqual(['line'])
  })

  test('a line exactly at the limit is kept, one byte over is dropped whole', () => {
    const atLimit = 'x'.repeat(MAX_LINE_BYTES)
    expect(split([Buffer.from(`${atLimit}\n`)]).lines).toEqual([atLimit])
    const over = split([Buffer.from(`${atLimit}y\nnext\n`)])
    expect(over.lines).toEqual(['next'])
    expect(over.oversize).toEqual([MAX_LINE_BYTES + 1])
  })

  test('an oversize line spread over many chunks is discarded without being held', () => {
    const chunks = [
      ...Array.from({ length: 10 }, () => Buffer.from('z'.repeat(10))),
      Buffer.from('z\nafter\n'),
    ]
    const { lines, oversize } = split(chunks, 50)
    expect(lines).toEqual(['after'])
    expect(oversize).toEqual([101])
  })

  test('an unterminated last line is reported as a line at the end', () => {
    expect(split([Buffer.from('done\npartial')]).lines).toEqual(['done', 'partial'])
  })

  test('an oversize unterminated tail is reported as oversize at the end', () => {
    expect(split([Buffer.from('x'.repeat(60))], 50).oversize).toEqual([60])
  })
})

describe('what the desktop re-checks before acting', () => {
  test('requests within the caps pass', () => {
    expect(desktopArgRefusal(request(), OFFERED)).toBeUndefined()
    expect(
      desktopArgRefusal(
        request({ op: 'open', args: { url: 'https://example.com/a?b=1' } }),
        OFFERED
      )
    ).toBeUndefined()
    expect(
      desktopArgRefusal(request({ op: 'open', args: { url: 'mailto:owner@example.com' } }), OFFERED)
    ).toBeUndefined()
    expect(
      desktopArgRefusal(
        request({ op: 'open', args: { folder: 'quotes', path: 'a/q-12.pdf' } }),
        OFFERED
      )
    ).toBeUndefined()
    expect(
      desktopArgRefusal(request({ op: 'clipboard', args: { text: 'FR76 3000' } }), OFFERED)
    ).toBeUndefined()
  })

  test('an operation hello did not offer is unsupported', () => {
    expect(desktopArgRefusal(request(), ['open'])).toMatchObject({
      code: 'computer_unsupported',
      violation: { rule: 'op-not-offered' },
    })
  })

  test('a notify title missing, empty or over 100 characters breaks the contract', () => {
    for (const title of [undefined, '', 'x'.repeat(101)]) {
      expect(desktopArgRefusal(request({ args: { title } }), OFFERED)?.code).toBe('text_too_large')
    }
    expect(
      desktopArgRefusal(request({ args: { title: 'é'.repeat(100) } }), OFFERED)
    ).toBeUndefined()
  })

  test('a notify body over 500 characters breaks the contract', () => {
    expect(
      desktopArgRefusal(request({ args: { title: 't', body: 'x'.repeat(501) } }), OFFERED)?.code
    ).toBe('text_too_large')
  })

  test('a clipboard text over 100,000 characters breaks the contract', () => {
    expect(
      desktopArgRefusal(request({ op: 'clipboard', args: { text: 'x'.repeat(100_001) } }), OFFERED)
        ?.code
    ).toBe('text_too_large')
  })

  test('open refuses another scheme, a url with a file, and a path that is not plain', () => {
    expect(refused({ url: 'file:///etc/passwd' })).toBe('path_refused')
    expect(refused({ url: 'javascript:alert(1)' })).toBe('path_refused')
    expect(refused({ url: 'not a url' })).toBe('path_refused')
    expect(refused({ url: 'https://a.example', folder: 'q', path: 'x' })).toBe('path_refused')
    for (const path of ['/etc/passwd', '\\x', 'C:x', '../x', 'a/../b', 'a//b', '', 'a\u0000b']) {
      expect(refused({ folder: 'quotes', path })).toBe('path_refused')
    }
    expect(refused({ folder: 'Quotes', path: 'x.pdf' })).toBe('path_refused')
  })
})

describe('the file an open names, resolved as the desktop resolves it', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-open-file-')))

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const file = (rel: string, mode = 0o644): string => {
    const path = join(root, rel)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, 'x')
    chmodSync(path, mode)
    return path
  }
  const folder = join(root, 'Invoices')
  const pdf = file('Invoices/2026/acme.PDF')
  file('Invoices/run.pdf', 0o755)
  file('Invoices/notes.html')
  file('secret/keys.pdf')
  mkdirSync(join(folder, 'sub.pdf'))
  symlinkSync(join(root, 'secret/keys.pdf'), join(folder, 'leaf.pdf'))
  symlinkSync(join(root, 'secret'), join(folder, 'escape'))
  const grants = [
    { name: 'invoices', path: folder },
    { name: 'gone', path: join(root, 'missing') },
  ]
  const code = (name: string, path: string) => {
    const got = resolveOpenFile(grants, name, path)
    return got.ok ? got.file : got.code
  }

  test('a document inside a granted folder resolves to its real path', () => {
    expect(code('invoices', '2026/acme.PDF')).toBe(pdf)
  })

  test('each refusal has the shell code', () => {
    expect(code('scans', 'a.pdf')).toBe('folder_not_bound')
    expect(code('gone', 'a.pdf')).toBe('folder_unavailable')
    expect(code('invoices', 'nope.pdf')).toBe('file_not_found')
    expect(code('invoices', 'notes.html')).toBe('file_type_refused')
    expect(code('invoices', 'sub.pdf')).toBe('file_type_refused')
    expect(code('invoices', 'leaf.pdf')).toBe('file_type_refused')
    expect(code('invoices', 'escape/keys.pdf')).toBe('path_refused')
    if (process.platform !== 'win32') expect(code('invoices', 'run.pdf')).toBe('file_type_refused')
  })
})

describe('the recorder seam files', () => {
  test('every complete line is a call, in order', () => {
    const calls = [hostCall({ seq: 1 }), hostCall({ seq: 2, op: 'status', args: {} })]
    expect(parseHostCalls(jsonl(calls))).toEqual({ calls, invalid: [] })
  })

  test('a last line still being written is left for the next read', () => {
    const text = `${jsonl([hostCall({})])}{"v":1,"seq":2,"op":"sta`
    expect(parseHostCalls(text).calls).toHaveLength(1)
    expect(parseHostCalls(text).invalid).toEqual([])
  })

  test('a line that is not a call is reported, never skipped', () => {
    const text = jsonl([hostCall({}), { v: 1, seq: 2, op: 'reboot' }])
    expect(parseHostCalls(text).invalid).toHaveLength(1)
  })

  test('an empty file is no call', () => {
    expect(parseHostCalls('')).toEqual({ calls: [], invalid: [] })
  })

  test('holds pair each take with the next release of the same run', () => {
    const calls = [
      hostCall({ seq: 1, runId: 'a', args: { reason: 'step' } }),
      hostCall({ seq: 2, runId: 'b', args: { reason: 'step' } }),
      hostCall({ seq: 3, runId: 'a', op: 'keepAwake.release', args: { reason: 'waiting' } }),
      hostCall({ seq: 4, runId: 'a', args: { reason: 'resumed' } }),
      hostCall({ seq: 5, runId: 'a', op: 'keepAwake.release', args: { reason: 'run-ended' } }),
    ]
    expect(holdStretches(calls)).toEqual([
      { runId: 'a', takenBy: 'step', releasedBy: 'waiting', takenSeq: 1, releasedSeq: 3 },
      { runId: 'b', takenBy: 'step', releasedBy: undefined, takenSeq: 2, releasedSeq: undefined },
      { runId: 'a', takenBy: 'resumed', releasedBy: 'run-ended', takenSeq: 4, releasedSeq: 5 },
    ])
  })

  test('a refused take opens no hold', () => {
    const calls = [
      hostCall({
        seq: 1,
        answer: { ok: false, code: 'computer_unsupported', message: 'computer_unsupported: linux' },
      }),
    ]
    expect(holdStretches(calls)).toEqual([])
  })

  test('an answer a spec gives the recorder must use a family code at the start of its message', () => {
    expect(() =>
      checkHostAnswer('print', { ok: false, code: 'computer_unsupported', message: 'no printer' })
    ).toThrow(/starts with its code/)
    expect(() =>
      checkHostAnswer('print', {
        ok: false,
        code: 'printer_jammed' as never,
        message: 'printer_jammed',
      })
    ).toThrow(/not a code of the family/)
    expect(() =>
      checkHostAnswer('print', {
        ok: false,
        code: 'computer_unsupported',
        message: 'computer_unsupported: no default printer',
      })
    ).not.toThrow()
  })

  test('the defaults answer every recorded operation with success', () => {
    expect(Object.values(DEFAULT_HOST_ANSWERS).every((answer) => answer.ok)).toBe(true)
  })
})

describe('the frozen constants', () => {
  test('the protocol is version 1 with a 64 KiB line', () => {
    expect(CHANNEL_VERSION).toBe(1)
    expect(MAX_LINE_BYTES).toBe(65_536)
  })

  test('the family has twelve failure codes, each one once', () => {
    expect(COMPUTER_FAILURE_CODES).toHaveLength(12)
    expect(new Set(COMPUTER_FAILURE_CODES).size).toBe(12)
  })
})
