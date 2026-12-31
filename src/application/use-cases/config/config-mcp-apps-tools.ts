/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tools of `sovrium mcp --apps <file>`: one connection for all the
 * person's apps.
 *
 * The names never multiply: `sovrium_apps`, then each edit operation as
 * `sovrium_<operation>`, its argument schema the operation's own plus one
 * optional `app`. Nothing here depends on which apps are listed, so one app or
 * thirty is the same list, byte for byte, and a client never has to reload it
 * when the person makes or removes an app. No whole-file tool and no `{app}_`
 * tool is compiled here: those stay on the one-project form.
 *
 * One app's window (`--app <id>` beside the list) is served the same operations
 * under the same names, without `app` and without `sovrium_apps`.
 *
 * Both forms are what the desktop's AI tools read, and the weakest model the
 * product is designed for reads at most 4,096 bytes of tools. So each
 * operation is listed compact: its description, the names of its arguments
 * with their JSON type (a text takes none), and which are required. What each
 * argument means is in the manual and the shipped skill, never restated here;
 * the operation still checks every argument against its whole schema.
 *
 * Transport-agnostic and free of I/O, like its sibling `config-mcp-tools.ts`;
 * the stdio verb (`src/cli/commands/mcp-apps.ts`) reads the list and runs the
 * operations.
 */

import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import { typedSchema } from './config-mcp-argument-types'
import {
  compactAnnotations,
  compactSchema,
  listEditOperations,
  type ConfigToolDefinition,
} from './config-mcp-tools'

/** The prefix every tool of this form carries, whatever the apps are called. */
const APPS_FORM_PREFIX = 'sovrium_'

/** The tool listing the apps this connection reaches. */
export const APPS_TOOL_NAME = `${APPS_FORM_PREFIX}apps`

const annotationsFor = (readOnly: boolean): ConfigToolDefinition['annotations'] => ({
  readOnlyHint: readOnly,
  destructiveHint: false,
  idempotentHint: readOnly,
  openWorldHint: false,
})

const APPS_TOOL: ConfigToolDefinition = {
  name: APPS_TOOL_NAME,
  description:
    "List the person's apps this connection reaches, as { apps: [{ id, name, folder, reachable }] }; a long list comes in parts: follow partial.next. Name one in an operation's app argument.",
  inputSchema: { type: 'object', properties: { offset: { type: 'integer', minimum: 0 } } },
  annotations: annotationsFor(true),
}

/**
 * The edit operations as `sovrium_<operation>`: with an `app` argument in the
 * several-apps form, without one in a window's form, where the app is fixed.
 */
const compileOperationTools = (
  withApp: boolean,
  shorten = compactSchema
): ReadonlyArray<ConfigToolDefinition> =>
  listEditOperations().map((listing, index) => {
    const compact = shorten(listing.inputSchema)
    return {
      name: `${APPS_FORM_PREFIX}${listing.name}`,
      description: listing.description,
      inputSchema: withApp
        ? { ...compact, properties: { ...compact.properties, app: {} } }
        : compact,
      annotations: compactAnnotations(CORE_EDIT_OPERATIONS[index]?.readOnly === true),
    }
  })

/**
 * The tool list of the several-apps form: `sovrium_apps` alone without the
 * write opt-in, and every operation beside it with it.
 */
export const compileAppsFormTools = (options: {
  readonly writeEnabled: boolean
}): ReadonlyArray<ConfigToolDefinition> => [
  APPS_TOOL,
  ...(options.writeEnabled ? compileOperationTools(true) : []),
]

/**
 * The tool list of one app's window (`--apps <file> --app <id>`): the
 * operations alone, with no `app` argument and no `sovrium_apps`, so a chat
 * about one app has no app to choose. Nothing without the write opt-in.
 */
export const compileWindowFormTools = (options: {
  readonly writeEnabled: boolean
}): ReadonlyArray<ConfigToolDefinition> =>
  options.writeEnabled ? compileOperationTools(false) : []

/** The edit operation a `sovrium_<operation>` tool serves, or `undefined` for any other name. */
export const appsFormOperationNamed = (served: string): string | undefined =>
  CORE_EDIT_OPERATIONS.map((operation) => operation.name).find(
    (name) => `${APPS_FORM_PREFIX}${name}` === served
  )

/**
 * A window's operations as the desktop's own assistant is sent them: those of
 * {@link compileWindowFormTools}, every argument with its type. A client's own
 * list stays shorter, since it is read beside the tools of every other server.
 */
export const compileAssistantTools = (): ReadonlyArray<ConfigToolDefinition> =>
  compileOperationTools(false, typedSchema)
