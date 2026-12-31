/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { unfixedPartOf } from '../../program-props-service'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/**
 * `ssh/command` — a command fixed in the config, run on a declared SSH host.
 *
 * The command text never holds run data. Run data reaches the command only
 * as arguments, each quoted by the engine as one word for the POSIX shell, or
 * as JSON on standard input. The engine starts no process on its own machine.
 */

/** The default deadline of one command, from resolving the host to the exit. */
export const DEFAULT_SSH_COMMAND_TIMEOUT_MS = 60_000

/** The longest deadline a command may ask for: fifteen minutes. */
export const MAX_SSH_COMMAND_TIMEOUT_MS = 900_000

/** The most arguments one step may pass. */
export const MAX_SSH_COMMAND_ARGS = 64

/** The longest command text. */
export const MAX_SSH_COMMAND_LENGTH = 4096

/** Bytes of standard output, and of standard error, kept from one command. */
export const SSH_COMMAND_OUTPUT_CAP_BYTES = 1_048_576

const commandField = Schema.String.pipe(
  Schema.annotate({
    description:
      'The command, fixed in the config: a program and the words it always takes, read by the POSIX shell of the host. It holds no template expression and no $env reference; run data reaches the command through args or stdin only. In a named action it may read a variable the config writes: a default, or a word in $vars.',
    examples: ['/opt/reports/build-report.sh', 'systemctl status nginx'],
  }),
  Schema.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SSH_COMMAND_LENGTH),
    Schema.makeFilter((command: string) => {
      const unfixed = unfixedPartOf(command)
      if (unfixed === undefined) return true
      return unfixed === 'control character'
        ? 'an ssh command is one line: a control character (a newline, a tab, a NUL) is refused'
        : 'an ssh command is fixed in the config: pass run data as args or stdin, never inside the command text'
    })
  )
)

export const SshCommandActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('ssh').pipe(
    Schema.annotate({
      description: "Constant value 'ssh' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('command').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'ssh' action family; 'command' runs a command on the host",
    })
  ),
  props: Schema.Struct({
    connection: Schema.String.pipe(
      Schema.annotate({
        description:
          'The ssh connection to sign in with (a name from app.connections[]). The connection holds the host, its identity and the credentials; the step never does.',
        examples: ['build-host'],
      }),
      Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/))
    ),
    command: commandField,
    args: Schema.optional(
      Schema.Array(
        TemplateStringSchema.pipe(
          Schema.annotate({
            description:
              'One argument: rendered from run data, then quoted as one word for the POSIX shell, so a space, a quote, a semicolon or a $ in it reaches the program as written and is never read by the shell.',
          }),
          Schema.check(Schema.isMaxLength(65_536))
        )
      ).pipe(
        Schema.annotate({
          description: `The arguments appended to the command, in order, each quoted as one word (at most ${String(MAX_SSH_COMMAND_ARGS)}). In an automation anyone may start, every argument must be a literal: a template is refused at validate. An argument rendered from run data that begins with '-' fails the step before it connects unless a literal '--' argument comes before it, and an argument that renders to a NUL character fails it too.`,
          examples: [
            ['{{trigger.data.record.region}}', '--month', '{{trigger.data.record.month}}'],
          ],
        }),
        Schema.check(Schema.isMaxLength(MAX_SSH_COMMAND_ARGS))
      )
    ),
    stdin: Schema.optional(
      Schema.Unknown.pipe(
        Schema.annotate({
          description:
            "A value written to the command's standard input as one line of JSON, its template strings rendered first; the input is then closed. Left out, the command reads an empty input.",
          examples: [{ invoice: '{{trigger.data.record.id}}', lines: '{{steps.lines.rows}}' }],
        })
      )
    ),
    okExitCodes: Schema.optional(
      Schema.Array(
        Schema.Finite.pipe(
          Schema.annotate({ description: 'An exit code that counts as success (0 to 255)' }),
          Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 255 }))
        )
      ).pipe(
        Schema.annotate({
          defaultNote: '[0]',
          description:
            'The exit codes that count as success. Any other exit code fails the step, with the exit code, standard output and standard error recorded on it.',
        }),
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(32))
      )
    ),
    timeout: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: String(DEFAULT_SSH_COMMAND_TIMEOUT_MS),
          description: `Milliseconds the whole step may take (1000 to ${String(MAX_SSH_COMMAND_TIMEOUT_MS)}): resolving the host, connecting, identifying the server, signing in and running the command. When it is reached the command is sent a TERM signal, the session is closed, and the step fails as timed out.`,
        }),
        Schema.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 1000, maximum: MAX_SSH_COMMAND_TIMEOUT_MS })
        )
      )
    ),
  }).pipe(
    Schema.annotate({
      description:
        'The connection, the fixed command, and the run data it receives as quoted arguments or as JSON on standard input.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'SshCommandAction',
    title: 'SSH Command Action',
    description:
      'Run a command fixed in the config on a declared SSH host. Its output is the exit code, standard output and standard error (each kept up to 1 MiB, marked when cut), and how long it ran.',
  })
)

/** @public */
export type SshCommandAction = Schema.Schema.Type<typeof SshCommandActionSchema>
