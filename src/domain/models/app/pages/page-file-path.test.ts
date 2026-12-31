/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { isProjectFilePath, isProjectFilePathCheck, isWrittenInFull } from './page-file-path'

describe('isProjectFilePath', () => {
  test.each([
    ['a file below the project folder', 'content/about.md'],
    ['a leading ./', './content/about.md'],
    ['a trailing /', 'content/docs/'],
    ['the project folder itself', '.'],
    ['two dots inside a name', 'content/notes..old.md'],
    ['a value filled from the page address', 'widgets/$param.widget.html'],
  ])('accepts %s', (_label, path) => {
    expect(isProjectFilePath(path)).toBe(true)
  })

  test.each([
    ['an absolute path', '/content/about.md'],
    ['a parent segment', '../notes/about.md'],
    ['a parent segment in the middle', 'content/../../notes/about.md'],
    ['a parent segment that comes back', 'content/../content/about.md'],
    ['a parent segment at the end', 'content/..'],
    ['a backslash', 'content\\about.md'],
    ['a drive letter', 'C:/content/about.md'],
    ['a home shorthand', '~/content/about.md'],
  ])('refuses %s', (_label, path) => {
    expect(isProjectFilePath(path)).toBe(false)
  })
})

describe('isWrittenInFull', () => {
  test.each(['widgets/hours.html', './widgets/{hours}.html'])('says yes of %s', (path) => {
    expect(isWrittenInFull(path)).toBe(true)
  })

  test.each(['$param.file', 'widgets/$record.slug.html', 'widgets/{{item.slug}}.html'])(
    'says no of %s, filled when the page opens',
    (path) => {
      expect(isWrittenInFull(path)).toBe(false)
    }
  )
})

describe('isProjectFilePathCheck', () => {
  const decode = Schema.decodeUnknownSync(Schema.String.pipe(Schema.check(isProjectFilePathCheck)))

  test('names the refused value and what to write', () => {
    expect(() => decode('../shared/about.md')).toThrow(
      /"\.\.\/shared\/about\.md" must stay inside the app: write it relative to the folder that holds the config/
    )
  })

  test('says that a listed shared folder changes nothing', () => {
    expect(() => decode('../shared/about.md')).toThrow(/sharedFolders/)
  })

  test('returns an accepted value unchanged', () => {
    expect(decode('./content/about.md')).toBe('./content/about.md')
  })
})
