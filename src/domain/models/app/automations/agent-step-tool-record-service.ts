/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** One resolved tool call of an agent turn, as far as the step's record reads it. */
export interface AgentStepToolCall {
  readonly name: string
  readonly outcome: string
  /** What the model read for the call. */
  readonly content: string
  /** Set when the call named an MCP server the environment does not declare. */
  readonly undeclaredServer?: string | undefined
  /** The file a computer tool reached, as run history keeps it: never its content. */
  readonly file?: Readonly<Record<string, unknown>> | undefined
}

/** A call the step recorded as failed: it named a server the environment does not declare. */
export interface AgentStepFailedTool {
  readonly name: string
  readonly server: string
  /** What the model read for the call. */
  readonly error: string
}

/**
 * The tools an agent step records: those it ran (`toolsUsed`, a call that ran
 * and failed included), and the calls that reached nothing because they named
 * an MCP server the environment does not declare (`failedTools`, by server).
 * A call of the second kind is never listed among the tools used. The files
 * its computer tools reached are kept as `files`: folder, path, size, time
 * and SHA-256, never what a file holds.
 */
export const agentStepToolRecord = (
  results: readonly AgentStepToolCall[]
): {
  readonly toolsUsed: readonly string[]
  readonly failedTools?: readonly AgentStepFailedTool[]
  readonly files?: readonly Readonly<Record<string, unknown>>[]
} => {
  const failedTools = results.flatMap((result) =>
    result.undeclaredServer === undefined
      ? []
      : [{ name: result.name, server: result.undeclaredServer, error: result.content }]
  )
  const files = results.flatMap((result) => (result.file === undefined ? [] : [result.file]))
  return {
    toolsUsed: results
      .filter((result) => result.undeclaredServer === undefined)
      .filter((result) => result.outcome === 'ok' || result.outcome === 'failed')
      .map((result) => result.name),
    ...(failedTools.length > 0 && { failedTools }),
    ...(files.length > 0 && { files }),
  }
}
