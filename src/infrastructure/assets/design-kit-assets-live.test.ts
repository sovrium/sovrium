/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { DesignKitAssets } from '@/application/ports/services/design-kit-assets'
import { makeDesignKitAssetsLive } from './design-kit-assets-live'

const scratch = { root: '' }

beforeAll(async () => {
  scratch.root = await mkdtemp(join(tmpdir(), 'sovrium-design-kit-assets-'))
  const publicDir = join(scratch.root, 'public')
  await mkdir(join(publicDir, 'fonts'), { recursive: true })
  await writeFile(join(publicDir, 'fonts', 'brand.css'), '@font-face{}')
  await writeFile(join(scratch.root, 'secret.txt'), 'outside the public directory')
  await symlink(join(scratch.root, 'secret.txt'), join(publicDir, 'linked.txt'))
  await symlink(scratch.root, join(publicDir, 'up'))
})

afterAll(async () => {
  await rm(scratch.root, { recursive: true, force: true })
})

const fileAt = (path: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const assets = yield* DesignKitAssets
      return yield* assets.publicFile(path)
    }).pipe(Effect.provide(makeDesignKitAssetsLive(join(scratch.root, 'public'))))
  )

describe('a public file the design-system bundle reads', () => {
  test('is read when a root-relative path names it inside the public directory', async () => {
    const file = await fileAt('/fonts/brand.css')
    expect(Option.map(file, (found) => found.fileName)).toEqual(Option.some('brand.css'))
  })

  test.each([
    ['a path climbing out with ..', '/../secret.txt'],
    ['a path climbing out from a subdirectory', '/fonts/../../secret.txt'],
    ['a symbolic link to a file outside', '/linked.txt'],
    ['a path through a symbolic link to a directory outside', '/up/secret.txt'],
    ['a relative path', 'fonts/brand.css'],
    ['another host', '//example.com/fonts/brand.css'],
    ['the public directory itself', '/'],
  ])('is refused for %s', async (_, path) => {
    expect(Option.isNone(await fileAt(path))).toBe(true)
  })
})
