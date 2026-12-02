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
 * What a `transfer` step may name, refused at validation:
 *
 *   - a `connection` that is not an `sftp` or `ftp` connection of the app;
 *   - in an automation anyone may start (`open-trigger-service`), or an action
 *     template offered to AI clients, a path (`path`, `from`, `to`) holding
 *     any template. Any caller could otherwise choose which file of the
 *     partner's server the app reads, writes, moves or removes, and an earlier
 *     step's output can carry her value without naming it, so such a root
 *     names its paths literally.
 *
 * Every step a root can run is judged as part of it: its own steps, and those
 * reached through an action template (its variables substituted as a run
 * substitutes them) or a called automation (`reachable-steps-service`).
 *
 * Each message names the root, the step, what the step was reached through
 * and the prop. Runs over the config as written. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

const PATH_PROPS = ['path', 'from', 'to'] as const

const isTransferStep = (step: RawRecord): boolean => step['type'] === 'transfer'

/** The names of the app's `sftp` and `ftp` connections. */
const fileServerNames = (config: RawRecord): ReadonlySet<string> =>
  new Set(
    (Array.isArray(config['connections']) ? config['connections'] : [])
      .filter(isRecord)
      .filter((connection) => connection['type'] === 'sftp' || connection['type'] === 'ftp')
      .map((connection) => String(connection['name']))
  )

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const stepRefusals = (
  root: StepRoot,
  { step, through }: ReachedStep,
  servers: ReadonlySet<string>
): readonly string[] => {
  const where = `${capitalised(root.label)}, step '${String(step['name'] ?? '(unnamed)')}'${describeThrough(through)}`
  const props = isRecord(step['props']) ? step['props'] : {}
  const { connection } = props
  const unknownServer =
    typeof connection === 'string' && !servers.has(connection)
      ? [
          `${where}: connection '${connection}' is not an sftp or ftp connection of app.connections[]`,
        ]
      : []
  const templated = PATH_PROPS.filter((prop) => holdsTemplate(props[prop]))
  const open = templated.length === 0 ? undefined : root.openReason()
  const openPaths =
    open === undefined
      ? []
      : templated.map(
          (prop) =>
            `${where}: the transfer ${prop} holds a template, and anyone may start the ${root.noun} (${open}): name the path literally, or start it from a trigger only the team can fire.`
        )
  return [...unknownServer, ...openPaths]
}

/**
 * Refuse every `transfer` step naming no file-server connection, or taking a
 * templated path while anyone may start the run it is part of.
 *
 * @returns one message per refusal, empty when every transfer step is sound
 */
export function validateTransferSteps(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const servers = fileServerNames(config)
  const messages = stepRootsOf(config, isTransferStep).flatMap((root) =>
    root.steps
      .filter((reached) => isTransferStep(reached.step))
      .flatMap((reached) => stepRefusals(root, reached, servers))
  )
  return [...new Set(messages)]
}
