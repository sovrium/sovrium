/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname, join } from 'node:path'
import { Effect, Layer } from 'effect'
import {
  ConfigSiblingReader,
  ConfigSiblingReadError,
} from '@/application/ports/services/config-sibling-reader'
import { detectFormat } from '@/domain/kernel/config-parsing/format-detection'

/** The file called `name` beside a YAML config; nothing for another format, or when there is none. */
export const readBesideConfig = async (
  configPath: string,
  name: string
): Promise<{ readonly path: string; readonly text: string } | undefined> => {
  if (detectFormat(configPath) !== 'yaml') return undefined
  const path = join(dirname(configPath), name)
  if (!(await Bun.file(path).exists())) return undefined
  return { path, text: await Bun.file(path).text() }
}

/** The files beside the config an app is served from; none for an app served from no file. */
export const makeConfigSiblingReaderLive = (configPath = '') =>
  Layer.succeed(ConfigSiblingReader, {
    text: (name) =>
      Effect.tryPromise({
        try: async () => (await readBesideConfig(configPath, name))?.text,
        catch: (cause) => new ConfigSiblingReadError({ cause }),
      }).pipe(Effect.withSpan('config-sibling.read', { attributes: { 'file.name': name } })),
  })
