/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  inlineStepsOf,
  stepWalkerOf,
  type StepOwner,
  type StepWalker,
} from '@/domain/models/app/automations/reachable-steps-service'
import {
  SOVRIUM_SELF_SEED_VAR,
  parseSovriumSelfSeed,
  selfSeedGateAllows,
  type SelfSeedGate,
} from '@/domain/models/process-env/self-seed'
import type { App } from '@/domain/models/app'

/**
 * The boot half of the `app/seed` switch: which automations the server does
 * not schedule at all, because they hold an `app/seed` step whose mode
 * `SOVRIUM_SELF_SEED` does not allow.
 *
 * An automation is withheld WHOLE — none of its triggers is armed, it is absent
 * from every listing, and it can be triggered by nobody — rather than
 * scheduled and failed at its first run: a customer app built from a template
 * that ships a nightly reset must neither wipe itself nor collect a failed run
 * every night. That is why the step's `mode` is literal: it is read here,
 * before any run exists.
 *
 * "Holds" means every step the automation can run (`reachable-steps-service`):
 * its own steps at any depth (a `path` branch, a `loop` body), and the steps
 * it reaches through an action template or a call to another automation, so
 * moving the step into a template or a called automation changes nothing.
 */

/** One `app/seed` step an automation can run: its mode, and what it is reached through. */
interface SeedStep {
  readonly mode: string
  readonly through: readonly StepOwner[]
}

const isSeedStep = (step: Readonly<Record<string, unknown>>): boolean =>
  step['type'] === 'app' && step['operator'] === 'seed'

const seedStepsOf = (walker: StepWalker, automation: unknown): readonly SeedStep[] =>
  isRecord(automation)
    ? walker
        .fromAutomation(automation)
        .filter(({ step }) => isSeedStep(step))
        .map(({ step, through }) => {
          const props = isRecord(step['props']) ? step['props'] : {}
          return { mode: String(props['mode'] ?? ''), through }
        })
    : []

/**
 * The modes of the `app/seed` steps an automation of `app` can run, through
 * templates and calls too, in the order they are reached; empty when it runs
 * none.
 */
export const appSeedModesOf = (app: unknown, automation: unknown): readonly string[] =>
  seedStepsOf(stepWalkerOf(app), automation).map((step) => step.mode)

/** An automation the server does not schedule, and the modes the switch refused. */
export interface WithheldSelfSeedAutomation {
  readonly automation: string
  readonly refusedModes: readonly string[]
  /** The template or automation the first refused step is reached through, when it is not the automation's own. */
  readonly through?: StepOwner
}

/**
 * The one line the server prints at boot for an automation it does not
 * schedule. It names the automation and the variable, and says what would
 * schedule it. It names no other automation, so each line is about one.
 */
export const selfSeedBootNotice = (
  withheld: WithheldSelfSeedAutomation,
  gate: SelfSeedGate
): string => {
  const modes = withheld.refusedModes.map((mode) => `'${mode}'`).join(', ')
  const reason =
    gate === 'off'
      ? `${SOVRIUM_SELF_SEED_VAR} is not set on this host`
      : `${SOVRIUM_SELF_SEED_VAR} allows only 'if-empty' and 'upsert' unless it is set to reset`
  const through =
    withheld.through === undefined
      ? ''
      : withheld.through.kind === 'template'
        ? ' (reached through an action template)'
        : ' (reached through a called automation)'
  return (
    `Automation '${withheld.automation}' is not scheduled: its app/seed step${through} asks for mode ${modes}, ` +
    `and ${reason}.`
  )
}

/**
 * The app with every automation the switch withholds taken out, and those
 * automations with the modes refused. An app with nothing withheld is
 * returned as it came.
 */
export const withholdSelfSeedAutomations = <T extends App>(
  app: T,
  gate: SelfSeedGate
): { readonly app: T; readonly withheld: readonly WithheldSelfSeedAutomation[] } => {
  const automations = app.automations ?? []
  // An app declaring no app/seed step anywhere pays no walk.
  const written = [automations.map((a) => a.actions), (app.actions ?? []).map((t) => t.action)]
  if (!inlineStepsOf(written).some(isSeedStep)) return { app, withheld: [] }
  const walker = stepWalkerOf(app)
  const verdicts = automations.map((automation) => {
    const refused = seedStepsOf(walker, automation).filter(
      (step) => !selfSeedGateAllows(gate, step.mode)
    )
    return { automation, refused, refusedModes: refused.map((step) => step.mode) }
  })
  const withheld = verdicts
    .filter((verdict) => verdict.refusedModes.length > 0)
    .map((verdict): WithheldSelfSeedAutomation => {
      const through = verdict.refused[0]?.through.at(0)
      return {
        automation: verdict.automation.name,
        refusedModes: [...new Set(verdict.refusedModes)],
        ...(through === undefined ? {} : { through }),
      }
    })
  if (withheld.length === 0) return { app, withheld }
  const kept = verdicts
    .filter((verdict) => verdict.refusedModes.length === 0)
    .map((verdict) => verdict.automation)
  return { app: { ...app, automations: kept }, withheld }
}

/**
 * {@link withholdSelfSeedAutomations} under the host's own `SOVRIUM_SELF_SEED`,
 * with the boot notice each withheld automation owes the operator.
 */
export const withholdSelfSeedAutomationsForHost = <T extends App>(
  app: T,
  env: Readonly<Record<string, string | undefined>>
): { readonly app: T; readonly notices: readonly string[] } => {
  const gate = parseSovriumSelfSeed(env)
  const { app: kept, withheld } = withholdSelfSeedAutomations(app, gate)
  return { app: kept, notices: withheld.map((entry) => selfSeedBootNotice(entry, gate)) }
}
