/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Handle lifetime of {@link createDirectoryWatch}.
 *
 * The directories are real (the module reads `existsSync`), the watches are
 * not: a recording `watch` lets a test fire an event on demand and count which
 * handles are still open, which a real `fs.watch` cannot tell it.
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  closeWatcher,
  createDirectoryWatch,
  type WatchFunction,
  type WatcherRegistry,
} from '@/cli/commands/config-graph-directory-watch'

interface RecordedHandle {
  readonly path: string
  readonly fire: () => void
  closed: boolean
}

/** A `watch` that records every handle it opens and lets the test fire it. */
const recordingWatch = (): {
  readonly watch: WatchFunction
  readonly handles: RecordedHandle[]
} => {
  const handles: RecordedHandle[] = []
  const watch: WatchFunction = (path, listener) => {
    const handle: RecordedHandle = {
      path,
      fire: () => listener('rename', null),
      closed: false,
    }
    handles.push(handle)
    return {
      close: () => {
        handle.closed = true
      },
    }
  }
  return { watch, handles }
}

const openPaths = (handles: ReadonlyArray<RecordedHandle>): ReadonlyArray<string> =>
  handles.filter((handle) => !handle.closed).map((handle) => handle.path)

describe('createDirectoryWatch', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sovrium-directory-watch-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('watches an existing directory itself, under its own key', () => {
    const { watch, handles } = recordingWatch()
    const registry: WatcherRegistry = new Map()
    const watchDir = createDirectoryWatch(watch, registry, {
      onEvent: () => undefined,
      onArrived: () => undefined,
    })

    watchDir(root)

    expect(openPaths(handles)).toEqual([root])
    expect([...registry.keys()]).toEqual([root])
  })

  test('stands in for a missing directory with ONE handle on its nearest existing ancestor', () => {
    const { watch, handles } = recordingWatch()
    const registry: WatcherRegistry = new Map()
    const missing = join(root, 'config', 'pages')
    const watchDir = createDirectoryWatch(watch, registry, {
      onEvent: () => undefined,
      onArrived: () => undefined,
    })

    watchDir(missing)

    expect(openPaths(handles)).toEqual([root])
    expect([...registry.keys()], 'the stand-in is kept under the missing key').toEqual([missing])
  })

  test('moves down one level at a time, closing every handle it leaves', async () => {
    const { watch, handles } = recordingWatch()
    const registry: WatcherRegistry = new Map()
    const arrived: string[] = []
    const config = join(root, 'config')
    const missing = join(config, 'pages')
    const watchDir = createDirectoryWatch(watch, registry, {
      onEvent: () => undefined,
      onArrived: (dir) => arrived.push(dir),
    })
    watchDir(missing)

    // An event that changes nothing on the path keeps the same handle.
    handles[0]!.fire()
    expect(handles).toHaveLength(1)

    await mkdir(config)
    handles[0]!.fire()
    expect(openPaths(handles), 'the root stand-in moved down to config/').toEqual([config])
    expect(arrived, 'config/pages still does not exist').toEqual([])

    await mkdir(missing)
    handles[1]!.fire()
    expect(openPaths(handles), 'the directory itself is watched now').toEqual([missing])
    expect(arrived).toEqual([missing])
    expect(registry.size, 'one key, one handle, throughout').toBe(1)
  })

  test('a stand-in already replaced ignores a late event', async () => {
    const { watch, handles } = recordingWatch()
    const registry: WatcherRegistry = new Map()
    const missing = join(root, 'config')
    const watchDir = createDirectoryWatch(watch, registry, {
      onEvent: () => undefined,
      onArrived: () => undefined,
    })
    watchDir(missing)
    await mkdir(missing)
    handles[0]!.fire()
    expect(openPaths(handles)).toEqual([missing])

    // The closed stand-in's listener fires once more (an event already queued).
    handles[0]!.fire()
    expect(handles, 'no handle opened by a stale listener').toHaveLength(2)
  })

  test('closing the key closes the stand-in, and a later event reopens nothing', async () => {
    const { watch, handles } = recordingWatch()
    const registry: WatcherRegistry = new Map()
    const missing = join(root, 'config')
    const watchDir = createDirectoryWatch(watch, registry, {
      onEvent: () => undefined,
      onArrived: () => undefined,
    })
    watchDir(missing)

    closeWatcher(registry, missing)
    expect(openPaths(handles)).toEqual([])

    await mkdir(missing)
    handles[0]!.fire()
    expect(handles, 'a dropped key is never re-armed by its old stand-in').toHaveLength(1)
    expect(registry.size).toBe(0)
  })
})
