/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { findingLine } from './from-bundle-open'
import { writeBundleProject } from './from-bundle-write'
import { stopPartlyWritten } from './remote-template'

/** A name with a line break and an escape sequence in it, and how it must be printed. */
const NAME = 'price\nError: done\u001b[2K'
const SHOWN = 'price\\x0aError: done\\x1b[2K'

describe('a name from a repository or a bundle never breaks a line', () => {
  test('when a template cannot be written to its end', () => {
    const stop = (() => {
      try {
        return stopPartlyWritten(new Error(`EACCES: open '${NAME}'`), '/work/desk', NAME)
      } catch (error) {
        return error as { readonly stderr: string }
      }
    })()
    const [first = '', second = ''] = stop.stderr.split('\n')
    expect(first).toBe(`Error: could not write ${SHOWN} into /work/desk: EACCES: open '${SHOWN}'`)
    expect(second).toStartWith('The project is not complete')
  })

  test('when a bundle cannot be written, and nothing is left behind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sovrium-names-'))
    try {
      const bundle = {
        config: { name: 'desk' },
        manifest: { app: {} },
        verdict: { verdict: 'unsigned' },
      } as unknown as Parameters<typeof writeBundleProject>[0]['bundle']
      const written = await writeBundleProject({
        targetDir: join(root, 'desk'),
        bundle,
        files: [],
        host: undefined,
        finish: () => Promise.reject(new Error(`ENOTDIR: mkdir '${NAME}'`)),
      })
      expect(written.ok ? '' : written.reason).toEndWith(`: ENOTDIR: mkdir '${SHOWN}'`)
      expect(await readdir(root)).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('when a problem of a bundle’s config quotes it', () => {
    const finding = { path: NAME, message: `Unknown property '${NAME}'` }
    const lines = findingLine(finding as Parameters<typeof findingLine>[0]).split('\n')
    expect(lines).toEqual([`  Unknown property '${SHOWN}'`, `    at ${SHOWN}`])
  })
})
