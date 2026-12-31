/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Agent Tool Parity: the edit operations of ADR-092 D4 are ONE set, offered
 * three ways, and the three must not drift apart:
 *
 *   1. the operations table, the single source of names, descriptions and
 *      argument schemas (`src/domain/models/api/config/edit-operations.ts`,
 *      export `EDIT_OPERATIONS`, or `CORE_EDIT_OPERATIONS`);
 *   2. the stdio MCP tool list, compiled by `compileConfigTools` with write on:
 *      each operation served as `{app}_{name}`, and no tool that is neither a
 *      config tool nor an operation;
 *   3. the `sovrium op <name>` verb (`src/cli/commands/op.ts` or
 *      `src/cli/commands/op/`), which must take its verbs FROM the table (it
 *      imports the table's module), so its verb set is the table by
 *      construction.
 *
 * And for each served operation, the tool's `inputSchema.properties` keys are
 * exactly the fields of the operation's Effect Schema struct: the argument
 * shape has one source (ADR-092 D4: "no hand-written JSON Schema for an
 * operation exists").
 *
 * ENFORCING, no baseline and no ignore list. Every finding fails the run; so
 * does a broken instrument (the config tool compiler returning fewer tools
 * than it must, or a flipped canary). Contract: the `Agent Tool Parity`
 * paragraph of `docs/architecture/quality-gates.md`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import {
  CONFIG_TOOL_SUFFIXES,
  CONFIG_WRITE_TOOL_SUFFIXES,
  compileConfigTools,
} from '@/application/use-cases/config/config-mcp-tools'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { moduleReferencesIn, parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-agent-tool-parity'

/** Where the table is expected, repository-relative. */
export const OPERATIONS_MODULE = 'src/domain/models/api/config/edit-operations.ts'
/** The table's export, the full set first. */
const TABLE_EXPORTS = ['EDIT_OPERATIONS', 'CORE_EDIT_OPERATIONS'] as const
/** Where the `sovrium op` verb is expected. */
export const OP_COMMAND_FILE = 'src/cli/commands/op.ts'
const OP_COMMAND_DIR = 'src/cli/commands/op'
/** The app name tools are compiled under; any name works, the prefix is stripped. */
const SAMPLE_APP = 'app'

// =============================================================================
// The comparison (pure; the canaries run through it)
// =============================================================================

/** One operation, reduced to what the comparison needs. */
export interface OperationRow {
  readonly name: string
  /** The struct's field names, or `undefined` when `arguments` is not an Effect Schema struct. */
  readonly argumentKeys: ReadonlyArray<string> | undefined
}

/** One served MCP tool, reduced likewise. */
export interface ServedTool {
  readonly name: string
  readonly propertyKeys: ReadonlyArray<string>
}

export interface ParityInput {
  /** `undefined` when the table does not exist on this tree. */
  readonly operations: ReadonlyArray<OperationRow> | undefined
  readonly tools: ReadonlyArray<ServedTool>
  /** The config tool names (read and write), which are not operations. */
  readonly configToolNames: ReadonlySet<string>
  readonly appName: string
  /** `undefined` when no `sovrium op` verb exists; else whether it imports the table's module. */
  readonly opCommandImportsTable: boolean | undefined
}

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && [...a].sort().every((key, i) => key === [...b].sort()[i])

/** Every finding, in words a reader can act on. Empty means the three sets are one. */
export const parityFindings = (input: ParityInput): ReadonlyArray<string> => {
  if (input.operations === undefined) {
    return [`no operations table: expected ${TABLE_EXPORTS.join(' or ')} in ${OPERATIONS_MODULE}`]
  }
  const findings: string[] = []
  const prefix = `${input.appName}_`
  const served = new Map(input.tools.map((tool) => [tool.name, tool]))
  const names = input.operations.map((op) => op.name)

  for (const name of names.filter((n, i) => names.indexOf(n) !== i)) {
    findings.push(`operation "${name}" is listed twice in the table`)
  }
  for (const op of input.operations) {
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u.test(op.name)) {
      findings.push(`operation "${op.name}" is not snake_case`)
    }
    if (op.argumentKeys === undefined) {
      findings.push(`operation "${op.name}": its arguments are not an Effect Schema struct`)
    }
    const tool = served.get(`${prefix}${op.name}`)
    if (tool === undefined) {
      findings.push(`operation "${op.name}" is not served as the MCP tool ${prefix}${op.name}`)
    } else if (op.argumentKeys !== undefined && !sameKeys(op.argumentKeys, tool.propertyKeys)) {
      findings.push(
        `operation "${op.name}": the tool's inputSchema properties [${tool.propertyKeys.join(', ')}] are not its schema's fields [${op.argumentKeys.join(', ')}]`
      )
    }
  }
  const operationTools = new Set(names.map((name) => `${prefix}${name}`))
  for (const tool of input.tools) {
    if (!input.configToolNames.has(tool.name) && !operationTools.has(tool.name)) {
      findings.push(`the MCP tool ${tool.name} is neither a config tool nor an operation`)
    }
  }
  if (input.opCommandImportsTable === undefined) {
    findings.push(`no \`sovrium op\` verb: expected ${OP_COMMAND_FILE} or ${OP_COMMAND_DIR}/`)
  } else if (!input.opCommandImportsTable) {
    findings.push(
      `the \`sovrium op\` verb does not import ${OPERATIONS_MODULE}, so its verbs are a second list`
    )
  }
  return findings
}

// =============================================================================
// Canaries
// =============================================================================

const CONFIG_NAMES = new Set(['app_config_read'])
const PARITY: ParityInput = {
  operations: [{ name: 'add_field', argumentKeys: ['entity', 'field'] }],
  tools: [
    { name: 'app_config_read', propertyKeys: [] },
    { name: 'app_add_field', propertyKeys: ['field', 'entity'] },
  ],
  configToolNames: CONFIG_NAMES,
  appName: 'app',
  opCommandImportsTable: true,
}

export const CANARIES: readonly Canary<ParityInput>[] = [
  {
    name: 'one operation, served with the same keys, verb importing the table',
    input: PARITY,
    expect: 'silent',
    why: 'the comparison flags a tree in parity, so every finding it prints is noise.',
  },
  {
    name: 'an operation the MCP list does not serve',
    input: { ...PARITY, tools: PARITY.tools.slice(0, 1) },
    expect: 'flag',
    why: 'an operation missing from tools/list is invisible to every outside AI client and the check no longer sees it.',
  },
  {
    name: 'an MCP tool that is no operation and no config tool',
    input: { ...PARITY, tools: [...PARITY.tools, { name: 'app_add_thing', propertyKeys: [] }] },
    expect: 'flag',
    why: 'a hand-added tool outside the table would go unseen: a second list.',
  },
  {
    name: 'served properties differ from the schema fields',
    input: {
      ...PARITY,
      tools: [
        PARITY.tools[0] ?? { name: '', propertyKeys: [] },
        { name: 'app_add_field', propertyKeys: ['entity'] },
      ],
    },
    expect: 'flag',
    why: 'a hand-written inputSchema that drifted from the Effect Schema would pass.',
  },
  {
    name: 'a verb that keeps its own list',
    input: { ...PARITY, opCommandImportsTable: false },
    expect: 'flag',
    why: 'the `sovrium op` verb could list operations the MCP does not serve.',
  },
]

// =============================================================================
// Reading the tree
// =============================================================================

/** An object's, or a function's, own keys: an Effect Schema struct is callable. */
const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? (value as Record<string, unknown>)
    : {}

/** The struct's field names, when `schema` is an Effect Schema with `fields`. */
const structKeys = (schema: unknown): ReadonlyArray<string> | undefined => {
  if (!Schema.isSchema(schema)) return undefined
  const { fields } = asRecord(schema)
  return typeof fields === 'object' && fields !== null ? Object.keys(fields) : undefined
}

const readOperations = async (root: string): Promise<ReadonlyArray<OperationRow> | undefined> => {
  const path = join(root, OPERATIONS_MODULE)
  if (!existsSync(path)) return undefined
  const module = asRecord((await import(path)) as unknown)
  const table = TABLE_EXPORTS.map((name) => module[name]).find(Array.isArray)
  if (table === undefined) return undefined
  return (table as ReadonlyArray<unknown>).map((row) => {
    const record = asRecord(row)
    return { name: String(record['name']), argumentKeys: structKeys(record['arguments']) }
  })
}

/** The `sovrium op` verb's source files, if any. */
const opCommandFiles = (root: string): ReadonlyArray<string> => [
  ...(existsSync(join(root, OP_COMMAND_FILE)) ? [OP_COMMAND_FILE] : []),
  ...(existsSync(join(root, OP_COMMAND_DIR))
    ? readdirSync(join(root, OP_COMMAND_DIR))
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .map((name) => `${OP_COMMAND_DIR}/${name}`)
    : []),
]

const importsTable = (root: string, files: ReadonlyArray<string>): boolean | undefined => {
  if (files.length === 0) return undefined
  const target = OPERATIONS_MODULE.replace(/^src\//u, '@/').replace(/\.ts$/u, '')
  return files.some((file) =>
    moduleReferencesIn(parseModule(file, readFileSync(join(root, file), 'utf-8'))).some(
      (reference) => reference.specifier === target
    )
  )
}

const servedTools = (): ReadonlyArray<ServedTool> =>
  compileConfigTools(SAMPLE_APP, { writeEnabled: true }).map((tool) => ({
    name: tool.name,
    propertyKeys: Object.keys(asRecord(asRecord(tool.inputSchema)['properties'])),
  }))

// =============================================================================
// Run
// =============================================================================

export const runAgentToolParity = async (
  options: { readonly root?: string } = {}
): Promise<DriftOutcome> => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, (input) => parityFindings(input).length > 0)

  const tools = servedTools()
  const configToolNames = new Set(
    [...CONFIG_TOOL_SUFFIXES, ...CONFIG_WRITE_TOOL_SUFFIXES].map(
      (suffix) => `${SAMPLE_APP}_config_${suffix}`
    )
  )
  assertFloors([
    {
      check: CHECK,
      name: 'served config tool(s)',
      actual: tools.filter((tool) => configToolNames.has(tool.name)).length,
      min: 7,
      why: 'compileConfigTools no longer returns the read and write config tools under their names, so the served list this check compares is not the one clients get.',
    },
  ])

  const operations = await readOperations(root)
  const opFiles = opCommandFiles(root)
  const findings = parityFindings({
    operations,
    tools,
    configToolNames,
    appName: SAMPLE_APP,
    opCommandImportsTable: importsTable(root, opFiles),
  })
  censusLine('agent-tool-parity', [
    `${operations === undefined ? 'no' : String(operations.length)} operation(s) in the table, ${String(tools.length)} served tool(s), ${String(opFiles.length)} \`sovrium op\` file(s)`,
    `${String(findings.length)} finding(s) (enforcing)`,
    canaryCensus(CANARIES),
    'not covered: argument TYPES and descriptions (keys only), the desktop builder loop (not built)',
  ])
  return {
    ok: findings.length === 0,
    report: findings.map((finding) => `  ${finding}`).join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = await runAgentToolParity()
    if (outcome.report.length > 0) console.log(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
