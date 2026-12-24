/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The configuration tools, and the dispatcher both transports share.
 *
 * ─── WHY THIS LIVES IN THE APPLICATION LAYER ────────────────────────────────
 *
 * The companion user stories name `src/presentation/api/mcp/config-tools.ts`
 * as the shared compiler, and that placement cannot hold: `src/cli/**` may not
 * import `src/presentation/**` at all (`CLI_ALLOWLIST` in
 * `[internal ref]` omits the whole tree, deliberately). A module
 * BOTH a Hono route and a CLI verb may reach has exactly one home, and this is
 * it — every use-case is on the `to:` list of both elements.
 *
 * What lives here is therefore the transport-agnostic half: the tool
 * DEFINITIONS, the dotted-path narrowing of the JSON Schema document, and the
 * `tools/call` dispatch (the last two in the sibling `config-mcp-tool-call.ts`,
 * the walk itself in the domain). What does NOT live here is any I/O — a use-case may
 * reach neither `infrastructure-config` (the `$ref` loader) nor
 * `infrastructure-server` (the status file), so the three reads arrive through
 * the injected {@link ConfigToolsProvider}. Each transport supplies its own:
 * the stdio verb reads the DISK, the HTTP mount reflects the BOOTED instance.
 * That split is the two stories' own, not an implementation shortcut — see
 * `[internal ref]`.
 *
 * ─── THE WRITE HALF, AND WHERE IT STOPS ─────────────────────────────────────
 *
 * [internal ref] amendment A8 authorises the four reads as surface 9 and
 * `config_list_files` / `config_read_file` / `config_write_file` /
 * `config_undo` as surface 10 — the first surface in that ADR's history that
 * can change what the instance runs. Four things keep that tolerable, and three
 * of them are enforced HERE by omission:
 *
 * - {@link compileConfigTools} emits the write four only when its caller asks,
 *   and the HTTP mount never does. An HTTP-served instance therefore registers
 *   no write tool, so there is no endpoint to reach (A8 bound 2).
 * - {@link isConfigToolName} widens the same way, so a write name arriving on a
 *   transport that did not compile it is an unknown tool rather than a call.
 * - {@link handleConfigToolCall} refuses every write suffix when the provider
 *   supplies no {@link ConfigWriteOperations}, which is the state every existing
 *   caller is in.
 *
 * The fourth is the whole of the eight-bound pipeline, and it is deliberately
 * NOT here: every step of it opens a file, a graph or a database, and this layer
 * may do none of those. It arrives injected, from `src/cli/commands/mcp.ts`.
 *
 * @see [internal ref] (A8)
 */

import {
  readToolInputSchema,
  writeToolInputSchema,
} from '@/application/use-cases/config/config-mcp-tool-arguments'
import { toJsonSchemaDocument } from '@/domain/kernel/config-parsing/json-schema-document'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config'
import { servedEngineToolName } from '@/domain/models/app/auth/mcp-tool-name-service'

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

/**
 * The four suffixes, fixed by A8.
 *
 * Static — derived from `app.name` alone and never from `app.tables[]` — so
 * every instance publishes exactly these four and no configuration can add,
 * remove or rename one.
 */
export const CONFIG_TOOL_SUFFIXES = ['read', 'validate', 'schema', 'status'] as const

export type ConfigToolSuffix = (typeof CONFIG_TOOL_SUFFIXES)[number]

/**
 * The four write suffixes, fixed by A8 surface 10.
 *
 * Static for the same reason the reads are: derived from `app.name` alone, so
 * no configuration can add, remove or rename one. A8 writes them bare
 * (`config_list_files`) exactly as it writes `config_read` bare for surface 9;
 * the `{appName}_` prefix is the convention every compiled tool carries, not a
 * widening.
 */
export const CONFIG_WRITE_TOOL_SUFFIXES = ['list_files', 'read_file', 'write_file', 'undo'] as const

export type ConfigWriteToolSuffix = (typeof CONFIG_WRITE_TOOL_SUFFIXES)[number]

/**
 * The wire shape of one compiled tool.
 *
 * Structurally identical to `CompiledTool` in
 * `src/presentation/api/mcp/tool-compiler.ts` rather than imported from it —
 * an application module may not name a presentation type, and the HTTP mount
 * spreads these into its own catalog where structural assignability does the
 * rest.
 */
