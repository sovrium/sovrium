/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NO_SERVER_PLACES } from '@/domain/kernel/identity/left-out-path'
import { planProjectFiles } from './from-bundle-write'
import type { OpenedBundle } from './from-bundle-open'

const ROOMS = { id: 1, name: 'rooms', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }

/** A bundle of an app holding `tables`, carrying a file at each of `paths`. */
const bundleOf = (paths: readonly string[], tables: readonly object[] = [ROOMS]): OpenedBundle =>
  ({
    manifest: { app: { name: 'studio' } },
    files: paths.map((path) => ({ path, bytes: new Uint8Array([1]), mode: 0o644, type: 'file' })),
    config: { name: 'studio', ...(tables.length === 0 ? {} : { tables }) },
  }) as unknown as OpenedBundle

/** The files planned for `bundle`, and those left out, `dataFolders` being the server's. */
const planned = (bundle: OpenedBundle, ...dataFolders: readonly string[]) => {
  const plan = planProjectFiles(bundle, { ...NO_SERVER_PLACES, dataFolders })
  if (!plan.ok) throw new Error(plan.reason)
  return {
    files: plan.value.files.map(({ path }) => path),
    leftOut: plan.value.leftOut.map(({ path }) => path),
  }
}

describe('planProjectFiles', () => {
  test('plans the files of the layout beside the bundled ones', () => {
    const { files } = planned(bundleOf(['project/app.json', 'project/config/logo.svg']))
    expect(files.toSorted()).toEqual(['app.yaml', 'config/logo.svg', 'config/tables/rooms.yaml'])
  })

  test('refuses a bundled file standing where a part goes, whatever its letter case', () => {
    const plan = planProjectFiles(bundleOf(['project/config/tables/Rooms.yaml']), NO_SERVER_PLACES)
    expect(plan.ok ? 'planned' : plan.reason).toContain(
      'config/tables/Rooms.yaml would replace a file the import writes itself'
    )
  })

  test('writes nothing of the data a server would open, wherever the settings put it', () => {
    const bundle = bundleOf(
      [
        'project/app.json',
        'project/database.db',
        'project/.sovrium/lock',
        'project/var/data/database.db',
        'project/var/data/prices.yaml',
        'public/index.html',
        'public/.env',
        'seed/clients.yaml',
      ],
      []
    )
    expect(planned(bundle)).toEqual({
      files: [
        'database.db',
        'var/data/database.db',
        'var/data/prices.yaml',
        'public/index.html',
        'seed/clients.yaml',
        'app.yaml',
      ],
      leftOut: ['.sovrium', 'public/.env'],
    })
    expect(planned(bundle, 'var/data')).toEqual({
      files: [
        'database.db',
        'var/data/prices.yaml',
        'public/index.html',
        'seed/clients.yaml',
        'app.yaml',
      ],
      leftOut: ['.sovrium', 'var/data/database.db', 'public/.env'],
    })
    expect(planned(bundle, '')).toEqual({
      files: [
        'var/data/database.db',
        'var/data/prices.yaml',
        'public/index.html',
        'seed/clients.yaml',
        'app.yaml',
      ],
      leftOut: ['database.db', '.sovrium', 'public/.env'],
    })
  })

  test('shows the control characters of a path it refuses', () => {
    const plan = planProjectFiles(
      bundleOf(['public/a\u001b[2K', 'public/A\u001b[2K']),
      NO_SERVER_PLACES
    )
    expect(plan.ok ? '' : plan.reason).toContain('public/a\\x1b[2K and public/A\\x1b[2K')
  })
})
