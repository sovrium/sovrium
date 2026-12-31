/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { NOTICE_RULE, noticeHash, noticeIn, noticeProblem, withNotice } from './upstream-notice'

const framed = (body: string): string =>
  `Ours.\n\n${NOTICE_RULE}\n${body}\n\n${NOTICE_RULE}\n\nMIT terms.\n`

describe('the framed notice', () => {
  test('is read back as it was written, an upstream ruled line included', () => {
    const upstream = `a\n\n${NOTICE_RULE}\nb`
    const written = withNotice(framed('old'), `${upstream}\n`)
    expect(written).toBe(framed(upstream))
    expect(noticeIn(written ?? '')).toBe(upstream)
  })

  test('a file with fewer than two rules carries none', () => {
    for (const text of ['', 'MIT', `Ours.\n${NOTICE_RULE}\nMIT\n`]) {
      expect(noticeIn(text)).toBeUndefined()
      expect(withNotice(text, 'x')).toBeUndefined()
    }
  })
})

test('noticeHash is the plain sha256, whatever the line endings and the last newline', () => {
  const plain = createHash('sha256').update('a\nb').digest('hex')
  expect(noticeHash('a\nb')).toBe(plain)
  expect(noticeHash('a\r\nb\r\n')).toBe(plain)
  expect(noticeHash('a\nc')).not.toBe(plain)
})

test('noticeProblem names each way a notice stops being the upstream one', () => {
  const commit = 'a'.repeat(40)
  const notice = { upstream: 'LICENSE', file: 'licenses/x.txt', commit, sha256: noticeHash('MIT') }
  expect(noticeProblem(notice, commit, framed('MIT'))).toBeUndefined()
  expect(noticeProblem(notice, commit, framed('MIT.'))).toContain('word for word')
  expect(noticeProblem(notice, 'b'.repeat(40), framed('MIT'))).toContain(
    'last read at aaaaaaaaaaaa'
  )
  expect(noticeProblem(notice, commit, 'MIT')).toContain('two ruled lines')
  expect(noticeProblem(notice, commit, undefined)).toContain('missing')
})
