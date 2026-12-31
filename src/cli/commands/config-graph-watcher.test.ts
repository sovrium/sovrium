/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `--watch` config-graph watcher.
 *
 * These run against a REAL temporary directory and real `fs.watch` handles —
 * no mock, because the whole subject is what the platform's watcher reports and
 * a mock would only re-assert this module's own assumption about that.
 *
 * What they buy over `specs/cli/starting-server/watch-config-graph.spec.ts`:
 * milliseconds instead of a cold `bun run` plus a server boot per save, and the
 * ability to see WHICH event type arrived rather than only whether a page
 * changed. The E2E criteria (the CLI start watch graph specs) stay the
 * contract; these are the loop for getting there.
 *
 * ## The rename case is platform-split, and that is the point
 *
 * What a watch on a file replaced by `rename` reports:
 *
 * | platform           | atomic save #1                | atomic save #2 | later in-place write |
 * | ------------------ | ----------------------------- | -------------- | -------------------- |
 * | macOS (host)       | `change`                      | `change`       | `change`             |
 * | Linux (alpine, CI) | `change`, then `rename` twice | NOTHING        | NOTHING              |
 *
 * So `follows an atomic save more than once` passes on macOS even with a
 * watcher that loses the file on Linux — where CI runs, and where the shipped
 * container runs. Run it under Linux too: a green on macOS alone proves nothing
 * about that case.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { createConfigGraphWatcher, type WatchFunction } from '@/cli/commands/config-graph-watcher'

/** A `watch` that opens a handle and never reports anything through it. */
const silentWatch: WatchFunction = () => ({ close: () => undefined })

/** {@link silentWatch}, but throwing on an absent path as the real `watch` does. */
const existingOnlyWatch: WatchFunction = (path) => {
  if (!existsSync(path)) throw new Error(`ENOENT: ${path}`)
  return { close: () => undefined }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * How long a real `fs.watch` event may take to arrive before a test gives up.
 * An event lands well under a second on an idle machine, but can take many
 * seconds on macOS when fseventsd is saturated. A poll with this deadline
 * returns the moment the event lands and only waits this long when it never
 * does, which is the genuine failure.
 */
const EVENT_DEADLINE_MS = 15_000

/** Per-test budget for a test that waits on real events: two deadlines and slack. */
const REAL_WATCH_TEST_TIMEOUT_MS = 2 * EVENT_DEADLINE_MS + 5000

/**
 * Poll `condition` until it holds or `deadlineMs` passes. For a POSITIVE
 * expectation only: the caller asserts afterwards, so a deadline reached just
 * reports the same failure a fixed window would, without the window's guess.
 */
const waitUntil = async (
  condition: () => boolean,
  deadlineMs = EVENT_DEADLINE_MS
): Promise<void> => {
  const end = Date.now() + deadlineMs
  while (!condition() && Date.now() < end) await sleep(20)
}

/** Replace `target` atomically: sibling temp file, then `rename` over it. */
const saveAtomically = async (target: string, content: string): Promise<void> => {
  const temp = `${target}.tmp-${Date.now()}`
  await writeFile(temp, content, 'utf-8')
  await rename(temp, target)
}

/** A temp dir holding `app.yaml`, plus the watcher under test and its log. */
const withWatchedFile = async (
  body: (context: {
    readonly path: string
    readonly changes: readonly string[]
    /** Wait, bounded, until the log has grown past `count` entries. */
    readonly reportedBeyond: (count: number) => Promise<void>
  }) => Promise<void>
): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-'))
  const path = join(dir, 'app.yaml')
  await writeFile(path, 'name: v0\n', 'utf-8')
  const changes: string[] = []
  const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath))
  watcher.sync([path])
  await sleep(150)
  try {
    await body({
      path,
      changes,
      reportedBeyond: (count) => waitUntil(() => changes.length > count),
    })
  } finally {
    watcher.sync([])
    await rm(dir, { recursive: true, force: true })
  }
}

