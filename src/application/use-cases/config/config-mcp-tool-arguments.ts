/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The argument schemas of the configuration tools, as a client reads them in
 * `tools/list`. The tools themselves, and why they live in this layer, are in
 * the sibling `config-mcp-tools.ts`.
 */

import type {
  ConfigToolDefinition,
  ConfigToolSuffix,
  ConfigWriteToolSuffix,
} from '@/application/use-cases/config/config-mcp-tools'

const NO_ARGUMENTS = { type: 'object', properties: {} } as const

/**
 * Where the asked part of a long answer starts. Every answer holds at most
 * 4,096 bytes; a longer list or file carries `partial`, whose `next` holds
 * this argument for the following part.
 */
const OFFSET_ARGUMENT = {
  type: 'integer',
  minimum: 0,
  description: 'From partial.next; omit for the first part.',
} as const

/** A dotted CONFIG path argument. */
const configPathArgument = (description: string) => ({ type: 'string', description }) as const

export const readToolInputSchema = (
  suffix: ConfigToolSuffix
): ConfigToolDefinition['inputSchema'] => {
  if (suffix === 'schema')
    return {
      type: 'object',
      properties: {
        path: configPathArgument(
          'Dotted config path, e.g. `tables`, `tables.fields` or `tables.fields.currency`. Omit for the top-level keys.'
        ),
        search: {
          type: 'string',
          description: 'A word to find in the config paths and their descriptions.',
        },
        offset: OFFSET_ARGUMENT,
      },
    }
  if (suffix === 'read')
    return {
      type: 'object',
      properties: {
        path: configPathArgument(
          'Dotted config path; a list entry by its name, e.g. `tables.invoices`. Omit for the whole config.'
        ),
      },
    }
  return { type: 'object', properties: { offset: OFFSET_ARGUMENT } }
}

/** `_config_write_file`'s arguments, which are the whole of bounds 2 and 6. */
const WRITE_FILE_ARGUMENTS = {
  type: 'object' as const,
  properties: {
    path: {
      type: 'string',
      description: 'The path exactly as `_config_list_files` reported it.',
    },
    content: {
      type: 'string',
      description: 'The complete new file, never a fragment.',
    },
    expectedSha: {
      type: 'string',
      description: 'The sha256 `_config_read_file` returned; refused if the file changed since.',
    },
    acknowledgeDataLoss: {
      type: 'boolean',
      description:
        'Only on the operator’s explicit agreement to lose the data in dropped columns, never on your own.',
    },
  },
  required: ['path', 'content', 'expectedSha'],
} as const

const READ_FILE_ARGUMENTS = {
  type: 'object' as const,
  properties: {
    path: {
      type: 'string',
      description: 'The path exactly as `_config_list_files` reported it.',
    },
    offset: OFFSET_ARGUMENT,
  },
  required: ['path'],
} as const

export const writeToolInputSchema = (
  suffix: ConfigWriteToolSuffix
): ConfigToolDefinition['inputSchema'] => {
  if (suffix === 'write_file') return WRITE_FILE_ARGUMENTS
  if (suffix === 'read_file') return READ_FILE_ARGUMENTS
  if (suffix === 'list_files') return { type: 'object', properties: { offset: OFFSET_ARGUMENT } }
  return NO_ARGUMENTS
}
