/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which tools the model is offered (`--tools`), and what a call to a tool it
 * was not offered is answered.
 *
 * Three FORMS of the stdio verb serve tools, and the harness measures each:
 *
 *   - the one-project form, `sovrium mcp --project <dir>` with
 *     `MCP_CONFIG_WRITE=1`, the form a developer's client gets: the whole-file
 *     tools (`<app>_config_read_file`, `<app>_config_write_file`, …), the read,
 *     validate, schema and status tools, and the typed edit operations of ADR-092
 *     D4 (`<app>_add_field`, …);
 *   - the window's form, `sovrium mcp --apps <list> --app <id>`, the form an
 *     app's own desktop window gives a person who is not a developer
 *     (DEC-1905 point 1): the operations as `sovrium_<operation>`, no
 *     `app` argument, no `sovrium_apps`;
 *   - the several-apps form, `sovrium mcp --apps <list>` (DEC-1895 point 4):
 *     the same operations with an optional `app` argument, and `sovrium_apps`.
 *
 * The modes:
 *
 *   - `all`: everything the one-project form serves, as its client sees it (the default);
 *   - `whole-file`: the one-project form with the operations hidden, so the
 *     only write is the whole file;
 *   - `operations`: the window's form, launched as the desktop app launches
 *     it for one app's window, its list taken WHOLE, unfiltered: what the
 *     weakest model is actually served, and where the bar of ADR-092 D4 is
 *     judged (DEC-1905; DEC-1900 A1.3: serve fewer tools, never shorter words);
 *   - `several-apps-one` / `several-apps-two`: the several-apps form on a list
 *     of one app, and of two (the scenario's app first, then a second app of
 *     another business, `scenarios/second-app-project.ts`). Measured BESIDE the
 *     bar, never as it ({@link besideTheBar}): it is what `operations` meant
 *     under harness version 5, kept to measure what naming an app costs;
 *   - `project-operations`: the one-project form with `_config_write_file`
 *     hidden (the operations plus the other config tools):
 *     what `operations` meant before harness version 5, kept to measure a
 *     developer's client that writes through the operations.
 *
 * `operations` and the several-apps modes LAUNCH their form rather than
 * filtering the one-project list down to the operations: the names
 * (`sovrium_` not `<app>_`), the arguments and every byte of the descriptions
 * are that form's own, and a filter would measure a list nobody is ever
 * served. The harness keeps a one-project session beside it for its own reads
 * (the snapshot before and after, the skill prompt, the data probe); the
 * model never sees it.
 *
 * A filter runs on the harness side, on the REAL tool list: the session, its
 * guards and the bytes of every tool offered are the verb's.
 */

import { unservedToolRefusal } from '@/application/use-cases/config/config-mcp-operation-answers'
import { CORE_EDIT_OPERATIONS } from '@/domain/models/api/config/edit-operations'
import type { McpTool, McpToolResult } from './eval-mcp-session'

export const TOOLS_MODES = [
  'all',
  'whole-file',
  'operations',
  'project-operations',
  'several-apps-one',
  'several-apps-two',
] as const
export type ToolsMode = (typeof TOOLS_MODES)[number]

export const isToolsMode = (value: string): value is ToolsMode =>
  (TOOLS_MODES as ReadonlyArray<string>).includes(value)

/** The three forms of the verb: `--project`, `--apps <list> --app <id>`, `--apps <list>`. */
export type VerbForm = 'project' | 'window' | 'apps'

/** Which form of the verb a mode offers the model. */
export const formOf = (mode: ToolsMode): VerbForm => {
  switch (mode) {
    case 'operations':
      return 'window'
    case 'several-apps-one':
    case 'several-apps-two':
      return 'apps'
    case 'all':
    case 'whole-file':
    case 'project-operations':
      return 'project'
  }
}

/** How many apps the list holds where a mode launches `--apps`: the scenario's, then a second. */
export const appsListSize = (mode: ToolsMode): 0 | 1 | 2 =>
  formOf(mode) === 'project' ? 0 : mode === 'several-apps-two' ? 2 : 1

/**
 * Whether a mode is measured BESIDE the bar of ADR-092 D4, never as it: the
 * several-apps form is not what a window serves (DEC-1905 point 1), so its
 * result is printed as what it would be, and never reaches the baseline.
 */
export const besideTheBar = (mode: ToolsMode): boolean => formOf(mode) === 'apps'

/** The verb's command line a mode launches, in words, for the run header. */
export const formWords = (mode: ToolsMode): string => {
  switch (formOf(mode)) {
    case 'window':
      return "the window's form, sovrium mcp --apps <list of 1> --app app-1"
    case 'apps':
      return `the several-apps form, sovrium mcp --apps <list of ${String(appsListSize(mode))}>, beside the bar`
    case 'project':
      return 'the one-project form, sovrium mcp --project <dir>'
  }
}

/** The suffix of the one whole-file write tool: `<app>_config_write_file`. */
const WHOLE_FILE_WRITE = '_config_write_file'

/** A served tool that is one of the typed edit operations: `<app>_<operation>` or `sovrium_<operation>`. */
export const isOperationTool = (name: string): boolean =>
  CORE_EDIT_OPERATIONS.some((operation) => name.endsWith(`_${operation.name}`))

export const isWholeFileWriteTool = (name: string): boolean => name.endsWith(WHOLE_FILE_WRITE)

/**
 * The tools a mode offers, in the verb's order, from the list of the form
 * {@link formOf} names. `operations` and the several-apps modes take their
 * form's list whole.
 */
export const offeredTools = (
  tools: ReadonlyArray<McpTool>,
  mode: ToolsMode
): ReadonlyArray<McpTool> => {
  switch (mode) {
    case 'all':
    case 'operations':
    case 'several-apps-one':
    case 'several-apps-two':
      return tools
    case 'whole-file':
      return tools.filter((tool) => !isOperationTool(tool.name))
    case 'project-operations':
      return tools.filter((tool) => !isWholeFileWriteTool(tool.name))
  }
}

/** Whether a mode hides some of what its form serves: then the harness, not the verb, answers a hidden tool. */
export const harnessFilters = (mode: ToolsMode): boolean =>
  mode === 'whole-file' || mode === 'project-operations'

/**
 * The answer to a call naming a tool the model was not offered, built by the
 * harness in the ENGINE'S refusal shape (the engine's own `unservedToolRefusal`,
 * so the words stay in step with it): a tool result marked as an error, status
 * `refused`, reason `unknown-name`, the nearest OFFERED tools as suggestions.
 *
 * Used only where the harness hid the tool (or, in a loop test, where there is
 * no verb): wherever the verb serves the call, its own answer is the one the
 * model reads. `prefix` is what the offered names start with (`studio_`), so
 * `config_write_file` and `studio_config_write_file` name the same tool.
 */
export const unofferedToolAnswer = (
  asked: string,
  offered: ReadonlyArray<string>,
  prefix = ''
): McpToolResult => ({
  text: JSON.stringify(
    unservedToolRefusal(asked, {
      served: offered.map((name) => ({
        name,
        suffix: prefix !== '' && name.startsWith(prefix) ? name.slice(prefix.length) : name,
      })),
      withheld: [],
    })
  ),
  isError: true,
})
