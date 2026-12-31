/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FOLDER_HINTED_LOOK_MS,
  FOLDER_IDLE_LOOK_MS,
  FOLDER_SETTLE_MS,
  FOLDER_SETTLING_LOOK_MS,
  FOLDER_UNREACHABLE_LOOK_MS,
  declaredFolderWatches,
  folderFileExtension,
  folderTriggerFile,
  folderVersionKey,
  foldFolderLook,
  isFolderTriggerName,
  matchesFileTypes,
  nextLookInMs,
  pathsGone,
  versionsToRun,
  type FolderFileVersion,
  type FolderSighting,
} from './folder-trigger-service'

const version = (path: string, size: number, modifiedAtMs = 1000): FolderFileVersion => ({
  path,
  size,
  modifiedAtMs,
  identity: `1:${path}`,
})

describe('isFolderTriggerName', () => {
  test('a plain file counts', () => {
    expect(isFolderTriggerName('scan-2026-11-14.pdf')).toBe(true)
    expect(isFolderTriggerName('..\\..\\outside\\invoice.pdf')).toBe(true)
    expect(isFolderTriggerName('invoice..pdf')).toBe(true)
  })

  test('hidden files, lock files and files still arriving do not', () => {
    for (const name of [
      '.DS_Store',
      '._scan.pdf',
      '.scan.pdf.icloud',
      '~$budget.xlsx',
      'statement.pdf.crdownload',
      'movie.PART',
      'copy.partial',
      'file.download',
      'x.tmp',
      'y.TEMP',
    ]) {
      expect(isFolderTriggerName(name), name).toBe(false)
    }
  })
})

describe('folderFileExtension and matchesFileTypes', () => {
  test('the extension is read as written, without the dot', () => {
    expect(folderFileExtension('SCAN-0042.PDF')).toBe('PDF')
    expect(folderFileExtension('archive.tar.gz')).toBe('gz')
    expect(folderFileExtension('README')).toBe('')
  })

  test('file types compare without letter case, and none given means every type', () => {
    expect(matchesFileTypes('SCAN-0042.PDF', ['pdf'])).toBe(true)
    expect(matchesFileTypes('notes.txt', ['pdf'])).toBe(false)
    expect(matchesFileTypes('README', ['pdf'])).toBe(false)
    expect(matchesFileTypes('notes.txt', undefined)).toBe(true)
  })
})

describe('folderTriggerFile', () => {
  test('names the folder, the path, the name, the extension, the size and the time', () => {
    expect(folderTriggerFile('receipts', version('scan.pdf', 42, Date.UTC(2026, 10, 14)))).toEqual({
      folder: 'receipts',
      path: 'scan.pdf',
      name: 'scan.pdf',
      extension: 'pdf',
      size: 42,
      modifiedAt: '2026-11-14T00:00:00.000Z',
    })
  })
})

describe('foldFolderLook', () => {
  test('a new file is not settled until it stays the same long enough', () => {
    const first = foldFolderLook(new Map(), [version('a.pdf', 10)], 0)
    expect(first.settled).toEqual([])
    expect(first.unsettled).toBe(true)
    const second = foldFolderLook(first.sightings, [version('a.pdf', 10)], FOLDER_SETTLE_MS)
    expect(second.settled.map((v) => v.path)).toEqual(['a.pdf'])
    expect(second.unsettled).toBe(false)
  })

  test('a file written in bursts settles once, after its last burst', () => {
    const steps = [0, 1, 2, 3].reduce<{
      readonly sightings: ReadonlyMap<string, FolderSighting>
      readonly settledAt: readonly number[]
    }>(
      (acc, burst) => {
        const now = burst * 2000
        const look = foldFolderLook(acc.sightings, [version('s.pdf', 100 * (burst + 1), now)], now)
        return {
          sightings: look.sightings,
          settledAt: look.settled.length > 0 ? [...acc.settledAt, now] : acc.settledAt,
        }
      },
      { sightings: new Map(), settledAt: [] }
    )
    expect(steps.settledAt).toEqual([])
    const after = foldFolderLook(
      steps.sightings,
      [version('s.pdf', 400, 6000)],
      6000 + FOLDER_SETTLE_MS
    )
    expect(after.settled.map((v) => v.size)).toEqual([400])
  })

  test('a removed file is forgotten', () => {
    const first = foldFolderLook(new Map(), [version('a.pdf', 1), version('b.pdf', 2)], 0)
    expect([
      ...foldFolderLook(first.sightings, [version('b.pdf', 2)], 10).sightings.keys(),
    ]).toEqual(['b.pdf'])
  })
})

