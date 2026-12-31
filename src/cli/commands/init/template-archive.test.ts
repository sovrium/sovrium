/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NO_SERVER_PLACES } from '@/domain/kernel/identity/left-out-path'
import { readTemplateArchive } from './template-archive'

interface Header {
  readonly path: string
  readonly text?: string
  /** The tar type flag: `0` a file, `1` a hard link, `2` a symbolic link, `5` a directory. */
  readonly flag?: string
  readonly target?: string
  readonly mode?: number
}

const BLOCK = 512

/** One ustar record: the header with its checksum, then the bytes, padded. */
const record = ({ path, text = '', flag = '0', target = '', mode = 0o644 }: Header): Buffer => {
  const body = Buffer.from(text)
  const header = Buffer.alloc(BLOCK)
  header.write(path, 0)
  header.write(`${mode.toString(8).padStart(7, '0')}\0`, 100)
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write(' '.repeat(8), 148)
  header.write(flag, 156)
  header.write(target, 157)
  header.write('ustar\x0000', 257)
  const sum = header.reduce((total, byte) => total + byte, 0)
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return Buffer.concat([header, body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK)])
}

const archiveOf = (headers: readonly Header[]): Uint8Array<ArrayBuffer> =>
  Bun.gzipSync(new Uint8Array(Buffer.concat([...headers.map(record), Buffer.alloc(2 * BLOCK)])))

const noPlaces = async () => NO_SERVER_PLACES

const read = async (headers: readonly Header[], dataFolders: readonly string[] = []) => {
  const archive = await readTemplateArchive(archiveOf(headers), async () => ({
    ...NO_SERVER_PLACES,
    dataFolders,
  }))
  if (!archive.ok) throw new Error(archive.reason)
  return {
    files: archive.files.map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)]),
    leftOut: archive.leftOut,
  }
}

describe('readTemplateArchive', () => {
  test('gives the regular files, the folder of the repository dropped', async () => {
    expect(
      await read([
        { path: 'desk-abc/', flag: '5' },
        { path: 'desk-abc/app.yaml', text: 'name: desk\n' },
        { path: 'desk-abc/docs/', flag: '5' },
        { path: 'desk-abc/docs/guide.md', text: '# Desk\n' },
      ])
    ).toEqual({
      files: [
        ['app.yaml', 'name: desk\n'],
        ['docs/guide.md', '# Desk\n'],
      ],
      leftOut: [],
    })
  })

  test('names links, data directories and environment files, by the name each has', async () => {
    const { files, leftOut } = await read(
      [
        { path: 'desk/app.yaml', text: 'name: desk\n' },
        { path: 'desk/latest', flag: '2', target: '/etc/hosts' },
        { path: 'desk/copy.yaml', flag: '1', target: 'desk/app.yaml' },
        { path: 'desk/.env', flag: '2', target: '../secrets' },
        { path: 'desk/shop/.Sovrium/database.db', text: 'data' },
        { path: 'desk/.sovrium', flag: '2', target: '/srv/data' },
        { path: 'desk/var/lock', text: 'data' },
      ],
      ['var']
    )
    expect(files).toEqual([['app.yaml', 'name: desk\n']])
    expect(leftOut).toEqual([
      { kind: 'environment-file', path: '.env' },
      { kind: 'data-directory', path: 'shop/.Sovrium' },
      { kind: 'data-directory', path: '.sovrium' },
      { kind: 'data-directory', path: 'var/lock' },
      { kind: 'link', path: 'latest' },
      { kind: 'link', path: 'copy.yaml' },
    ])
  })

  test('names git folders, and drops the attributes macOS packs beside a file silently', async () => {
    expect(
      await read([
        { path: '._desk', text: 'attributes' },
        { path: 'desk/', flag: '5' },
        { path: 'desk/._app.yaml', text: 'attributes' },
        { path: 'desk/app.yaml', text: 'name: desk\n' },
        { path: 'desk/._alone', text: 'kept' },
        { path: 'desk/.git/config', text: 'git' },
        { path: 'desk/vendor/.GIT/hooks/x', text: 'git' },
        { path: 'desk/.gitignore', text: 'dist/\n' },
      ])
    ).toEqual({
      files: [
        ['app.yaml', 'name: desk\n'],
        ['._alone', 'kept'],
        ['.gitignore', 'dist/\n'],
      ],
      leftOut: [
        { kind: 'version-control', path: '.git' },
        { kind: 'version-control', path: 'vendor/.GIT' },
      ],
    })
  })

  test('refuses a path that leaves the template, shown with its control characters visible', async () => {
    for (const path of ['desk/../../up', '/abs/app.yaml', 'desk/..\\..\\up', 'C:/app.yaml']) {
      expect((await readTemplateArchive(archiveOf([{ path }]), noPlaces)).ok, path).toBe(false)
    }
    const refused = await readTemplateArchive(archiveOf([{ path: 'desk/../a\u001b[2K' }]), noPlaces)
    expect(refused).toEqual({
      ok: false,
      reason: 'the archive holds a path outside the template: desk/../a\\x1b[2K',
    })
  })

  test('refuses an archive with no folder', async () => {
    const refused = await readTemplateArchive(archiveOf([{ path: 'app.yaml' }]), noPlaces)
    expect(refused.ok).toBe(false)
  })

  test('refuses a file and a folder of one name, the folder empty or not', async () => {
    const withFiles = [{ path: 'desk/a\nb' }, { path: 'desk/a\nb/2026.md' }]
    const emptyFolder = [{ path: 'desk/docs/a\nb/', flag: '5' }, { path: 'desk/docs/a\nb' }]
    expect(await readTemplateArchive(archiveOf(withFiles), noPlaces)).toEqual({
      ok: false,
      reason: 'the archive holds a file and a folder of one name: a\\x0ab',
    })
    expect(await readTemplateArchive(archiveOf(emptyFolder), noPlaces)).toEqual({
      ok: false,
      reason: 'the archive holds a file and a folder of one name: docs/a\\x0ab',
    })
  })

  test('two names only a letter case tells apart are for the disk to judge', async () => {
    const { files } = await read([{ path: 'desk/Readme' }, { path: 'desk/readme/a.md' }])
    expect(files.map(([path]) => path)).toEqual(['Readme', 'readme/a.md'])
  })
})
