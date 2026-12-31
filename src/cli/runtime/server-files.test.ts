/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { serverFilesOf } from './server-files'

describe('serverFilesOf', () => {
  let project: string

  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), 'sovrium-server-files-'))
  })

  afterAll(async () => {
    await rm(project, { recursive: true, force: true })
  })

  const nothing = { dataFolders: [], lockFolders: [], databases: [], uploadsFolders: [] }

  test('names no place when the settings name none, or one no server starts with', async () => {
    expect(await serverFilesOf(project, {})).toEqual(nothing)
    expect(
      await serverFilesOf(project, { SOVRIUM_DATA_DIR: '', DATABASE_URL: 'store/desk.db' })
    ).toEqual(nothing)
    expect(await serverFilesOf(project, { DATABASE_URL: 'postgres://localhost/desk' })).toEqual(
      nothing
    )
  })

  test('counts a relative value from the project and from the folder of the command', async () => {
    const files = await serverFilesOf(project, {
      SOVRIUM_DATA_DIR: 'var/data',
      SOVRIUM_LOCK_DIR: '/run/atelier',
      DATABASE_URL: 'file:./store/desk.db',
      STORAGE_LOCAL_DIRECTORY: './public/uploads',
    })
    expect(files).toEqual({
      uploadsFolders: [join(project, 'public', 'uploads'), resolve('public/uploads')],
      dataFolders: [join(project, 'var', 'data'), resolve('var/data')],
      lockFolders: [resolve('/run/atelier')],
      databases: [join(project, 'store', 'desk.db'), resolve('store/desk.db')],
    })
  })

  test('reads each environment file the folder already holds, variables filled in', async () => {
    await writeFile(join(project, '.env'), 'PLACE=desk\nDATABASE_URL=file:/srv/${PLACE}.db\n')
    await writeFile(join(project, '.env.production'), 'SOVRIUM_DATA_DIR="/srv/live"\n')
    await writeFile(join(project, '.env.example'), 'SOVRIUM_DATA_DIR=/srv/example\n')
    const files = await serverFilesOf(project, { SOVRIUM_DATA_DIR: '/srv/own' })
    expect(files.dataFolders).toEqual([resolve('/srv/own'), resolve('/srv/live')])
    expect(files.databases).toEqual([resolve('/srv/desk.db')])
  })
})
