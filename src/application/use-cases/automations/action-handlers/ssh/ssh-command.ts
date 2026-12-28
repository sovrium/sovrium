/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  SshCommand,
  type SshCommandAnswer,
  type SshCommandFailed,
} from '@/application/ports/services/ssh-command'
import { quotePosixShellWord } from '@/domain/kernel/sanitize/posix-shell-word'
import {
  DEFAULT_SSH_COMMAND_TIMEOUT_MS,
  SSH_COMMAND_OUTPUT_CAP_BYTES,
} from '@/domain/models/app/automations/actions/ssh/command'
import { keptOutputText } from '@/domain/models/app/automations/actions/ssh/ssh-command-output-service'
import { actionAttributes } from '../shared'
import { sshHostOf } from './ssh-host'
import type { ActionHandler, ActionOutcome, ActionRunContext } from '../shared'

/**
 * `ssh/command`: run the command fixed in the config on the host its `ssh`
 * connection names.
 *
 * The command line is the config's command text, a space, and each argument
 * rendered from run data and quoted as one POSIX word
 * (`quotePosixShellWord`), so whatever an argument holds reaches the program
 * as written and is never read by the host's shell. An argument that renders
 * to a NUL character fails the step before any connection. `stdin` is written
 * as one line of JSON. The host is reached through the `SshCommand` port,
 * under the step's one deadline.
 *
 * The output is the exit code, standard output and standard error (each kept
 * up to 1 MiB, counted in bytes, and marked when cut) and the duration. An
 * exit code outside `okExitCodes` (default `[0]`) fails the step and keeps
 * that output on it. The engine never runs the step again on its own: only a
 * `retry` the author writes does. Nothing of the command line, the input, the
 * output or a credential reaches a message or the server's log: each message
 * names the step and the connection only.
 */

type Props = Readonly<Record<string, unknown>>

/** What `ssh/command` failures are, for a reader and for the retry rule. */
type FailureKind =
  | SshCommandFailed['kind']
  | 'no-connection'
  | 'nul-argument'
  | 'option-argument'
  | 'exit-code'
  | 'signal'

/** Kinds that answer the same on every try: a `retry` the author wrote does not run them again. */
const FINAL_KINDS: ReadonlySet<FailureKind> = new Set([
  'no-connection',
  'nul-argument',
  'option-argument',
  'host-key',
  'sign-in',
])

const failed = (
  step: string,
  kind: FailureKind,
  message: string,
  output?: Readonly<Record<string, unknown>>
): ActionOutcome => ({
  status: 'failure',
  error: `ssh.command '${step}': ${message}`,
  retryable: !FINAL_KINDS.has(kind),
  ...(output === undefined ? {} : { output }),
})

/** One rendered argument as the text it passes: a value that is not text is written as JSON. */
const argumentText = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/** The literal argument that ends a program's options. */
const END_OF_OPTIONS = '--'

/**
 * The arguments as the config wrote them, before rendering, or `undefined` when
 * the step's raw props are not at hand: every argument is then judged as
 * rendered from run data (fail closed). A step of a loop or a branch, and a
 * named action code calls, carry them under `$configuredProps`.
 *
 * Final props without them are a direct call's: code built them, so where each
 * argument comes from is not known. Only the `--` it passes is taken as
 * written; every other argument is judged as rendered from run data.
 */
const authoredArgsOf = (
  runContext: ActionRunContext | undefined,
  args: readonly unknown[]
): readonly unknown[] | undefined => {
  const configured = runContext?.rawAction['$configuredProps']
  if (configured === undefined && runContext?.propsFinal === true) {
    return args.map((value) => (value === END_OF_OPTIONS ? value : undefined))
  }
  const props = configured ?? runContext?.rawAction['props']
  if (typeof props !== 'object' || props === null) return undefined
  const { args: authored } = props as Props
  return Array.isArray(authored) ? authored : undefined
}

const isLiteral = (authored: unknown): boolean =>
  typeof authored === 'string' && !authored.includes('{{')

/**
 * The first argument (1-based) rendered from run data whose value begins with
 * `-`, which the program would read as an option, unless a literal `--`
 * argument comes before it. A literal argument may begin with `-`: the author
 * wrote it.
 */
const optionArgumentOf = (
  texts: readonly string[],
  authored: readonly unknown[] | undefined
): number | undefined => {
  const ended = (authored ?? []).findIndex((value) => value === END_OF_OPTIONS)
  const index = texts.findIndex(
    (text, position) =>
      text.startsWith('-') &&
      !(authored !== undefined && isLiteral(authored[position])) &&
      !(ended !== -1 && ended < position)
  )
  return index === -1 ? undefined : index + 1
}

