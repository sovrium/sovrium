/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findFileOutsideSharedRoots,
  findSharedPublicCollision,
  formatSharedFolderProblems,
  isReadableFromApp,
  judgeSharedFolders,
  outsideFileMessage,
  sharedFolderOf,
} from './shared-folder-rules'
import type { SharedFolderProbe } from './shared-folder-rules'

const APP = '/work/atelier-suite/apps/crm'
const HOME = '/home/claire'

const folder = (
  entry: string,
  realPath: string | undefined,
  isDirectory = true
): SharedFolderProbe => ({
  entry,
  realPath,
  isDirectory,
})

const problemsOf = (probes: ReadonlyArray<SharedFolderProbe>): ReadonlyArray<string> => {
  const verdict = judgeSharedFolders(APP, HOME, probes)
  return verdict.ok ? [] : verdict.problems
}

describe('judgeSharedFolders', () => {
  test('accepts sibling folders and labels each by its name', () => {
    const verdict = judgeSharedFolders(APP, HOME, [
      folder('../../brand-kit', '/work/atelier-suite/brand-kit'),
      folder('../../shared', '/work/atelier-suite/shared'),
    ])
    expect(verdict).toEqual({
      ok: true,
      folders: [
        { entry: '../../brand-kit', root: '/work/atelier-suite/brand-kit', label: 'brand-kit' },
        { entry: '../../shared', root: '/work/atelier-suite/shared', label: 'shared' },
      ],
    })
  })

  test('refuses an absolute, a backslash or a home-relative entry by its shape', () => {
    const problems = problemsOf([
      folder('/work/atelier-suite/brand-kit', '/work/atelier-suite/brand-kit'),
      folder('..\\brand-kit', '/work/atelier-suite/brand-kit'),
      folder('~/brand-kit', '/home/claire/brand-kit'),
    ])
    expect(problems).toHaveLength(3)
    expect(problems[0]).toContain('"/work/atelier-suite/brand-kit" must be a path relative')
  })

  test('refuses a missing folder and a file', () => {
    expect(problemsOf([folder('../../brand-kitt', undefined, false)])).toEqual([
      '"../../brand-kitt" does not exist',
    ])
    expect(problemsOf([folder('../../README.md', '/work/atelier-suite/README.md', false)])).toEqual(
      ['"../../README.md" is not a folder']
    )
  })

  test("refuses the app's own folder, a folder inside it, and a folder containing it", () => {
    expect(problemsOf([folder('.', APP)])[0]).toContain("app's own folder")
    expect(problemsOf([folder('./content', `${APP}/content`)])[0]).toContain("app's own folder")
    expect(problemsOf([folder('../..', '/work/atelier-suite')])[0]).toContain(
      "contains the app's folder"
    )
  })

  test('refuses the home folder and the filesystem root even when the app is elsewhere', () => {
    expect(problemsOf([folder('../../../../home/claire', HOME)])[0]).toContain('home folder')
    expect(problemsOf([folder('../../../home', '/home')])[0]).toContain('home folder')
  })

  test('refuses a system folder, under either spelling of a linked one', () => {
    expect(problemsOf([folder('../../../../etc', '/etc')])).toEqual([
      '"../../../../etc" is a system folder',
    ])
    expect(problemsOf([folder('../../../../usr/share', '/usr/share')])[0]).toContain(
      'system folder'
    )
    expect(problemsOf([folder('../../../../private/etc', '/private/etc')])[0]).toContain(
      'system folder'
    )
  })

  test('refuses two entries naming one folder, and one folder inside another', () => {
    expect(
      problemsOf([
        folder('../../brand-kit', '/work/atelier-suite/brand-kit'),
        folder('../../brand-kit/', '/work/atelier-suite/brand-kit'),
      ])
    ).toHaveLength(1)
    expect(
      problemsOf([
        folder('../../brand-kit', '/work/atelier-suite/brand-kit'),
        folder('../../brand-kit/tokens', '/work/atelier-suite/brand-kit/tokens'),
      ])
    ).toEqual(['"../../brand-kit/tokens" is inside "../../brand-kit"'])
  })

  test('refuses two folders that end with the same name', () => {
    const problems = problemsOf([
      folder('../../brand-kit', '/work/atelier-suite/brand-kit'),
      folder('../../../agency/brand-kit', '/work/agency/brand-kit'),
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('both named "brand-kit"')
  })
})

describe('reading a config graph once folders are listed', () => {
  const folders = [
    { entry: '../../brand-kit', root: '/work/atelier-suite/brand-kit', label: 'brand-kit' },
  ]

  test('a file of the app or of a listed folder may be read; any other may not', () => {
    expect(isReadableFromApp(APP, folders, `${APP}/config/pages.yaml`)).toBe(true)
    expect(isReadableFromApp(APP, folders, '/work/atelier-suite/brand-kit/design.yaml')).toBe(true)
    expect(isReadableFromApp(APP, folders, '/work/atelier-suite/drafts/design.yaml')).toBe(false)
    expect(isReadableFromApp(APP, folders, '/work/atelier-suite/brand-kit-old/design.yaml')).toBe(
      false
    )
    expect(sharedFolderOf(folders, '/work/atelier-suite/brand-kit/a/b.ts')?.label).toBe('brand-kit')
  })

  test('an app.ts import from a listed folder passes and one from elsewhere is named', () => {
    const imports = [
      `${APP}/app.ts`,
      '/work/atelier-suite/brand-kit/tokens.ts',
      '/work/atelier-suite/drafts/pages.ts',
    ]
    expect(findFileOutsideSharedRoots(APP, folders, imports.slice(0, 2))).toBeUndefined()
    expect(findFileOutsideSharedRoots(APP, folders, imports)).toBe(
      '/work/atelier-suite/drafts/pages.ts'
    )
  })

  test('the messages name the files and entries, and the link a file was reached by', () => {
    expect(
      outsideFileMessage('/work/secrets/c.yaml', '/work/atelier-suite/brand-kit/c.yaml')
    ).toContain('/work/secrets/c.yaml is outside')
    expect(
      outsideFileMessage('/work/secrets/c.yaml', '/work/atelier-suite/brand-kit/c.yaml')
    ).toContain('reached as /work/atelier-suite/brand-kit/c.yaml')
    expect(outsideFileMessage('/a.yaml', '/a.yaml')).not.toContain('reached as')
    expect(formatSharedFolderProblems(`${APP}/app.yaml`, ['"x" does not exist'])).toBe(
      `sharedFolders in ${APP}/app.yaml is refused:\n  - "x" does not exist`
    )
  })
})

describe("judgeSharedFolders and the app's own shared/ folder", () => {
  test('refuses a listed folder named like a folder the app holds under shared/', () => {
    const verdict = judgeSharedFolders(
      APP,
      HOME,
      [folder('../../brand-kit', '/work/atelier-suite/brand-kit')],
      new Set(['brand-kit'])
    )
    expect(verdict.ok).toBe(false)
    expect(verdict.ok ? [] : verdict.problems).toEqual([
      expect.stringContaining('the app holds its own folder shared/brand-kit'),
    ])
  })

  test('accepts a listed folder whose name the app does not use under shared/', () => {
    const verdict = judgeSharedFolders(
      APP,
      HOME,
      [folder('../../brand-kit', '/work/atelier-suite/brand-kit')],
      new Set(['templates'])
    )
    expect(verdict.ok).toBe(true)
  })
})

describe('findSharedPublicCollision', () => {
  const kit = '/work/atelier-suite/brand-kit/public'
  const marketing = '/work/atelier-suite/marketing-kit/public'

  test('two folders serving different files, or one folder alone, do not collide', () => {
    expect(
      findSharedPublicCollision([
        { directory: kit, files: ['brand/fonts/inter.woff2', 'brand/logo.svg'] },
        { directory: marketing, files: ['campaigns/spring.png'] },
      ])
    ).toBeUndefined()
  })

  test('two folders serving one path are named by both files', () => {
    const message = findSharedPublicCollision([
      { directory: kit, files: ['brand/logo.svg'] },
      { directory: marketing, files: ['brand/logo.svg'] },
    ])
    expect(message).toContain(`${kit}/brand/logo.svg`)
    expect(message).toContain(`${marketing}/brand/logo.svg`)
  })
})
