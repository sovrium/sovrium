/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join, posix } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { styleDictionaryConfigSchema } from '@/domain/models/api/admin/design-system/adapter-style-dictionary'
import { exportStyleDictionary } from './style-dictionary-export'

const CONTRACT = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters/style-dictionary/5.7.0/import-contract'
)

const readSample = async (file: string): Promise<unknown> =>
  (await Bun.file(join(CONTRACT, file)).json()) as unknown

describe('exportStyleDictionary', () => {
  test('the pinned upstream config and emit sample decode with the Style Dictionary schema', async () => {
    for (const file of [
      'config.upstream.json',
      'emit-sample.config.json',
      'emit-sample.config.dark.json',
    ]) {
      const sample = await readSample(file)
      expect(() => decodeOrThrow(styleDictionaryConfigSchema)(sample), file).not.toThrow()
    }
  })

  test('writes a light and a dark config, each equal to its pinned emit sample', async () => {
    const files = exportStyleDictionary()
    expect(files.map((file) => file.path)).toEqual([
      'adapters/style-dictionary/config.json',
      'adapters/style-dictionary/config.dark.json',
    ])
    const [light, dark] = files.map((file) =>
      decodeOrThrow(styleDictionaryConfigSchema)(JSON.parse(file.content))
    )
    expect(light).toEqual(
      decodeOrThrow(styleDictionaryConfigSchema)(await readSample('emit-sample.config.json'))
    )
    expect(dark).toEqual(
      decodeOrThrow(styleDictionaryConfigSchema)(await readSample('emit-sample.config.dark.json'))
    )
  })

  test('the dark config reads only the bundle dark tokens, under the .dark selector', () => {
    const dark = exportStyleDictionary()[1]
    const config = decodeOrThrow(styleDictionaryConfigSchema)(JSON.parse(dark?.content ?? ''))
    const configDir = posix.dirname(dark?.path ?? '')
    expect(config.source.map((source) => posix.normalize(posix.join(configDir, source)))).toEqual([
      'tokens/dark.tokens.json',
    ])
    expect(config.platforms['css']?.files?.[0]?.options).toEqual({ selector: '.dark' })
  })

  test('its first source resolves to the bundle light tokens, and no source leaves the bundle', () => {
    const [file] = exportStyleDictionary()
    const config = decodeOrThrow(styleDictionaryConfigSchema)(JSON.parse(file?.content ?? ''))
    const configDir = posix.dirname(file?.path ?? '')
    const sources = config.source.map((source) => posix.normalize(posix.join(configDir, source)))
    expect(sources[0]).toBe('tokens/base.tokens.json')
    for (const source of sources) expect(source.startsWith('..'), source).toBe(false)
  })
})
