/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { builderPidsIn, bundleEnv, sessionInputs, waitForFile } from './desktop-bundle'

describe('the session files a launch writes', () => {
  test('a launch with no option writes nothing', () => {
    expect(sessionInputs({})).toEqual({})
  })

  test('a link is handed over with its answer, no by default', () => {
    expect(sessionInputs({ openLink: 'sovrium://new?template=hiring' })).toEqual({
      'open-link.txt': 'sovrium://new?template=hiring',
      'link-answer.txt': 'no',
    })
    expect(
      sessionInputs({ openLink: 'sovrium://new?template=x', answerLink: 'yes' })['link-answer.txt']
    ).toBe('yes')
    expect(() => sessionInputs({ openLink: 'https://example.com' })).toThrow('sovrium: link')
  })

  test('a picked file is an absolute path, a bare name read from the exports folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-exports-'))
    try {
      writeFileSync(join(dir, 'form.json'), '{}')
      expect(sessionInputs({ pickFile: 'form.json' }, dir)['pick.txt']).toBe(join(dir, 'form.json'))
      expect(sessionInputs({ pickFile: join(dir, 'form.json') }, dir)['pick.txt']).toBe(
        join(dir, 'form.json')
      )
      expect(() => sessionInputs({ pickFile: 'missing.csv' }, dir)).toThrow('no file at')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the memory the scripted build reports', () => {
  const base = { home: '/tmp/h', sessionDir: '/tmp/s', show: false, inherited: {} }

  test('absent, the computer keeps its own memory', () => {
    expect(bundleEnv(base).SOVRIUM_DESKTOP_SCRIPT_MEMORY_GB).toBeUndefined()
  })

  test('a whole number of GiB is passed to the app', () => {
    expect(bundleEnv({ ...base, memoryGb: 16 }).SOVRIUM_DESKTOP_SCRIPT_MEMORY_GB).toBe('16')
  })

  test('anything else is refused before the app starts', () => {
    for (const memoryGb of [0, -8, 16.5, Number.NaN]) {
      expect(() => bundleEnv({ ...base, memoryGb })).toThrow('memoryGb')
    }
  })
})

describe('the builders under an app', () => {
  const LISTING = [
    '  100     1 /Applications/Sovrium.app/Contents/MacOS/sovrium-desktop',
    '  200   100 /Applications/Sovrium.app/Contents/MacOS/sovrium start',
    '  300   100 /Applications/Sovrium.app/Contents/MacOS/sovrium assist --apps /h/apps.json --app a1',
    '  400   300 /bin/sh -c child-of-builder',
    '  500     1 /other/sovrium assist --apps /x/apps.json --app a9',
    '  600   200 /Applications/Sovrium.app/Contents/MacOS/sovrium assist --apps /h/apps.json --app a2',
  ].join('\n')

  test('only the app own descendants that run `assist --apps` are named', () => {
    expect(builderPidsIn(LISTING, 100)).toEqual([300, 600])
  })

  test('another copy of the app, and an unknown root, name none of them', () => {
    expect(builderPidsIn(LISTING, 999)).toEqual([])
    expect(builderPidsIn('', 100)).toEqual([])
  })
})

describe('waiting for an answer file', () => {
  const never = new Promise<string>(() => {})

  test('an answer written as a temporary file and renamed is seen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-outbox-'))
    try {
      const waiting = waitForFile(join(dir, '9.json'), 5000, never)
      writeFileSync(join(dir, '9.tmp'), '{}')
      renameSync(join(dir, '9.tmp'), join(dir, '9.json'))
      await waiting
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('no answer by the deadline is said, with the file it waited for', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-outbox-'))
    try {
      await expect(waitForFile(join(dir, '3.json'), 300, never)).rejects.toThrow(
        'no 3.json within 300 ms'
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
