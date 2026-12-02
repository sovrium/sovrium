/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { holdsTemplate } from '../../open-trigger-service'
import { describeThrough, type ReachedStep } from '../../reachable-steps-service'
import { stepRootsOf, type StepRoot } from '../../step-roots-service'

/**
 * What an `ssh/command` step may pass to its command, refused at validation
 * (the command text itself is held by its schema):
 *
 *   - a `connection` that is not an `ssh` connection of the app;
 *   - an argument or an input reading `$env`: a secret on a command line is
 *     visible to every process of the host;
 *   - in an automation anyone may start (`open-trigger-service`), or an action
 *     template offered to AI clients, an argument or an input holding any
 *     template. A value is not traced from the trigger to the step: an earlier
 *     step's output, `this`, `lookup` or a helper can carry a stranger's value
 *     without naming it, so the rule fails closed and such a root passes
 *     literals only.
 *
 * Every step a root can run is judged as part of it: its own steps, and those
 * reached through an action template (its variables substituted as a run
 * substitutes them) or a called automation (`reachable-steps-service`). Every
 * template is also judged on its own, so a secret in a template nothing runs
 * yet is refused too.
 *
 * Each message names the step, the root, and what the step was reached
 * through. Runs over the config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

const isSshStep = (step: RawRecord): boolean => step['type'] === 'ssh'

/** Every string a value holds, at any depth. */
const stringsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (isRecord(value)) return Object.values(value).flatMap(stringsOf)
  return []
}

/** The first `$env.NAME` the strings read, or `undefined`. */
const envReadOf = (strings: readonly string[]): string | undefined =>
  strings
    .map((text) => /\$env\.([A-Za-z_][A-Za-z0-9_]*)/.exec(text)?.[1])
    .find((name) => name !== undefined)

/** The names of the app's `ssh` connections. */
const sshConnectionNames = (config: RawRecord): ReadonlySet<string> =>
  new Set(
    (Array.isArray(config['connections']) ? config['connections'] : [])
      .filter(isRecord)
      .filter((connection) => connection['type'] === 'ssh')
      .map((connection) => String(connection['name']))
  )

const stepRefusals = (
  root: StepRoot,
  { step, through }: ReachedStep,
  hosts: ReadonlySet<string>
): readonly string[] => {
  const where = `Step '${String(step['name'] ?? '(unnamed)')}' of ${root.label}${describeThrough(through)}`
  const props = isRecord(step['props']) ? step['props'] : {}
  const { connection } = props
  const notSsh =
    typeof connection === 'string' && !hosts.has(connection)
      ? [`${where} names connection '${connection}', which is not an ssh connection.`]
      : []
  const passed = [...stringsOf(props['args']), ...stringsOf(props['stdin'])]
  const secret = envReadOf(passed)
  const secretRefusal =
    secret === undefined
      ? []
      : [
          `${where} passes $env.${secret} to a command: a secret on a command line is visible to every process of the host.`,
        ]
  const templated = holdsTemplate(props['args']) || holdsTemplate(props['stdin'])
  const open = templated ? root.openReason() : undefined
  const openRefusal =
    open === undefined
      ? []
      : [
          `${where} passes run data to a command on a host, and anyone may start the ${root.noun} (${open}): give the command literal arguments, or start it from a trigger only the team can fire.`,
        ]
  return [...notSsh, ...secretRefusal, ...openRefusal]
}

/**
 * Refuse every `ssh` step naming no `ssh` connection, passing a secret to its
 * command, or passing it run data while anyone may start the run it is part of.
 *
 * @returns one message per refusal, empty when every ssh step is sound
 */
export function validateSshCommandSteps(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const hosts = sshConnectionNames(config)
  const messages = stepRootsOf(config, isSshStep).flatMap((root) =>
    root.steps
      .filter((reached) => isSshStep(reached.step))
      .flatMap((reached) => stepRefusals(root, reached, hosts))
  )
  return [...new Set(messages)]
}