export interface ConfigToolDefinition {
  readonly name: string
  readonly description: string
  readonly inputSchema: {
    readonly type: 'object'
    readonly properties: Record<string, unknown>
    readonly required?: ReadonlyArray<string>
    readonly additionalProperties?: boolean
    readonly $defs?: Record<string, unknown>
  }
  /** MCP's hints, each optional: a compact form names only the one that matters. */
  readonly annotations: {
    readonly readOnlyHint?: boolean
    readonly destructiveHint?: boolean
    readonly idempotentHint?: boolean
    readonly openWorldHint?: boolean
  }
}

/** Every surface-9 config tool is a read: the same four bits on all four. */
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const

/**
 * What the two WRITERS declare, and it is the honest reading rather than the
 * flattering one.
 *
 * `destructiveHint: true` on both, because overwriting a file is a destructive
 * update of that file whatever the tool then refuses to do to a table — and
 * `_config_undo` overwrites several at once. A client that asks the human before
 * running a destructive tool is behaving correctly here; understating this to
 * win an auto-approve is the one thing these annotations must not do.
 */
const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const

const TOOL_DESCRIPTIONS: Readonly<Record<ConfigToolSuffix, string>> = {
  read: "Read this instance's configuration, with declared secrets redacted. Returns { config, files, configHash }. A config too large for one answer comes as an index of its keys: ask with `path` (`tables`, then `tables.invoices`).",
  validate:
    "Validate this instance's configuration and report every finding in `sovrium validate --json` vocabulary. Returns { valid, findings, notices }; an invalid config is a normal result, not an error.",
  schema:
    'The JSON Schema of the config file, by dotted CONFIG path. No path lists the top-level keys; `tables.fields` lists the field types and `tables.fields.currency` answers one. `search` finds the paths holding a word.',
  status:
    'Report what this instance is doing now, from the status file a running server publishes. Returns the status document, or { "state": "not-running" } when nothing is running.',
}

/** The fully-qualified name of one config tool. */
export const configToolName = (
  appName: string,
  suffix: ConfigToolSuffix | ConfigWriteToolSuffix
): string => `${appName}_config_${suffix}`

/**
 * The name a client is SHOWN for one config tool, on every transport: the same
 * rule as every other MCP tool (`servedEngineToolName`), so an app named
 * `@acme/crm` serves `acme_crm_config_status`.
 */
export const servedConfigToolName = (
  appName: string,
  suffix: ConfigToolSuffix | ConfigWriteToolSuffix
): string => servedEngineToolName(configToolName(appName, suffix))

/** `tools` under the names a client is shown for them. */
export const asServedConfigTools = (
  tools: ReadonlyArray<ConfigToolDefinition>
): ReadonlyArray<ConfigToolDefinition> =>
  tools.map((tool) => ({ ...tool, name: servedEngineToolName(tool.name) }))

/**
 * The full name of the config tool a client called `served`, or `undefined`
 * when it names none of this app's tools. Takes the same `writeEnabled` as
 * {@link compileConfigTools}.
 */
export const configToolNamedAs = (
  appName: string,
  served: string,
  options: ConfigToolCompileOptions = {}
): string | undefined =>
  [...CONFIG_TOOL_SUFFIXES, ...(options.writeEnabled === true ? CONFIG_WRITE_TOOL_SUFFIXES : [])]
    .map((suffix) => configToolName(appName, suffix))
    .find((full) => servedEngineToolName(full) === served)

/**
 * The write tools' descriptions.
 *
 * Each one states the bound its caller has to satisfy, because an AI reads this
 * and nothing else before its first call: a caller that was never told about
 * `expectedSha` cannot supply one, and a caller that does not know the tools
 * move WHOLE FILE BYTES will send a fragment and destroy the rest of the file.
 */