describe('versionsToRun', () => {
  const settled = [version('a.pdf', 1), version('b.txt', 2), version('c.pdf', 3)]

  test('a settled version not in the record runs, a recorded one does not', () => {
    const handled = new Map([['a.pdf', folderVersionKey(version('a.pdf', 1))]])
    expect(versionsToRun(settled, handled, undefined).map((v) => v.path)).toEqual([
      'b.txt',
      'c.pdf',
    ])
  })

  test('a changed file is a new version and runs again', () => {
    const handled = new Map([['a.pdf', folderVersionKey(version('a.pdf', 999))]])
    expect(versionsToRun([version('a.pdf', 1)], handled, undefined)).toHaveLength(1)
  })

  test('only the file types given run', () => {
    expect(versionsToRun(settled, new Map(), ['PDF']).map((v) => v.path)).toEqual([
      'a.pdf',
      'c.pdf',
    ])
  })
})

describe('pathsGone', () => {
  test('names the recorded paths a look no longer saw', () => {
    const handled = new Map([
      ['a.pdf', 'x'],
      ['b.pdf', 'y'],
    ])
    expect(pathsGone(handled, [version('b.pdf', 1)])).toEqual(['a.pdf'])
  })
})

describe('nextLookInMs: the scan keeps its own clock when events are late or never come', () => {
  test('without any change event, the folder is still looked at on the idle clock', () => {
    expect(nextLookInMs({ reached: true, unsettled: false, hinted: false })).toBe(
      FOLDER_IDLE_LOOK_MS
    )
  })

  test('a file still arriving is looked at sooner, without any event', () => {
    expect(nextLookInMs({ reached: true, unsettled: true, hinted: false })).toBe(
      FOLDER_SETTLING_LOOK_MS
    )
  })

  test('an event only brings the look forward', () => {
    expect(nextLookInMs({ reached: true, unsettled: false, hinted: true })).toBe(
      FOLDER_HINTED_LOOK_MS
    )
    expect(FOLDER_HINTED_LOOK_MS).toBeLessThan(FOLDER_SETTLING_LOOK_MS)
  })

  test('an unreachable folder is looked at again, so it resumes when it is back', () => {
    expect(nextLookInMs({ reached: false, unsettled: false, hinted: false })).toBe(
      FOLDER_UNREACHABLE_LOOK_MS
    )
  })

  test('a file no event announced still settles and runs, on looks alone', () => {
    const looks = [0, 1, 2, 3, 4, 5].map((n) => n * FOLDER_IDLE_LOOK_MS)
    const result = looks.reduce<{
      readonly sightings: ReadonlyMap<string, FolderSighting>
      readonly ran: readonly string[]
      readonly handled: ReadonlyMap<string, string>
    }>(
      (acc, now) => {
        const seen = now >= FOLDER_IDLE_LOOK_MS ? [version('late.pdf', 7)] : []
        const look = foldFolderLook(acc.sightings, seen, now)
        const toRun = versionsToRun(look.settled, acc.handled, undefined)
        return {
          sightings: look.sightings,
          ran: [...acc.ran, ...toRun.map((v) => v.path)],
          handled: new Map([
            ...acc.handled,
            ...toRun.map((v): readonly [string, string] => [v.path, folderVersionKey(v)]),
          ]),
        }
      },
      { sightings: new Map(), ran: [], handled: new Map() }
    )
    expect(result.ran).toEqual(['late.pdf'])
  })
})

describe('declaredFolderWatches', () => {
  test('one watch per automation and folder, switched-off automations included', () => {
    const automations = [
      {
        name: 'file-invoices',
        triggers: [
          { type: 'folder', folder: 'inbox' },
          { type: 'folder', folder: 'inbox', fileTypes: ['pdf'] },
          { type: 'folder', folder: 'scans' },
        ],
      },
      { name: 'paused-filer', enabled: false, triggers: [{ type: 'folder', folder: 'inbox' }] },
      { name: 'nightly', triggers: [{ type: 'schedule', cron: '0 3 * * *' }] },
    ] as unknown as Parameters<typeof declaredFolderWatches>[0]
    expect(declaredFolderWatches(automations)).toEqual([
      { automationName: 'file-invoices', folder: 'inbox' },
      { automationName: 'file-invoices', folder: 'scans' },
      { automationName: 'paused-filer', folder: 'inbox' },
    ])
  })
})
