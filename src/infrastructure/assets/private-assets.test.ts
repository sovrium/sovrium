/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { loadPrivateAssets } from './private-assets'

const dirs: string[] = []
const project = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-private-assets-'))
  dirs.push(dir)
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      await mkdir(join(dir, path, '..'), { recursive: true })
      await writeFile(join(dir, path), content)
    })
  )
  return dir
}

afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))))

describe('loadPrivateAssets', () => {
  test('reads a declared file once, with its kind and type', async () => {
    const dir = await project({ 'templates/a.html': '<p>{{x}}</p>' })
    const outcome = await loadPrivateAssets([{ path: 'templates/a.html' }], dir)
    if (!outcome.ok) throw new Error(outcome.issues.join())
    const asset = outcome.store.get('templates/a.html')
    expect(asset?.kind).toBe('html')
    expect(asset?.contentType).toBe('text/html')
    expect(new TextDecoder().decode(asset?.bytes)).toBe('<p>{{x}}</p>')
    expect(outcome.store.realpaths.size).toBe(1)
  })

  test('reports every missing, mis-typed or escaping file together', async () => {
    const outside = await project({ 'secret.html': '<p>payroll</p>' })
    const dir = await project({ 'contract.docx': 'plain text' })
    await mkdir(join(dir, 'templates'), { recursive: true })
    await symlink(join(outside, 'secret.html'), join(dir, 'templates/shared.html'))
    const outcome = await loadPrivateAssets(
      [{ path: 'missing.html' }, { path: 'contract.docx' }, { path: 'templates/shared.html' }],
      dir
    )
    expect(outcome.ok).toBe(false)
    const issues = outcome.ok ? [] : outcome.issues
    expect(issues).toHaveLength(3)
    expect(issues[0]).toContain('missing.html')
    expect(issues[1]).toContain('docx')
    expect(issues[2]).toContain('outside the project directory')
  })

  test('refuses an asset inside the public directory, directly or through a link', async () => {
    const dir = await project({ 'public/terms.html': '<p>terms</p>', 'kept.html': '<p>kept</p>' })
    await symlink(join(dir, 'public/terms.html'), join(dir, 'linked.html'))
    const outcome = await loadPrivateAssets(
      [{ path: 'public/terms.html' }, { path: 'linked.html' }, { path: 'kept.html' }],
      dir,
      join(dir, 'public')
    )
    const issues = outcome.ok ? [] : outcome.issues
    expect(issues).toHaveLength(2)
    expect(issues[0]).toContain('public/terms.html')
    expect(issues[1]).toContain('linked.html')
    expect(issues.every((issue) => issue.includes('inside the public directory'))).toBe(true)
  })

  test('a public directory that does not exist refuses nothing', async () => {
    const dir = await project({ 'kept.html': '<p>kept</p>' })
    const outcome = await loadPrivateAssets([{ path: 'kept.html' }], dir, join(dir, 'public'))
    expect(outcome.ok).toBe(true)
  })

  test('no assets is an empty store', async () => {
    const outcome = await loadPrivateAssets(undefined, tmpdir())
    expect(outcome.ok && outcome.store.get('x')).toBe(undefined)
  })
})
