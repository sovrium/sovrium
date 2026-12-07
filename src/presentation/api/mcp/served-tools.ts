/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an MCP client is SHOWN of the compiled catalogue: each tool's `title`,
 * in the app's default language, and the name it is served under.
 *
 * The catalogue keeps every tool under its full name (`{app}_{table}_{op}`),
 * which every resolver reads; a client sees the served name
 * (`servedToolName`), at most 64 characters Claude accepts. `tools/list` maps
 * full to served on the way out and `tools/call` maps served back to full on
 * the way in, so no call ever parses a shortened name.
 */

import { ProtocolError } from '@modelcontextprotocol/server'
import { resolveAdminReadOperation } from '@/application/use-cases/admin/admin-read-registry'
import { isConfigToolName } from '@/application/use-cases/config/config-mcp-tools'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  findToolNameCollision,
  servedEngineToolName,
  servedToolName,
  toolSafeName,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveAutomationTool } from '@/presentation/api/mcp/automation-call'
import { resolveInternalTool } from '@/presentation/api/mcp/internals'
import { resolveTableTool } from '@/presentation/api/mcp/table-tool-reach'
import type { App } from '@/domain/models/app'
import type { CompiledTool } from '@/presentation/api/mcp/tool-compiler'

/** How a tool's full name and its served name map onto each other. */
export interface ServedToolNames {
  /** The name a client is shown for the tool whose full name is `full`. */
  readonly servedOf: (full: string) => string
  /** The full name of the tool a client called `served`. */
  readonly fullOf: (served: string) => string
}

/** An author's name read as words: `archive-record` → `Archive record`. */
const asWords = (name: string): string => {
  const spaced = name.replaceAll('-', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** What a tool is, as its title and its served name need to know it. */
type ToolKind =
  | { readonly kind: 'table'; readonly table: string; readonly operation: string }
  | { readonly kind: 'author'; readonly words: string }
  | { readonly kind: 'engine'; readonly key: string; readonly values: Record<string, string> }
  | { readonly kind: 'console'; readonly suffix: string }

const engineKindOf = (app: App, name: string): ToolKind => {
  const internal = resolveInternalTool(app.name, name)
  if (internal !== undefined) {
    const table = `${internal.entry.schema}.${internal.entry.name}`
    const key = internal.operation === 'list' ? 'mcpTool.engineList' : 'mcpTool.engineRead'
    return { kind: 'engine', key, values: { table } }
  }
  if (isConfigToolName(app.name, name)) {
    const suffix = name.slice(`${app.name}_config_`.length)
    return { kind: 'engine', key: `mcpTool.config.${suffix}`, values: {} }
  }
  const adminRead = resolveAdminReadOperation(app.name, name)
  return { kind: 'console', suffix: adminRead?.tool.suffix ?? name.slice(app.name.length + 1) }
}

const kindOf = (app: App, name: string): ToolKind => {
  const table = resolveTableTool(app, name)
  if (table !== undefined) {
    return { kind: 'table', table: table.table.name, operation: table.operation }
  }
  const automation = resolveAutomationTool(app, name)
  if (automation !== undefined) {
    return { kind: 'author', words: automation.label ?? asWords(automation.name) }
  }
  return engineKindOf(app, name)
}

/** The served name of a tool of `kind`: only an engine tool's operation is read off its name. */
const servedNameOf = (name: string, kind: ToolKind): string => {
  if (kind.kind === 'table') return servedToolName(name, kind.operation)
  if (kind.kind === 'author') return servedToolName(name)
  return servedEngineToolName(name)
}

const titleOf = (app: App, kind: ToolKind): string => {
  if (kind.kind === 'author') return kind.words
  const lang = app.languages?.default ?? 'en'
  const word = (key: string, values: Record<string, string>): string =>
    fillPlaceholders(resolveInterpreterString(key, lang, app.languages), values)
  if (kind.kind === 'table') return word(`mcpTool.${kind.operation}`, { table: kind.table })
  if (kind.kind === 'engine') return word(kind.key, kind.values)
  // A console read says what it does (`mcpTool.console.<suffix>`); one with no
  // words of its own falls back to its suffix read as words.
  const subjectKey = `mcpTool.console.${kind.suffix}`
  const subject = resolveInterpreterString(subjectKey, lang, app.languages)
  return word('mcpTool.console', {
    subject: subject === subjectKey ? kind.suffix.replaceAll('_', ' ') : subject,
  })
}

/**
 * Refuse, naming both, two distinct full names among `tools` served under one
 * name. Given every tool the instance could serve (`compileEveryServableTool`),
 * not only this boot's, so flipping a switch never decides whether it boots.
 */
export const assertServedNamesUnique = (app: App, tools: ReadonlyArray<CompiledTool>): void => {
  const collision = findToolNameCollision(
    tools.map((tool) => ({
      full: tool.name,
      served: servedNameOf(tool.name, kindOf(app, tool.name)),
    }))
  )
  if (collision !== undefined) {
    throw new Error(
      `MCP tool-name collision: the tools '${collision.first}' and '${collision.second}' are ` +
        `both served as '${collision.served}'. Rename one of the tables or automations ` +
        `they come from.`
    )
  }
}

/**
 * The catalogue with each tool's title, and the map between full and served
 * names. Refuses, naming both, two distinct full names served under one name
 * among `servable` (every tool the instance could serve; this boot's `tools`
 * when not given).
 */
export const serveToolCatalog = (
  app: App,
  tools: ReadonlyArray<CompiledTool>,
  servable: ReadonlyArray<CompiledTool> = tools
): { readonly tools: ReadonlyArray<CompiledTool>; readonly names: ServedToolNames } => {
  assertServedNamesUnique(app, servable)
  const entries = tools.map((tool) => {
    const kind = kindOf(app, tool.name)
    return {
      tool,
      full: tool.name,
      served: servedNameOf(tool.name, kind),
      title: titleOf(app, kind),
    }
  })
  const servedByFull = new Map(entries.map((entry) => [entry.full, entry.served]))
  const fullByServed = new Map(entries.map((entry) => [entry.served, entry.full]))
  const safePrefix = `${toolSafeName(app.name)}_`
  return {
    tools: entries.map(({ tool, title }) => ({ ...tool, title })),
    names: {
      servedOf: (full) => servedByFull.get(full) ?? servedToolName(full),
      // A name the catalogue does not hold (a family its switch left out) is
      // read under the app's real prefix, so its own refusal still answers it.
      fullOf: (served) =>
        fullByServed.get(served) ??
        (served.startsWith(safePrefix) ? `${app.name}_${served.slice(safePrefix.length)}` : served),
    },
  }
}

/** The `name` a `tools/call` carries, or `''` when it carries none. */
const calledToolName = (params: unknown): string => {
  const name = (params as { readonly name?: unknown } | null | undefined)?.name
  return typeof name === 'string' ? name : ''
}

/**
 * Run a `tools/call` so that its refusals name the tool as the client called
 * it. Every resolver reads the full name, so a refusal (`Tool not found: …`)
 * would otherwise echo the full name back for a served name the catalogue
 * holds, and only the client's own words for one it does not: an answer that
 * tells a real tool from a made-up one, which a refusal must never do.
 */
export const answeringAsCalled = async <A>(
  names: ServedToolNames,
  params: unknown,
  run: () => Promise<A>
): Promise<A> => {
  const called = calledToolName(params)
  const full = names.fullOf(called)
  if (full === called) return run()
  try {
    return await run()
  } catch (error) {
    if (!ProtocolError.isInstance(error)) throw error
    throw new ProtocolError(error.code, error.message.replaceAll(full, called), error.data)
  }
}
