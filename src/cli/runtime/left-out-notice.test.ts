/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { leftOutNotices, notCarriedNotices, type LeftOutEntry } from './left-out-notice'

const REASON = "an environment file sets this server's own settings, so write your own."

const environmentFiles = (paths: readonly string[]): readonly LeftOutEntry[] =>
  paths.map((path) => ({ kind: 'environment-file', path }))

const environmentNotice = (paths: readonly string[]): string =>
  leftOutNotices(environmentFiles(paths)).join('\n')

describe('leftOutNotices', () => {
  test('says nothing when nothing was left out', () => {
    expect(leftOutNotices([])).toEqual([])
    expect(notCarriedNotices([])).toEqual([])
  })

  test('names each file once, in the same order every time', () => {
    expect(environmentNotice(['.env'])).toBe(`Left out .env: ${REASON}`)
    expect(environmentNotice(['apps/shop/.env.production', '.env', '.env'])).toBe(
      `Left out .env and apps/shop/.env.production: ${REASON}`
    )
  })

  test('gives each kind its own line and its own reason', () => {
    const lines = leftOutNotices([
      { kind: 'link', path: 'docs/latest' },
      { kind: 'data-directory', path: '.sovrium' },
      { kind: 'environment-file', path: '.env' },
      { kind: 'version-control', path: '.git' },
      { kind: 'data-directory', path: 'apps/shop/.Sovrium' },
    ])
    expect(lines).toEqual([
      `Left out .env: ${REASON}`,
      "Left out .sovrium and apps/shop/.Sovrium: they hold a server's own data, and yours makes its own at its first start.",
      'Left out .git: a version control tool acts on the settings it holds without asking you, so start your own history in the project.',
      'Left out docs/latest: only regular files are copied, so replace the link with the file or folder itself.',
    ])
  })

  test('tells the author of a bundle why it does not carry them', () => {
    expect(
      notCarriedNotices([
        { kind: 'environment-file', path: 'public/.env' },
        { kind: 'data-directory', path: 'seed/.sovrium' },
        { kind: 'version-control', path: 'public/.git' },
      ])
    ).toEqual([
      "Left out public/.env: an environment file holds one server's own settings, so a bundle never carries it.",
      "Left out seed/.sovrium: it holds one server's own data, so a bundle never carries it.",
      'Left out public/.git: a version control tool acts on the settings it holds without asking, so a bundle never carries it.',
    ])
  })

  test('names ten files at most and counts the rest', () => {
    const notice = environmentNotice(
      Array.from({ length: 5000 }, (_, index) => `app-${10_000 + index}/.env`)
    )
    expect(notice).toContain('app-10009/.env and 4990 more:')
    expect(notice).not.toContain('app-10010')
    expect(notice.length).toBeLessThan(400)
  })

  test('escapes the control characters of a path, so it stays on one harmless line', () => {
    const notice = environmentNotice(['a\u001B[2J\r\n{"password":"x"}\u202E/.env'])
    expect(notice).toContain('a\\x1b[2J\\x0d\\x0a{"password":"x"}\\u202e/.env')
    // eslint-disable-next-line no-control-regex -- the absence of control characters is the point
    expect(notice).not.toMatch(/[\u0000-\u001F\u202E]/)
  })

  test('cuts a very long path at its front, so the name of the file still shows', () => {
    const notice = environmentNotice([`${'deep/'.repeat(1000)}.env.local`])
    expect(notice).toContain('/deep/.env.local:')
    expect(notice).toContain('Left out …')
    expect(notice.length).toBeLessThan(300)
  })
})