const WRITE_TOOL_DESCRIPTIONS: Readonly<Record<ConfigWriteToolSuffix, string>> = {
  list_files:
    'List the config files: the root and each `$ref` partial, paths relative to the project, each with the sha256 a write carries as `expectedSha`. Read this first.',
  read_file: 'Read one config file verbatim, with its sha256. Send the whole edited file back.',
  write_file:
    'Replace one config file with `content`, the WHOLE file. Refused, nothing written, if the file changed since `expectedSha` or the app it makes is invalid.',
  undo: 'Restore the most recent config snapshot that differs from the files now: the way back from an edit the operator did not want.',
}

/** The two readers of surface 10 are reads; the two writers are not. */
const isWriteToolReadOnly = (suffix: ConfigWriteToolSuffix): boolean =>
  suffix === 'list_files' || suffix === 'read_file'

/**
 * Compile the four write tools for one app name.
 *
 * Called only where A8 authorises them: `sovrium mcp`, with `MCP_CONFIG_WRITE`
 * set AND a project directory somebody named on purpose. Every other caller of
 * {@link compileConfigTools} leaves `writeEnabled` unset and gets surface 9
 * alone.
 */
const compileConfigWriteTools = (appName: string): ReadonlyArray<ConfigToolDefinition> =>
  CONFIG_WRITE_TOOL_SUFFIXES.map((suffix) => ({
    name: configToolName(appName, suffix),
    description: WRITE_TOOL_DESCRIPTIONS[suffix],
    inputSchema: writeToolInputSchema(suffix),
    annotations: isWriteToolReadOnly(suffix) ? READ_ONLY_ANNOTATIONS : WRITE_ANNOTATIONS,
  }))

/**
 * Compile the four tools for one app name.
 *
 * `_config_schema` is the only one taking an argument, and it takes a dotted
 * CONFIG path rather than a JSON pointer: `tables.fields`, not
 * `/properties/tables/items/properties/fields`. The dotted form is the
 * vocabulary the config author already writes and the one `ConfigFinding.path`
 * speaks; a pointer would make the caller learn the schema document's own
 * internal shape in order to ask a question about their config.
 */
export const compileConfigTools = (
  appName: string,
  options: ConfigToolCompileOptions = {}
): ReadonlyArray<ConfigToolDefinition> => [
  ...CONFIG_TOOL_SUFFIXES.map((suffix) => ({
    name: configToolName(appName, suffix),
    description: TOOL_DESCRIPTIONS[suffix],
    inputSchema: readToolInputSchema(suffix),
    annotations: READ_ONLY_ANNOTATIONS,
  })),
  ...(options.writeEnabled === true ? compileConfigWriteTools(appName) : []),
  ...(options.writeEnabled === true ? compileEditOperationTools(appName) : []),
]

/** One edit operation as a client reads it: `sovrium op --list` and the tool list alike. */
export type EditOperationListing = Pick<ConfigToolDefinition, 'description' | 'inputSchema'> & {
  readonly name: string
}

/** The length bounds of text, which the listing leaves out. */
const TEXT_BOUNDS: ReadonlySet<string> = new Set(['minLength', 'maxLength'])

/**
 * A JSON Schema fragment without the length bounds of its text. The decoder
 * still refuses a name that is too long, with its own sentence; the bytes a
 * model reads go to the words instead.
 */
const withoutTextBounds = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(withoutTextBounds)
  if (typeof node !== 'object' || node === null) return node
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !TEXT_BOUNDS.has(key))
      .map(([key, value]) => [key, withoutTextBounds(value)])
  )
}

/**
 * The edit operations, each with the JSON Schema generated from its argument
 * struct (every object closed, text without length bounds): the one listing
 * both doors serve, so a model reads the same words over stdio and on the
 * command line.
 */
export const listEditOperations = (): ReadonlyArray<EditOperationListing> =>
  CORE_EDIT_OPERATIONS.map((operation) => {
    const document = toJsonSchemaDocument(operation.arguments, { onExcessProperty: 'error' })
    const definitions = document.definitions as Record<string, unknown>
    return {
      name: operation.name,
      description: operation.description,
      inputSchema: withoutTextBounds({
        ...(document.schema as ConfigToolDefinition['inputSchema']),
        ...(Object.keys(definitions).length > 0 ? { $defs: definitions } : {}),
      }) as ConfigToolDefinition['inputSchema'],
    }
  })

