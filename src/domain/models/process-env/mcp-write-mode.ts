/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema, SchemaGetter } from 'effect'

/**
 * `MCP_CONFIG_WRITE`: off by default; a true value (`1`, `true`, `TRUE`) or
 * `files` switches the stdio config writes on. `files` also keeps the
 * whole-file config tools in the list beside the edit operations once the
 * default list serves the operations alone; a true value is told so.
 */

/** The `MCP_CONFIG_WRITE` value that keeps the whole-file config tools listed. */
export const MCP_CONFIG_WRITE_FILES = 'files'

/** The values that switch the config writes on. */
const ON_VALUES: ReadonlySet<string> = new Set(['true', 'TRUE', '1', MCP_CONFIG_WRITE_FILES])

/** Whether `value`, as `MCP_CONFIG_WRITE` holds it, switches the config writes on. */
export const configWriteIsOn = (value: string | undefined): boolean => ON_VALUES.has(value ?? '')

/** `MCP_CONFIG_WRITE` as the schema decodes it: a boolean, or `files`, which reads as on. */
export const ConfigWriteFromString = Schema.Literals([
  'true',
  'false',
  'TRUE',
  'FALSE',
  '1',
  '0',
  MCP_CONFIG_WRITE_FILES,
]).pipe(
  Schema.decodeTo(Schema.Boolean, {
    decode: SchemaGetter.transform((value: string) => configWriteIsOn(value)),
    encode: SchemaGetter.transform((on: boolean) => (on ? ('true' as const) : ('false' as const))),
  })
)

/**
 * What `sovrium mcp` says once the writes are on: which value turned them on,
 * and, for a true value rather than `files`, that the whole-file tools leave
 * the default list in the next release and how to keep them.
 */
export const writeModeLines = (value: string | undefined): readonly string[] => [
  `[mcp] config write tools ENABLED (MCP_CONFIG_WRITE=${value ?? ''}).`,
  ...(value === MCP_CONFIG_WRITE_FILES
    ? []
    : [
        '[mcp] The whole-file config tools (config_read_file, config_write_file and the others) ' +
          'leave the default list in the next release, which serves the edit operations alone. ' +
          `Set MCP_CONFIG_WRITE=${MCP_CONFIG_WRITE_FILES} to keep them listed.`,
      ]),
]
