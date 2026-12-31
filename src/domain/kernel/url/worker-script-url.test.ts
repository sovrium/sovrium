/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { workerScriptUrl } from './worker-script-url'

const PATH_FROM_SRC = 'infrastructure/database/drizzle/sqlite-reader-worker.ts'

/** The script's address when the module that starts it is at `moduleUrl`. */
const scriptFrom = (moduleUrl: string): string =>
  workerScriptUrl(moduleUrl, new URL('./sqlite-reader-worker.ts', moduleUrl), PATH_FROM_SRC).href

describe('workerScriptUrl', () => {
  test('finds the embedded script in a Windows binary, whose URL encodes the tilde', () => {
    expect(scriptFrom('file:///B:/%7EBUN/root/sovrium.exe')).toBe(
      `file:///B:/%7EBUN/root/${PATH_FROM_SRC}`
    )
  })

  test('finds it from the URL Bun itself makes of the Windows root', () => {
    // On Windows Bun writes `import.meta.url` as `pathToFileURL(import.meta.path)`.
    // The leading slash keeps the path absolute, so this runs on any host.
    const moduleUrl = Bun.pathToFileURL('/B:/~BUN/root/sovrium.exe').href
    expect(moduleUrl).toBe('file:///B:/%7EBUN/root/sovrium.exe')
    expect(scriptFrom(moduleUrl)).toBe(`file:///B:/%7EBUN/root/${PATH_FROM_SRC}`)
  })

  test('finds it from the other spellings of the Windows root', () => {
    expect(scriptFrom('file:///B:/~BUN/root/sovrium.exe')).toBe(
      `file:///B:/~BUN/root/${PATH_FROM_SRC}`
    )
    expect(scriptFrom('file:///b:/%7eBUN/root/sovrium.exe')).toBe(
      `file:///b:/%7eBUN/root/${PATH_FROM_SRC}`
    )
  })

  test('finds it in a macOS or Linux binary', () => {
    expect(scriptFrom('file:///$bunfs/root/sovrium')).toBe(`file:///$bunfs/root/${PATH_FROM_SRC}`)
  })

  test('takes the script beside the module in a source tree', () => {
    for (const dir of [
      'file:///Users/x/sovrium/src/infrastructure/database/drizzle',
      'file:///C:/Users/x/sovrium/src/infrastructure/database/drizzle',
      'file:///B:/projects/sovrium/src/infrastructure/database/drizzle',
    ]) {
      expect(scriptFrom(`${dir}/sqlite-reader-pool.ts`)).toBe(`${dir}/sqlite-reader-worker.ts`)
    }
  })

  test('is not misled by a source tree whose path only holds the marker', () => {
    expect(scriptFrom('file:///tmp/$bunfs/src/pool.ts')).toBe(
      'file:///tmp/$bunfs/src/sqlite-reader-worker.ts'
    )
    expect(scriptFrom('file:///C:/%7EBUN/src/pool.ts')).toBe(
      'file:///C:/%7EBUN/src/sqlite-reader-worker.ts'
    )
  })
})