/** The full name of the tool serving one edit operation: `{app}_{operation}`. */
const editOperationToolName = (appName: string, operation: string): string =>
  `${appName}_${operation}`

/** The one hint an operation carries in a list: a reader says so; a writer destroys nothing. */
export const compactAnnotations = (readOnly: boolean): ConfigToolDefinition['annotations'] =>
  readOnly ? { readOnlyHint: true } : { destructiveHint: false }

/** The JSON types a model would get wrong as text: a number or a yes-no. */
const SCALAR_TYPES: ReadonlySet<string> = new Set(['integer', 'number', 'boolean'])

/**
 * An argument listed compact: its JSON type when it is a number or a yes-no,
 * nothing otherwise. A list or a group is described by the manual, and the
 * operation checks it against its whole schema.
 */
const compactArgument = (schema: unknown): Readonly<Record<string, unknown>> => {
  const type = (schema as { readonly type?: unknown } | undefined)?.type
  return typeof type === 'string' && SCALAR_TYPES.has(type) ? { type } : {}
}

/** An operation's argument schema listed compact: names, JSON types and the required ones. */
export const compactSchema = (
  schema: ConfigToolDefinition['inputSchema']
): ConfigToolDefinition['inputSchema'] => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(schema.properties).map(([name, argument]) => [name, compactArgument(argument)])
  ),
  ...(schema.required === undefined || schema.required.length === 0
    ? {}
    : { required: schema.required }),
})

/**
 * The operations as tools, listed compact as in every MCP form: a model reads
 * the list on every turn, so it gets the names, the description and which
 * arguments are required; the whole closed schema stays in `sovrium op --list`,
 * and every call is still checked against it.
 */
const compileEditOperationTools = (appName: string): ReadonlyArray<ConfigToolDefinition> =>
  listEditOperations().map((listing, index) => ({
    name: editOperationToolName(appName, listing.name),
    description: listing.description,
    inputSchema: compactSchema(listing.inputSchema),
    annotations: compactAnnotations(CORE_EDIT_OPERATIONS[index]?.readOnly === true),
  }))

/** The edit operation a client called by its served name, or `undefined` for any other tool. */
export const editOperationNamedAs = (appName: string, served: string): string | undefined =>
  CORE_EDIT_OPERATIONS.map((operation) => operation.name).find(
    (name) => servedEngineToolName(editOperationToolName(appName, name)) === served
  )

/** What a transport may ask {@link compileConfigTools} for beyond surface 9. */
export interface ConfigToolCompileOptions {
  /**
   * Emit A8 surface 10 as well.
   *
   * Absent or `false` everywhere but the stdio verb, and that default is the
   * enforcement: a transport that has not opted in has no write path, because
   * the tools it never compiled are tools it cannot be asked to run.
   */
  readonly writeEnabled?: boolean | undefined
}

/**
 * Whether `toolName` is one of this app's config tools.
 *
 * Takes the same `writeEnabled` as {@link compileConfigTools} and for the same
 * reason: the two must agree, or a name the mount never published would still
 * route into the dispatcher below. Leave it unset and only surface 9 matches.
 */
export const isConfigToolName = (
  appName: string,
  toolName: string,
  options: ConfigToolCompileOptions = {}
): boolean =>
  CONFIG_TOOL_SUFFIXES.some((suffix) => configToolName(appName, suffix) === toolName) ||
  (options.writeEnabled === true &&
    CONFIG_WRITE_TOOL_SUFFIXES.some((suffix) => configToolName(appName, suffix) === toolName))

/**
 * The user-defined table whose tools would collide with a config tool, if any.
 *
 * `{app}_config_read` is also what a table called `config` compiles to
 * (`{app}_{table}_{op}`). Two tools cannot answer to one name: whichever
 * resolver runs first wins and the other is unreachable — silently, with the
 * loser being either the operator's own data tool or the surface A8 authorised.
 * The reserved-prefix cross-validator already refuses `auth_*` / `system_*`
 * table names for exactly this reason; here the collision is on an exact name
 * rather than a prefix, so it is caught where the app name and the table names
 * are both in hand.
 */
export const findConfigToolTableCollision = (
  tableNames: ReadonlyArray<string>
): string | undefined => tableNames.find((name) => name.toLowerCase() === 'config')
