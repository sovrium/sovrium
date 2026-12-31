/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** A file beside the config is there and could not be read. */
export class ConfigSiblingReadError extends Data.TaggedError('ConfigSiblingReadError')<{
  readonly cause: unknown
}> {}

/**
 * Read port over the files an author keeps beside a YAML config, by name.
 *
 * Read when asked, never held: such a file is edited while the app runs, and
 * the next question goes by it as it stands. An app served from no YAML file,
 * or with no file of that name beside it, has none; that is no failure.
 */
export class ConfigSiblingReader extends Context.Service<
  ConfigSiblingReader,
  {
    readonly text: (name: string) => Effect.Effect<string | undefined, ConfigSiblingReadError>
  }
>()('ConfigSiblingReader') {}
