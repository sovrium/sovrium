/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How an agent's `computer.*` tools are offered and answered ([internal ref] D5).
 *
 * - Offered only where they can act: none with the family off, and not
 *   `computer.notify`, `computer.open` or `computer.clipboard` without the
 *   desktop app. A call the model makes anyway to a tool it was not offered
 *   answers as an unknown tool, and is never held for approval.
 * - Described with the folders the agent may reach, by name: never a place on
 *   the machine.
 * - A file read hands the model at most {@link AGENT_READ_TEXT_MAX_CHARS}
 *   characters, saying when the text was cut.
 */

import type { Agent } from './agent'
import type { ChatToolDefinition } from './ai-chat-tools'

/** Where the computer family can act for this engine. */
export interface ComputerReach {
  /** The family is on. */
  readonly on: boolean
  /** The desktop app runs this engine: `notify`, `open` and `clipboard` can act. */
  readonly desktop: boolean
}

/** The tools only the desktop app performs. */
const DESKTOP_ACTIONS: ReadonlySet<string> = new Set([
  'computer.notify',
  'computer.open',
  'computer.clipboard',
])

/** Is this a `computer.*` tool? */
const isComputerTool = (action: string): boolean => action.startsWith('computer.')

/** The computer tools of `actions` that cannot act under `reach`, in their order. */
export const computerToolsOutOfReach = (
  actions: ReadonlyArray<string>,
  reach: ComputerReach
): readonly string[] =>
  actions.filter(
    (action) =>
      isComputerTool(action) && (!reach.on || (!reach.desktop && DESKTOP_ACTIONS.has(action)))
  )

/** The agent as its tools are offered under `reach`: the computer tools that cannot act left out. */
export const agentOfferedUnder = (agent: Agent, reach: ComputerReach): Agent => {
  if (agent.tools === undefined) return agent
  const away = computerToolsOutOfReach(agent.tools.actions, reach)
  return away.length === 0
    ? agent
    : {
        ...agent,
        tools: {
          ...agent.tools,
          actions: agent.tools.actions.filter((action) => !away.includes(action)),
        },
      }
}

/** What each computer tool does and takes, for the model. */
const COMPUTER_TOOL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'computer.list':
    'List one level of a folder. Takes `folder`, and optionally `path`, a subfolder inside it.',
  'computer.read': 'Read a UTF-8 text file. Takes `folder` and `path`, relative to the folder.',
  'computer.search':
    'Find files by name in a folder and its subfolders, newest first. Takes `folder` and `query` (every word must be in the name, case and accents ignored), and optionally `fileTypes`, extensions without the dot. Answers at most 50 results with the true total; never reads what the files hold.',
  'computer.notify': 'Show a notification on this computer. Takes `title`, and optionally `body`.',
  'computer.write':
    'Write a text file. Takes `folder`, `path` and `content`; waits for a person to approve it.',
  'computer.move':
    'Move a file. Takes `folder`, `path` and `to`, and optionally `toFolder`; waits for a person to approve it.',
  'computer.copy':
    'Copy a file. Takes `folder`, `path` and `to`, and optionally `toFolder`; waits for a person to approve it.',
  'computer.open':
    'Open a document or a web page on this computer. Takes `url`, or `folder` and `path`; waits for a person to approve it.',
  'computer.clipboard':
    'Put text on the clipboard of this computer, replacing what was copied. The text must fit one 65,536-byte message: about 65,000 plain characters, fewer with accents, other scripts, emoji, quotes or line breaks; longer fails text_too_large and is never cut. Takes `text`; waits for a person to approve it.',
}

/** What each computer tool takes beyond `folder` and `path`, for the model. */
const EXTRA_PARAMETERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'computer.search': {
    query: { type: 'string', description: 'The words to find in file names.' },
    fileTypes: {
      type: 'array',
      items: { type: 'string' },
      description: 'The extensions to keep, without the dot.',
    },
  },
  'computer.clipboard': {
    text: { type: 'string', description: 'The text to put on the clipboard.' },
  },
}

/** The tool of a computer action: what it takes, and the folders the agent may reach. */
export const computerTool = (
  action: string,
  folders: ReadonlyArray<string>
): ChatToolDefinition => {
  const named = folders.length === 0 ? 'none' : folders.join(', ')
  return {
    type: 'function' as const,
    function: {
      name: action,
      description: `${COMPUTER_TOOL_DESCRIPTIONS[action] ?? `Perform "${action}".`} Folders you may reach: ${named}. A path is relative to its folder.`,
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', enum: [...folders], description: `One of: ${named}.` },
          path: { type: 'string', description: 'A path relative to the folder.' },
          ...EXTRA_PARAMETERS[action],
        },
        additionalProperties: true,
      },
    },
  }
}

/** The most characters of a file's text a read hands the model. */
export const AGENT_READ_TEXT_MAX_CHARS = 100_000

/**
 * A `computer.read` answer as the model receives it: past
 * {@link AGENT_READ_TEXT_MAX_CHARS}, the start of the text, `truncated`, and a
 * sentence saying it was cut.
 */
export const readAnswerForModel = (
  output: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const { text } = output
  if (typeof text !== 'string' || text.length <= AGENT_READ_TEXT_MAX_CHARS) return output
  return {
    ...output,
    text: text.slice(0, AGENT_READ_TEXT_MAX_CHARS),
    truncated: true,
    note: `The text was cut: only its first ${String(AGENT_READ_TEXT_MAX_CHARS)} of ${String(text.length)} characters are shown.`,
  }
}

/** What run history keeps of a file a computer tool reached: where it is and what it was, never its content. */
export type ComputerFileFacts = {
  readonly action: string
  readonly folder?: string | undefined
  readonly path?: string | undefined
  readonly size?: number | undefined
  readonly modifiedAt?: string | undefined
  readonly sha256?: string | undefined
}

/**
 * The facts of the file a successful `computer.*` call reached, for run
 * history: its folder, path, size, modification time and SHA-256, whichever
 * the answer holds. Never its text, so a read keeps no content.
 */
export const computerFileFacts = (
  action: string,
  args: Readonly<Record<string, unknown>>,
  output: Readonly<Record<string, unknown>>
): ComputerFileFacts | undefined => {
  if (!action.startsWith('computer.') || typeof output['path'] !== 'string') return undefined
  const text = (key: string): string | undefined =>
    typeof output[key] === 'string' ? (output[key] as string) : undefined
  return {
    action,
    folder: typeof args['folder'] === 'string' ? args['folder'] : undefined,
    path: text('path'),
    size: typeof output['size'] === 'number' ? output['size'] : undefined,
    modifiedAt: text('modifiedAt'),
    sha256: text('sha256'),
  }
}
