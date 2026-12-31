/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The portable notes every `sovrium init` writes, whatever the road: the brief
 * every AI client reads (`AGENTS.md`), the `CLAUDE.md` that imports it, and the
 * `.mcp.json` connecting the project to `sovrium mcp`.
 *
 * ─── ONE BRIEF, SMALL ──────────────────────────────────────────────────────
 *
 * `AGENTS.md` opens `# <app name>` (and, for a template, its tagline), then the
 * shared part, identical for every scaffold but for the config file's name. It
 * stays under 2048 UTF-8 bytes: what a weak model can afford on every turn.
 * Everything longer is reached on demand: the skills, the manual, `PRODUCT.md`.
 *
 * ─── ADD-ONLY, EVEN UNDER --force ──────────────────────────────────────────
 *
 * Each file is written only where the project has none. A kept `AGENTS.md`
 * without the shared part, a kept `CLAUDE.md` that does not import the brief,
 * or a kept `.mcp.json` with no `sovrium` server earns one line saying what to
 * add by hand: the files are the person's, and nothing rewrites them.
 */

import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { printDocument, type CliLine } from '@/infrastructure/logging/cli-output'

/** The brief every AI client reads first. */
export const AGENTS_MD = 'AGENTS.md'

/** The file Claude Code reads, which imports the brief. */
export const CLAUDE_MD = 'CLAUDE.md'

/** The MCP client configuration at the project root. */
export const MCP_JSON = '.mcp.json'

/** The first line of the part of the brief every scaffold shares. */
export const SHARED_PART_MARKER = 'A [Sovrium](https://sovrium.com) application'

/** The one server `.mcp.json` declares, by a path that survives a clone or a move. */
export const MCP_JSON_TEXT = `${JSON.stringify(
  { mcpServers: { sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] } } },
  undefined,
  2
)}\n`

/** What the brief is rendered from. */
export interface AgentsMdInput {
  /** The config file's name: `app.yaml` or `app.ts`. */
  readonly configFile: string
  /** A template's one-line tagline, written under the heading. */
  readonly tagline?: string
}

/** The part every scaffold shares, with the config file's name filled in. */
const sharedPart = (configFile: string): string =>
  [
    `${SHARED_PART_MARKER}: the whole app is declared in \`${configFile}\` (and the files it \`$ref\`s under \`config/\`) and run by the \`sovrium\` binary. There is no application code to write.`,
    '',
    'Read `PRODUCT.md` first: what the app is for and who uses it.',
    '',
    '## Working on it',
    '',
    '- For any change, follow the `sovrium-app` skill. The skills sit in `.agents/skills/` and `.claude/skills/`; run `sovrium skills` after upgrading Sovrium to refresh them.',
    `- Run \`sovrium dev ${configFile}\` while editing: fresh demo data, reload on save.`,
    `- Run \`sovrium validate ${configFile}\` after every change.`,
    '- Optional tools (a design critic, a copy editor and more): `sovrium add --list`.',
    '',
    '## Documentation',
    '',
    'The manual ships in the binary: `sovrium docs search <words>` finds an article, `sovrium docs config <path>` looks one option up.',
    '',
    'If your client cannot run commands, start at `https://sovrium.com/llms.txt`, an index of every page, and fetch one page with `.md` appended (`https://sovrium.com/en/docs/configuration-refs.md`). Never fetch `https://sovrium.com/llms-full.txt`: about 3 MB in one call.',
    '',
    'Where sources disagree, the binary wins: `sovrium docs` and `sovrium schema` describe the version you run, the website the latest release.',
    '',
    '## MCP',
    '',
    '`.mcp.json` runs `sovrium mcp --project .` for MCP clients. Its tools are read-only until `MCP_CONFIG_WRITE=1` is set in the environment of that server.',
    '',
  ].join('\n')

/**
 * The `AGENTS.md` of a scaffold named `appName`: its heading, a template's
 * tagline, then the shared part. Pure, so the context-budget check renders
 * exactly what `init` writes.
 */
export const generateAgentsMd = (appName: string, input: AgentsMdInput): string => {
  const tagline = input.tagline?.trim() ?? ''
  return [
    `# ${appName}\n\n`,
    tagline === '' ? '' : `${tagline}\n\n`,
    sharedPart(input.configFile),
  ].join('')
}

/** The `CLAUDE.md` pointer: Claude Code's import of the brief, and one sentence. */
export const generateClaudePointer = (): string =>
  '@AGENTS.md\n\nThis app runs on the `sovrium` binary; its instructions for every AI tool are in AGENTS.md.\n'

/** Whether a path exists. */
const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** Whether a kept `.mcp.json` already declares a `sovrium` server. */
const declaresSovriumServer = (text: string): boolean => {
  try {
    const parsed = parseJsonText(text) as { readonly mcpServers?: unknown } | null
    const servers = parsed?.mcpServers
    return typeof servers === 'object' && servers !== null && 'sovrium' in servers
  } catch {
    return false
  }
}

/** One note file: its name, what `init` would write, and what to say when a kept one lacks it. */
interface NoteFile {
  readonly name: string
  readonly content: string
  /** The line to print when a kept file lacks what `init` relies on; undefined when it has it. */
  readonly keptLine: (kept: string) => string | undefined
}

const noteFiles = (appName: string, input: AgentsMdInput): readonly NoteFile[] => [
  {
    name: AGENTS_MD,
    content: generateAgentsMd(appName, input),
    keptLine: (kept) =>
      kept.includes(SHARED_PART_MARKER)
        ? undefined
        : `AGENTS.md was kept as it is. Add what your AI needs on every turn: \`sovrium dev ${input.configFile}\`, the \`sovrium-app\` skill, \`sovrium docs search\` and \`sovrium add --list\`.`,
  },
  {
    name: CLAUDE_MD,
    content: generateClaudePointer(),
    keptLine: (kept) =>
      kept.split('\n').some((line) => line.trim() === '@AGENTS.md')
        ? undefined
        : 'CLAUDE.md was kept as it is. Add the line `@AGENTS.md` at its top so Claude Code reads the brief.',
  },
  {
    name: MCP_JSON,
    content: MCP_JSON_TEXT,
    keptLine: (kept) =>
      declaresSovriumServer(kept)
        ? undefined
        : '.mcp.json was kept as it is. Add a `sovrium` server under `mcpServers`: command `sovrium`, arguments `mcp --project .` (it runs `sovrium mcp --project .`).',
  },
]

/**
 * Write `AGENTS.md`, `CLAUDE.md` and `.mcp.json` where the project has none,
 * print one line per kept file that lacks what the scaffold relies on, and
 * return the absolute paths written.
 */
export const writePortableNotes = async (
  targetDir: string,
  appName: string,
  input: AgentsMdInput
): Promise<readonly string[]> => {
  const outcomes = await Promise.all(
    noteFiles(appName, input).map(
      async (file): Promise<{ readonly written?: string; readonly line?: string }> => {
        const path = join(targetDir, file.name)
        if (!(await exists(path))) {
          await writeFile(path, file.content)
          return { written: path }
        }
        const line = file.keptLine(await readFile(path, 'utf-8').catch(() => ''))
        return line === undefined ? {} : { line }
      }
    )
  )
  const lines = outcomes.flatMap((outcome): readonly CliLine[] =>
    outcome.line === undefined ? [] : [{ glyph: 'warn', text: outcome.line }]
  )
  if (lines.length > 0) printDocument([lines])
  return outcomes.flatMap((outcome) => (outcome.written === undefined ? [] : [outcome.written]))
}
