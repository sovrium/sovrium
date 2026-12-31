/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The saved `tools/list` answer of the Sovrium config MCP that a shipped
 * skill's eval suite hands `claude plugin eval`
 * (`src/skills/<skill>/evals/mocks/sovrium/_tools.json`), rendered from the
 * engine instead of kept by hand.
 *
 * The list holds exactly the tools the suite mocks, anywhere under its
 * `evals/` (the suite's `mocks/sovrium/` and every case's), each as the stdio
 * verb serves it in the one-project form with writes on
 * (`asServedConfigTools(compileConfigTools(app, { writeEnabled: true }))`, the
 * list `sovrium mcp --project <dir>` answers with `MCP_CONFIG_WRITE=1`). A tool
 * the suite does not mock is not listed: the runner lists no tool without a
 * mock (`docs/infrastructure/testing/claude-plugin-eval.md`).
 *
 * A mock is named by the raw tool name, `<app>_<tool>`; the app is the prefix
 * under which the engine serves that exact name. A mock no app serves is a
 * finding, not a guess: the model would be shown a tool the server never has.
 *
 * Imported by `scripts/build/generate-skill-eval-tools.ts` (`writeSkillToolLists`) and
 * `scripts/drift/check-skill-eval-tools.ts` (`Skill Eval Tools Drift`).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import {
  asServedConfigTools,
  compileConfigTools,
  type ConfigToolDefinition,
} from '@/application/use-cases/config/config-mcp-tools'

/** The MCP server name the suites' mocks are filed under. */
export const SOVRIUM_SERVER = 'sovrium'

/** The rendered file, per skill, relative to the skill's directory. */
export const TOOLS_FILE = join('evals', 'mocks', SOVRIUM_SERVER, '_tools.json')

/** The tools one app name is served under, in the verb's order. */
export const servedTools = (appName: string): ReadonlyArray<ConfigToolDefinition> =>
  asServedConfigTools(compileConfigTools(appName, { writeEnabled: true }))

/**
 * The app a raw tool name belongs to: the longest prefix before an `_` under
 * which the engine serves that exact name, or `undefined` when none does.
 */
export const appOf = (
  toolName: string,
  served: (appName: string) => ReadonlyArray<ConfigToolDefinition> = servedTools
): string | undefined => {
  const cuts = [...toolName.matchAll(/_/gu)].map((match) => match.index)
  return cuts
    .map((cut) => toolName.slice(0, cut))
    .filter((app) => app.length > 0)
    .toReversed()
    .find((app) => served(app).some((tool) => tool.name === toolName))
}

/** Every `mocks/sovrium/` directory under `evals/`, `.replay` recordings excluded. */
const mockDirectories = (evalsDir: string): ReadonlyArray<string> => {
  const walk = (dir: string): ReadonlyArray<string> =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .flatMap((entry) => {
        const path = join(dir, entry.name)
        return entry.name === SOVRIUM_SERVER && dir.endsWith(`${sep}mocks`) ? [path] : walk(path)
      })
  return existsSync(evalsDir) ? walk(evalsDir) : []
}

/** The raw tool names a skill's eval suite mocks, sorted, each once. */
export const mockedToolNames = (skillDir: string): ReadonlyArray<string> =>
  [
    ...new Set(
      mockDirectories(join(skillDir, 'evals')).flatMap((dir) =>
        readdirSync(dir)
          .filter((file) => file.endsWith('.md'))
          .map((file) => file.slice(0, -'.md'.length))
      )
    ),
  ].sort()

export interface RenderedToolList {
  /** The file's text, or `undefined` when the suite mocks no Sovrium tool. */
  readonly text: string | undefined
  /** Mocked names no app is served under. */
  readonly unserved: ReadonlyArray<string>
  readonly mocked: number
}

/**
 * The `_tools.json` text for these mocked names: apps in name order, each
 * app's tools in the verb's order, every field the verb serves.
 */
export const renderToolList = (
  mocked: ReadonlyArray<string>,
  served: (appName: string) => ReadonlyArray<ConfigToolDefinition> = servedTools
): RenderedToolList => {
  const owned = mocked.map((name) => ({ name, app: appOf(name, served) }))
  const apps = [
    ...new Set(owned.flatMap((entry) => (entry.app === undefined ? [] : [entry.app]))),
  ].sort()
  const wanted = new Set(mocked)
  const tools = apps.flatMap((app) => served(app).filter((tool) => wanted.has(tool.name)))
  return {
    text: mocked.length === 0 ? undefined : `${JSON.stringify({ tools }, null, 2)}\n`,
    unserved: owned.filter((entry) => entry.app === undefined).map((entry) => entry.name),
    mocked: mocked.length,
  }
}

/** One skill's rendered list and where it goes, repository-relative. */
export interface SkillToolList extends RenderedToolList {
  readonly skill: string
  readonly path: string
}

/** Every skill under `src/skills/` whose eval suite mocks a Sovrium tool. */
export const renderSkillToolLists = (root: string): ReadonlyArray<SkillToolList> => {
  const skillsDir = join(root, 'src', 'skills')
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const skillDir = join(skillsDir, entry.name)
      return {
        skill: entry.name,
        path: relative(root, join(skillDir, TOOLS_FILE)).split(sep).join('/'),
        ...renderToolList(mockedToolNames(skillDir)),
      }
    })
    .filter((list) => list.text !== undefined)
}

/**
 * Write every list that is stale or missing; the paths written. A suite that
 * mocks a Sovrium tool and saves no list gets one, its directory included.
 * Refuses when a mock names a tool no app serves.
 */
export const writeSkillToolLists = (root: string): ReadonlyArray<string> => {
  const lists = renderSkillToolLists(root)
  const unserved = lists.flatMap((list) => list.unserved.map((name) => `${list.skill}: ${name}`))
  if (unserved.length > 0) {
    throw new Error(
      `a mock names a tool the config MCP never serves (rename or remove the mock): ${unserved.join(', ')}`
    )
  }
  return lists.flatMap((list) => {
    const path = join(root, list.path)
    const current = (() => {
      try {
        return readFileSync(path, 'utf-8')
      } catch {
        // effect-swallow: a suite that saves no list gets one (below)
        return undefined
      }
    })()
    if (list.text === undefined || current === list.text) return []
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, list.text)
    return [list.path]
  })
}