/** One argument as its word: the literal end of options as written, any other quoted. */
const wordOf = (text: string, authored: unknown): string | undefined =>
  authored === END_OF_OPTIONS && text === END_OF_OPTIONS
    ? END_OF_OPTIONS
    : quotePosixShellWord(text)

/**
 * The command line: the fixed text and each argument as one word; or the
 * argument holding a NUL; or the argument from run data that reads as an option.
 */
const commandLineOf = (
  props: Props,
  runContext: ActionRunContext | undefined
):
  | { readonly line: string }
  | { readonly nulArgument: number }
  | { readonly optionArgument: number } => {
  const args = Array.isArray(props['args']) ? (props['args'] as readonly unknown[]) : []
  const authored = authoredArgsOf(runContext, args)
  const texts = args.map(argumentText)
  const words = texts.map((text, position) => wordOf(text, authored?.[position]))
  const nul = words.findIndex((word) => word === undefined)
  if (nul !== -1) return { nulArgument: nul + 1 }
  const option = optionArgumentOf(texts, authored)
  if (option !== undefined) return { optionArgument: option }
  return { line: [String(props['command'] ?? ''), ...words].join(' ') }
}

/** The input as one line of JSON, or nothing when the step gives none. */
const stdinOf = (props: Props): string => {
  if (props['stdin'] === undefined) return ''
  const json = JSON.stringify(props['stdin'])
  return json === undefined ? '' : `${json}\n`
}

const okExitCodesOf = (props: Props): readonly number[] =>
  Array.isArray(props['okExitCodes']) ? (props['okExitCodes'] as readonly number[]) : [0]

/** The step's output: the exit code, both outputs as kept, and the duration. */
const outputOf = (answer: SshCommandAnswer): Readonly<Record<string, unknown>> => ({
  exitCode: answer.exitCode ?? null,
  stdout: keptOutputText(answer.stdout, answer.stdoutTruncated),
  stderr: keptOutputText(answer.stderr, answer.stderrTruncated),
  stdoutTruncated: answer.stdoutTruncated,
  stderrTruncated: answer.stderrTruncated,
  durationMs: answer.durationMs,
})

/** The outcome of a command that ran to its end: its exit code against the step's success codes. */
const outcomeOf = (step: string, props: Props, answer: SshCommandAnswer): ActionOutcome => {
  const output = outputOf(answer)
  if (answer.exitCode === undefined) {
    return failed(
      step,
      'signal',
      `the command ended on signal ${answer.signal ?? 'unknown'} without an exit code`,
      output
    )
  }
  const ok = okExitCodesOf(props)
  if (!ok.includes(answer.exitCode)) {
    return failed(
      step,
      'exit-code',
      `the command exited with code ${String(answer.exitCode)}, which is not one of its success codes (${ok.join(', ')})`,
      output
    )
  }
  return { status: 'success', output }
}

export const handleSshCommand: ActionHandler = (action, app, automation, runContext) => {
  const props = (action['props'] ?? {}) as Props
  const step = String(action['name'] ?? '')
  return Effect.gen(function* () {
    const command = commandLineOf(props, runContext)
    if ('nulArgument' in command) {
      return failed(
        step,
        'nul-argument',
        `argument ${String(command.nulArgument)} renders to a NUL character, which no command line can carry; nothing was sent`
      )
    }
    if ('optionArgument' in command) {
      const refused: ActionOutcome = {
        status: 'failure',
        error: `Step '${step}' of automation '${automation.name}': argument ${String(command.optionArgument)} begins with '-', which the program would read as an option; put a literal '--' argument before it, or pass the value in stdin.`,
        retryable: false,
      }
      return refused
    }
    const host = yield* sshHostOf(app, String(props['connection'] ?? ''))
    if ('refusal' in host) return failed(step, 'no-connection', host.refusal)
    const deadline =
      typeof props['timeout'] === 'number' ? props['timeout'] : DEFAULT_SSH_COMMAND_TIMEOUT_MS
    return yield* (yield* SshCommand)
      .run(
        host,
        {
          commandLine: command.line,
          stdin: stdinOf(props),
          maxOutputBytes: SSH_COMMAND_OUTPUT_CAP_BYTES,
        },
        deadline
      )
      .pipe(
        Effect.match({
          onFailure: (failure): ActionOutcome => failed(step, failure.kind, failure.message),
          onSuccess: (answer): ActionOutcome => outcomeOf(step, props, answer),
        })
      )
  }).pipe(
    Effect.withSpan('automations.handle-ssh-command', { attributes: actionAttributes(action) })
  )
}
