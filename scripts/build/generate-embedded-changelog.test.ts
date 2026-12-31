/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ChangelogPayloadError,
  isChangelogPayloadCurrent,
  renderChangelogPayload,
  renderChangelogSource,
  verifyCommittedChangelogPayload,
} from './generate-embedded-changelog'

const release = (version: string): string =>
  `## [${version}](https://github.com/sovrium/sovrium/compare/v0.0.0...v${version}) (2026-01-01)\n\n` +
  '### Features\n\n- **cli**: a thing\n'

const changelog = (...versions: readonly string[]): string => versions.map(release).join('\n')

describe('renderChangelogPayload', () => {
  test('is deterministic: the same changelog gives the same bytes', () => {
    const text = changelog('1.1.0', '1.0.0')
    expect(renderChangelogPayload(text, 1)).toBe(renderChangelogPayload(text, 1))
    expect(renderChangelogPayload(text, 1).endsWith('}\n')).toBe(true)
  })

  test('fails closed on a line the grammar does not read, naming the line', () => {
    const text = `${changelog('1.0.0')}\nRelease 1.0.0 was great\n`
    expect(() => renderChangelogPayload(text, 1)).toThrow(ChangelogPayloadError)
    expect(() => renderChangelogPayload(text, 1)).toThrow('line 7')
  })

  test('fails closed under the release floor', () => {
    expect(() => renderChangelogPayload(changelog('1.0.0'), 2)).toThrow('under the floor')
  })
})

describe('verifyCommittedChangelogPayload', () => {
  const payload = renderChangelogPayload(changelog('1.1.0', '1.0.0'), 1)

  test('accepts a payload carrying the version being built', () => {
    expect(verifyCommittedChangelogPayload(payload, '1.1.0', 2)).toHaveLength(2)
  })

  test('refuses a payload without the version being built', () => {
    expect(() => verifyCommittedChangelogPayload(payload, '1.2.0', 2)).toThrow('no entry for 1.2.0')
  })

  test('refuses a truncated, foreign or short payload', () => {
    expect(() => verifyCommittedChangelogPayload(payload.slice(0, 40), '1.1.0', 1)).toThrow(
      'not JSON'
    )
    expect(() => verifyCommittedChangelogPayload('{"releases":[]}', '1.1.0', 0)).toThrow('shape')
    expect(() => verifyCommittedChangelogPayload(payload, '1.1.0', 3)).toThrow('under the floor')
  })
})

/** LF -> CRLF on every bare LF, as a `core.autocrlf=true` checkout writes it. */
const crlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')

describe('the --check comparison on a Windows (CRLF) checkout', () => {
  const lf = changelog('1.1.0', '1.0.0')
  const rendered = renderChangelogPayload(lf, 1)

  test('a CRLF changelog renders the bytes the LF one does', () => {
    expect(renderChangelogSource(crlf(lf), 1)).toBe(rendered)
    expect(renderChangelogSource(lf, 1)).toBe(rendered)
  })

  test('a CRLF committed payload against a CRLF changelog is current', () => {
    expect(isChangelogPayloadCurrent(crlf(rendered), renderChangelogSource(crlf(lf), 1))).toBe(true)
  })

  test('a real change still fails: a new release is not a line ending', () => {
    const moved = renderChangelogSource(crlf(changelog('1.2.0', '1.1.0', '1.0.0')), 1)
    expect(isChangelogPayloadCurrent(crlf(rendered), moved)).toBe(false)
  })
})
