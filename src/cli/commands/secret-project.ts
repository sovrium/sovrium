/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium secret set | list | remove`: the passwords and keys an app
 * declares under `env:`, kept for its project where git never keeps them
 * (`secret-store.ts`), so the app started from that project finds them.
 *
 *   sovrium secret set <NAME> [--project <dir>]     the value read from standard input
 *   sovrium secret list [--project <dir>] [--json]  each declared name, its service, set or not
 *   sovrium secret remove <NAME> [--project <dir>]
 *
 * The value is read from standard input only: a value on the command line is
 * refused, since anyone on the machine can read the process list. Only a name
 * the app declares is accepted. No value is ever printed or logged.
 */

import { resolve } from 'node:path'
import { defineFlags, flag, parseFlags } from '@/cli/runtime/flag-schema'
import { stopCommand, type CommandArgs } from '@/cli/runtime/run-command'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { readSecretStore, writeSecretStore } from './secret-store'

/** One declared variable, as `list` prints it. */
interface DeclaredSecret {
  readonly name: string
  readonly service?: string
}

/** What a `set`, `list` or `remove` was asked for. */
interface SecretRequest {
  readonly verb: string
  readonly operands: readonly string[]
  readonly projectDir: string
  readonly json: boolean
}

/** The flags `set`, `list` and `remove` read. */
export const secretFlags = defineFlags({
  project: flag.value('--project'),
  json: flag.switch('--json'),
})

/** The value of `--project`, the `--json` switch and the operands after the verb. */
const readRequest = (verb: string, args: CommandArgs): SecretRequest => {
  const flags = parseFlags(secretFlags, args.argv)
  // `positionalArgs` starts with the verb; a value of `--project` is not an operand.
  const operands = (args.positionalArgs ?? [])
    .slice(1)
    .filter((word) => flags.project === undefined || word !== flags.project)
  return {
    verb,
    operands,
    projectDir: resolve(process.cwd(), flags.project ?? process.env['SOVRIUM_PROJECT_DIR'] ?? '.'),
    json: flags.json,
  }
}

/** The variables the project's app declares, in the order it declares them. */
const declaredSecrets = async (projectDir: string): Promise<readonly DeclaredSecret[]> => {
  const { discoverDefaultConfigFile } = await import('@/infrastructure/config/config-discovery')
  const found = await discoverDefaultConfigFile(projectDir)
  if (found === undefined) {
    return stopCommand(
      1,
      `Error: No app config found in ${projectDir}. Name the project with --project.`
    )
  }
  const { loadConfigForValidationWithSources } = await import('./validate')
  const { parsed } = await loadConfigForValidationWithSources(resolve(projectDir, found))
  const env = (parsed as { readonly env?: unknown } | undefined)?.env
  return (Array.isArray(env) ? env : []).flatMap((entry: unknown) => {
    const declared = entry as { readonly key?: unknown; readonly description?: unknown }
    return typeof declared.key === 'string'
      ? [
          {
            name: declared.key,
            ...(typeof declared.description === 'string' ? { service: declared.description } : {}),
          },
        ]
      : []
  })
}

/** Refuse a name the app does not declare, naming those it does. */
const requireDeclared = (name: string, declared: readonly DeclaredSecret[]): void => {
  if (declared.some((secret) => secret.name === name)) return
  const names = declared.map((secret) => secret.name).join(', ')
  stopCommand(
    1,
    `Error: This app declares no secret named ${name}.\n\n` +
      (names === ''
        ? '  It declares none: add the variable under env: in its configuration first.'
        : `  It declares: ${names}.`)
  )
}

/** The value given on standard input, without its final line end; refused when empty. */
const readValue = async (): Promise<string> => {
  const text = await Bun.stdin.text()
  const value = text.replace(/\r?\n$/, '')
  return value === ''
    ? stopCommand(
        1,
        'Error: No value on standard input. Pipe the value in: it is never read from the command line.'
      )
    : value
}

const setSecret = async (request: SecretRequest): Promise<void> => {
  const [name, ...extra] = request.operands
  if (extra.length > 0) {
    stopCommand(
      1,
      'Error: A value on the command line is refused: anyone on this machine can read it in the process list.\n\n' +
        '  Nothing was stored. Pipe the value in on standard input instead.'
    )
  }
  if (name === undefined)
    return stopCommand(1, 'Error: Name the secret: sovrium secret set <NAME>.')
  requireDeclared(name, await declaredSecrets(request.projectDir))
  const value = await readValue()
  const kept = await readSecretStore(request.projectDir)
  await writeSecretStore(request.projectDir, { ...kept, [name]: value })
  printStderr(`${name} is set. The app reads it the next time it starts.`)
}

const removeSecret = async (request: SecretRequest): Promise<void> => {
  const [name] = request.operands
  if (name === undefined)
    return stopCommand(1, 'Error: Name the secret: sovrium secret remove <NAME>.')
  requireDeclared(name, await declaredSecrets(request.projectDir))
  const kept = await readSecretStore(request.projectDir)
  await writeSecretStore(
    request.projectDir,
    Object.fromEntries(Object.entries(kept).filter(([kept_]) => kept_ !== name))
  )
  printStderr(`${name} is removed. The app reads it as unset the next time it starts.`)
}

const listSecrets = async (request: SecretRequest): Promise<void> => {
  const declared = await declaredSecrets(request.projectDir)
  const kept = await readSecretStore(request.projectDir)
  const rows = declared.map((secret) => ({
    ...secret,
    isSet: kept[secret.name] !== undefined,
  }))
  if (request.json) {
    printLine(JSON.stringify(rows))
    return
  }
  rows.forEach((row) =>
    printLine(
      `${row.isSet ? 'set    ' : 'not set'}  ${row.name}${row.service === undefined ? '' : `  ${row.service}`}`
    )
  )
}

/** Run `sovrium secret set`, `list` or `remove`. */
export const handleProjectSecretCommand = async (
  verb: 'set' | 'list' | 'remove',
  args: CommandArgs
): Promise<void> => {
  const request = readRequest(verb, args)
  if (verb === 'set') return setSecret(request)
  if (verb === 'remove') return removeSecret(request)
  return listSecrets(request)
}