describe('createConfigGraphWatcher', () => {
  test(
    'reports an in-place write',
    async () => {
      await withWatchedFile(async ({ path, changes, reportedBeyond }) => {
        await writeFile(path, 'name: v1\n', 'utf-8')
        await reportedBeyond(0)
        // The positive control for every case below: if this ever fails, the
        // watcher is not running at all and the rename assertions would be
        // measuring nothing.
        expect(changes).toContain(path)
      })
    },
    REAL_WATCH_TEST_TIMEOUT_MS
  )

  test(
    'follows an atomic save more than once',
    async () => {
      await withWatchedFile(async ({ path, changes, reportedBeyond }) => {
        await saveAtomically(path, 'name: v1\n')
        await reportedBeyond(0)
        const afterFirst = changes.length
        expect(
          afterFirst,
          'the first temp-file-plus-rename save was never reported'
        ).toBeGreaterThan(0)

        await saveAtomically(path, 'name: v2\n')
        await reportedBeyond(afterFirst)
        expect(
          changes.length,
          'the first atomic save was followed and the second was not: the watch handle is ' +
            'bound to the replaced inode instead of the path'
        ).toBeGreaterThan(afterFirst)
      })
    },
    REAL_WATCH_TEST_TIMEOUT_MS
  )

  test(
    'still reports an ordinary write after the file has been replaced by rename',
    async () => {
      await withWatchedFile(async ({ path, changes, reportedBeyond }) => {
        await saveAtomically(path, 'name: v1\n')
        await reportedBeyond(0)
        const afterRename = changes.length

        await writeFile(path, 'name: v2\n', 'utf-8')
        await reportedBeyond(afterRename)
        expect(
          changes.length,
          'a rename-over left the watcher dead for the rest of the session: even a plain ' +
            'in-place save stopped being reported'
        ).toBeGreaterThan(afterRename)
      })
    },
    REAL_WATCH_TEST_TIMEOUT_MS
  )

  test(
    'reports a file that did not exist when it was first synced',
    async () => {
      // The one case the per-file handle CANNOT cover, and the reason a watcher
      // on the parent directory exists: `watch()` on an absent path throws, so
      // there is no handle left to deliver the event that would restore it. A
      // save that unlinks before it writes lands the graph in exactly this state,
      // and under a per-file-only watcher the file is lost for the session.
      //
      // Unlike the two rename cases above, this one is NOT platform-split: it
      // fails on macOS as readily as on Linux, so it is the local proof that the
      // directory watcher does what the Linux-only criteria need it to do.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-late-'))
      const path = join(dir, 'app.yaml')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath))
      try {
        watcher.sync([path])
        expect(watcher.size(), 'a file that does not exist cannot hold a handle').toBe(0)

        await writeFile(path, 'name: v1\n', 'utf-8')
        await waitUntil(() => changes.includes(path) && watcher.size() === 1)
        expect(
          changes,
          'a config file created after it was synced was never reported: the per-file handle ' +
            'could not be opened and nothing else was watching the directory it lives in'
        ).toContain(path)
        expect(
          watcher.size(),
          'the file was reported but its own handle was never restored, so the directory ' +
            'watcher is carrying the graph alone'
        ).toBe(1)
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    },
    REAL_WATCH_TEST_TIMEOUT_MS
  )

  test(
    'stops reporting a file dropped from the graph',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-drop-'))
      const path = join(dir, 'app.yaml')
      const sentinel = join(dir, 'sentinel.yaml')
      await writeFile(path, 'name: v0\n', 'utf-8')
      await writeFile(sentinel, 'name: s0\n', 'utf-8')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath))
      try {
        watcher.sync([path, sentinel])
        expect(watcher.size()).toBe(2)

        // A reload can drop a `$ref`, and a file no longer part of the graph must
        // stop triggering reloads rather than merely being ignored downstream.
        watcher.sync([sentinel])
        expect(watcher.size()).toBe(1)
        await sleep(150)

        // An absence cannot be polled for, so a still-watched SENTINEL in the
        // same directory is the barrier: it is written after the dropped file,
        // and once its report has arrived any report the dropped file was going
        // to produce has had its chance. No fixed window decides the verdict.
        await writeFile(path, 'name: v1\n', 'utf-8')
        await writeFile(sentinel, 'name: s1\n', 'utf-8')
        await waitUntil(() => changes.includes(sentinel))
        expect(changes, 'the still-watched sentinel was never reported').toContain(sentinel)
        expect(changes, 'a file dropped from the graph was still reported').not.toContain(path)
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    },
    REAL_WATCH_TEST_TIMEOUT_MS
  )

  describe('a save the platform watcher was not yet armed to see', () => {
    // On macOS, Bun arms every handle from one FSEvents stream built on another
    // thread AFTER `watch()` returns, and that stream starts "from now". A save
    // landing in the gap produces no event at all. These cases stand in for the
    // gap with a `watch` that never delivers anything, so what they measure is
    // the re-check alone, deterministically, on every platform.

    test('is reported by the re-check once the handles change', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-gap-'))
      const path = join(dir, 'app.yaml')
      await writeFile(path, 'name: v0\n', 'utf-8')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
        watch: silentWatch,
        recheckDelaysMs: [50, 150],
      })
      try {
        watcher.sync([path])
        await writeFile(path, 'name: v1\n', 'utf-8')
        // The re-checks run on timers, which a loaded machine delays: poll for
        // the report, then hold a little past the last re-check so a second
        // (duplicate) report would have shown up too.
        await waitUntil(() => changes.length > 0)
        await sleep(200)
        expect(
          changes,
          'a save made right after the watcher was armed was never reported: the boot says ' +
            '"Watching" and the first edit is silently lost'
        ).toEqual([path])
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('restores the handle of a file the re-check finds newly created', async () => {
      // The directory watcher is not the only reporter of a file that appears
      // after it was synced: when the platform stream is not armed yet, the
      // re-check is the one that sees it. Reporting it without opening its
      // handle would leave the file covered by nothing once the re-checks end.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-gap-late-'))
      const path = join(dir, 'app.yaml')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
        watch: existingOnlyWatch,
        recheckDelaysMs: [50, 150],
      })
      try {
        watcher.sync([path])
        expect(watcher.size()).toBe(0)
        await writeFile(path, 'name: v1\n', 'utf-8')
        await waitUntil(() => changes.length > 0 && watcher.size() === 1)
        expect(changes).toEqual([path])
        expect(
          watcher.size(),
          'the re-check reported a newly created file without opening its handle'
        ).toBe(1)
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('reports a save once when both a re-check and a late event notice it', async () => {
      // Each report restarts the reload debounce, so a late event repeating a
      // save the re-check already reported would push the reload back by a
      // whole debounce window. Under load FSEvents delivers 100-200 ms late.
      const listeners: Array<(eventType: string) => void> = []
      const capturingWatch: WatchFunction = (_path, listener) => {
        listeners.push((eventType) => listener(eventType, null))
        return { close: () => undefined }
      }
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-once-'))
      const path = join(dir, 'app.yaml')
      await writeFile(path, 'name: v0\n', 'utf-8')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
        watch: capturingWatch,
        recheckDelaysMs: [50],
      })
      try {
        watcher.sync([path])
        await writeFile(path, 'name: v1\n', 'utf-8')
        await sleep(150)
        listeners[0]?.('change')
        listeners[0]?.('change')
        expect(changes, 'one save was reported more than once').toEqual([path])

        await writeFile(path, 'name: v2\n', 'utf-8')
        listeners[0]?.('change')
        expect(changes, 'a later save was swallowed as a duplicate').toEqual([path, path])

        // A re-save of unchanged content well after the last report is an
        // operator retrying a refused reload, not a duplicate: it must pass.
        await sleep(1100)
        await writeFile(path, 'name: v2\n', 'utf-8')
        listeners[0]?.('change')
        expect(changes, 'a deliberate re-save of the same content was swallowed').toEqual([
          path,
          path,
          path,
        ])
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('reports nothing when nothing changed, and nothing after the file is dropped', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-gap-quiet-'))
      const path = join(dir, 'app.yaml')
      await writeFile(path, 'name: v0\n', 'utf-8')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
        watch: silentWatch,
        recheckDelaysMs: [50, 150],
      })
      try {
        watcher.sync([path])
        await sleep(100)
        watcher.sync([])
        await writeFile(path, 'name: v1\n', 'utf-8')
        await sleep(200)
        expect(changes).toEqual([])
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    })
  })

  describe('a file of the graph that does not exist yet', () => {
    // A save refused because a `$ref` names a file nobody has written yet puts
    // that path in the watched set. Its creation is the save the author makes
    // next, so it has to be reported for as long as it takes to write it — not
    // only inside the re-check window, which the empty schedule below turns off.

    test('is reported even when no event ever announces its creation', async () => {
      // With fseventsd saturated on macOS, a directory handle can report other
      // files and never report this creation. The absent-file check is what
      // still sees it; a silent `watch` stands in for the lost events,
      // deterministically, on every platform.
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-missing-lost-'))
      const path = join(dir, 'about.yaml')
      const changes: string[] = []
      const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
        watch: existingOnlyWatch,
        recheckDelaysMs: [],
        absentPollMs: 50,
      })
      try {
        watcher.sync([path])
        await sleep(120)
        expect(changes, 'an absent file was reported before anyone wrote it').toEqual([])
        await writeFile(path, 'name: about\n', 'utf-8')
        await waitUntil(() => changes.length > 0 && watcher.size() === 1)
        await sleep(150)
        expect(changes, 'a file created with no event behind it was never reported').toEqual([path])
        expect(watcher.size(), 'the created file was reported but its handle not opened').toBe(1)
      } finally {
        watcher.sync([])
        await rm(dir, { recursive: true, force: true })
      }
    })

    test(
      'is reported when it is created in a directory that exists',
      async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-missing-'))
        const path = join(dir, 'about.yaml')
        const changes: string[] = []
        const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
          recheckDelaysMs: [],
        })
        try {
          watcher.sync([path])
          await sleep(150)
          await writeFile(path, 'name: about\n', 'utf-8')
          await waitUntil(() => changes.length > 0)
          expect(changes, 'creating a file the graph names was never reported').toContain(path)
        } finally {
          watcher.sync([])
          await rm(dir, { recursive: true, force: true })
        }
      },
      REAL_WATCH_TEST_TIMEOUT_MS
    )

    test(
      'is reported when it is created together with the directory that holds it',
      async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-graph-watcher-missing-dir-'))
        const path = join(dir, 'config', 'about.yaml')
        const changes: string[] = []
        const watcher = createConfigGraphWatcher((changedPath) => changes.push(changedPath), {
          recheckDelaysMs: [],
        })
        try {
          watcher.sync([path])
          await sleep(150)
          await mkdir(join(dir, 'config'), { recursive: true })
          await writeFile(path, 'name: about\n', 'utf-8')
          await waitUntil(() => changes.length > 0)
          expect(
            changes,
            'a file whose directory did not exist when it was named was never reported once ' +
              'both were created'
          ).toContain(path)
        } finally {
          watcher.sync([])
          await rm(dir, { recursive: true, force: true })
        }
      },
      REAL_WATCH_TEST_TIMEOUT_MS
    )
  })
})
