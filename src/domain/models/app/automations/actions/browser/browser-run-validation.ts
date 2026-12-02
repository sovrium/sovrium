/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseDuration } from '@/domain/kernel/time/parse-duration'
import {
  inlineStepsOf,
  stepWalkerOf,
  type ReachedStep,
  type StepOwner,
} from '@/domain/models/app/automations/reachable-steps-service'
import { envReferencesIn } from '@/domain/models/app/env-reference-service'
import { hostOf, isAllowedHost, writtenOutUrl } from './browser-host-service'
import { LOCATOR_KINDS } from './step-locator'

/**
 * The rules of a `browser/run` step that are refused before the app starts,
 * each naming the automation or action template, the action and the browser
 * step.
 *
 * They read the steps an automation or a template can run
 * (`reachable-steps-service`): a step written in an action template is judged
 * with the template's own variables, and again with the `$vars` of each step
 * using it, the refusal then adding the automation (or template) whose
 * `$vars` produced it.
 *
 * Two of them the schema also holds — a locator with exactly one way of
 * finding its element, and `confirm` only on an irreversible click — and are
 * repeated here for one reason: the schema reports a POSITION in the config,
 * and the person reading it needs the NAME of the automation they wrote. This
 * runs over the raw config before the decode, so its message is the one read.
 * The third — a written-out `goto` must stay on `allowedHosts` — has no schema
 * home at all: it relates two props of the action. Nor has the fourth — a
 * `goto` address reads only a variable `app.env` declares `secret: false` —
 * which relates the step to the app's `env` declarations.
 *
 * {@link browserHoldRefusals} needs the operator's `BROWSER_HOLD_MAX_MS` and
 * is run at boot; it reads automations only, since a hold beyond the limit
 * is capped at run. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** A `browser/run` action, with how a refusal names where it is. */
interface BrowserRunAt {
  /** `Automation 'x', action 'browse'`, or `Action template 'y', action 'browse'`. */
  readonly owner: string
  /** `, through automation 'z'` when the `$vars` of a step using the template shaped it. */
  readonly through: string
  readonly action: RawRecord
}

const isBrowserRun = (step: RawRecord): boolean =>
  step['type'] === 'browser' && step['operator'] === 'run'

const nameOf = (entry: RawRecord): string => String(entry['name'] ?? '(unnamed)')

const actionLabel = (action: RawRecord): string => `action '${nameOf(action)}'`

/** Every `browser/run` action of the config, with its automation's name. */
const browserRunsOfConfig = (config: unknown): readonly BrowserRunAt[] => {
  const automations = isRecord(config) ? config['automations'] : undefined
  if (!Array.isArray(automations)) return []
  return automations.filter(isRecord).flatMap((automation) =>
    inlineStepsOf(automation['actions'])
      .filter(isBrowserRun)
      .map((action) => ({
        owner: `Automation '${nameOf(automation)}', ${actionLabel(action)}`,
        through: '',
        action,
      }))
  )
}

const listOf = (config: RawRecord, key: 'actions' | 'automations'): readonly RawRecord[] => {
  const list = config[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

/** Where a step reached from `root` is named: by the template declaring it, or by the root. */
const reachedAt = (
  root: StepOwner,
  reached: ReachedStep,
  templateActionNames: ReadonlyMap<string, string>
): BrowserRunAt | undefined => {
  const declaring = reached.through.at(-1)
  // A step of a called automation is that automation's own, judged as its root.
  if (declaring?.kind === 'automation') return undefined
  if (declaring === undefined) {
    const noun = root.kind === 'template' ? 'Action template' : 'Automation'
    return {
      owner: `${noun} '${root.name}', ${actionLabel(reached.step)}`,
      through: '',
      action: reached.step,
    }
  }
  const caller = reached.through.at(-2) ?? root
  // A template's own action runs under the name of the step using it: name it as declared.
  const action = templateActionNames.get(declaring.name) ?? nameOf(reached.step)
  return {
    owner: `Action template '${declaring.name}', action '${action}'`,
    through: `, through ${caller.kind === 'template' ? 'action template' : 'automation'} '${caller.name}'`,
    action: reached.step,
  }
}

/**
 * Every `browser/run` action an automation or an action template can run,
 * through templates and calls (`reachable-steps-service`), each once per set
 * of variables it is run with.
 */
const reachedBrowserRuns = (config: unknown): readonly BrowserRunAt[] => {
  if (!isRecord(config)) return []
  const automations = listOf(config, 'automations')
  const templates = listOf(config, 'actions')
  const written = [
    ...automations.map((automation) => automation['actions']),
    ...templates.map((template) => template['action']),
  ]
  if (!inlineStepsOf(written).some(isBrowserRun)) return []
  const walker = stepWalkerOf(config)
  const templateActionNames = new Map(
    templates.flatMap((template) => {
      const { action } = template
      return isRecord(action) && isBrowserRun(action)
        ? [[nameOf(template), nameOf(action)] as const]
        : []
    })
  )
  const roots = [
    ...templates.map((template) => ({
      root: { kind: 'template' as const, name: nameOf(template) },
      steps: walker.fromTemplate(template),
    })),
    ...automations.map((automation) => ({
      root: { kind: 'automation' as const, name: nameOf(automation) },
      steps: walker.fromAutomation(automation),
    })),
  ]
  return roots.flatMap(({ root, steps }) =>
    steps
      .filter((reached) => isBrowserRun(reached.step))
      .flatMap((reached) => reachedAt(root, reached, templateActionNames) ?? [])
  )
}

const stepsOf = (action: RawRecord): readonly RawRecord[] => {
  const props = isRecord(action['props']) ? action['props'] : {}
  return Array.isArray(props['steps']) ? props['steps'].filter(isRecord) : []
}

const allowedHostsOf = (action: RawRecord): readonly string[] => {
  const props = isRecord(action['props']) ? action['props'] : {}
  const hosts = props['allowedHosts']
  return Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string') : []
}

/** `Automation 'x', action 'browse', browser step 3 (click)`, then where its `$vars` came from. */
const where = (at: BrowserRunAt, step: RawRecord, index: number): string => {
  const label = typeof step['label'] === 'string' ? ` "${step['label']}"` : ''
  return `${at.owner}, browser step ${String(index + 1)} (${String(step['do'] ?? '?')}${label})${at.through}`
}

/** Why a locator is refused, or `undefined`. */
const locatorRefusal = (locator: unknown): string | undefined => {
  if (!isRecord(locator)) return undefined
  const kinds = LOCATOR_KINDS.filter((kind) => locator[kind] !== undefined)
  if (kinds.length !== 1 || (locator['name'] !== undefined && locator['role'] === undefined)) {
    return 'a locator takes exactly one of `role`, `label`, `text`, `placeholder`, `testId` and `selector`; `name` requires `role`'
  }
  return undefined
}

/** The locators a step names: its target, and the `fields` of an `extract`. */
const locatorsOf = (step: RawRecord): readonly unknown[] => [
  step['target'],
  ...(isRecord(step['fields']) ? Object.values(step['fields']) : []),
]

/** Why one step is refused, or `undefined`. */
const stepRefusal = (step: RawRecord, allowedHosts: readonly string[]): string | undefined => {
  const locator = locatorsOf(step)
    .map(locatorRefusal)
    .find((reason) => reason !== undefined)
  if (locator !== undefined) return locator
  if (step['confirm'] !== undefined && step['irreversible'] !== true) {
    return '`confirm` is only allowed on a click marked `irreversible: true`'
  }
  const url = step['do'] === 'goto' ? writtenOutUrl(step['url']) : undefined
  if (url !== undefined && !isAllowedHost(url, allowedHosts)) {
    return `${url} goes to ${hostOf(url)}, which is not in allowedHosts (${allowedHosts.join(', ')}). Add the host to allowedHosts, or go to a page on a listed host.`
  }
  return undefined
}

/** The keys `app.env` declares, and those of them declared `secret: false`. */
interface EnvDeclarations {
  readonly declared: ReadonlySet<string>
  readonly plain: ReadonlySet<string>
}

const keysOf = (entries: readonly RawRecord[]): ReadonlySet<string> =>
  new Set(entries.map((entry) => entry['key']).filter((key) => typeof key === 'string'))

const envDeclarationsOf = (config: unknown): EnvDeclarations => {
  const env = isRecord(config) && Array.isArray(config['env']) ? config['env'].filter(isRecord) : []
  return {
    declared: keysOf(env),
    plain: keysOf(env.filter((entry) => entry['secret'] === false)),
  }
}

/** The variables a `goto` step's `url` reads, in order of first appearance. */
const gotoEnvReads = (step: RawRecord): readonly string[] =>
  step['do'] === 'goto' && typeof step['url'] === 'string' ? envReferencesIn(step['url']) : []

/** `$env` read otherwise than as `$env.NAME` (`{{lookup $env "NAME"}}`, `{{$env.[NAME]}}`). */
const UNNAMED_ENV_READ = /\$env(?![A-Za-z0-9_])(?!\.[A-Z][A-Z0-9_]*)/

/** Whether a `goto` step's `url` reads `$env` without naming the variable. */
const gotoReadsUnnamedEnv = (step: RawRecord): boolean =>
  step['do'] === 'goto' && typeof step['url'] === 'string' && UNNAMED_ENV_READ.test(step['url'])

/**
 * A `goto` address is recorded in the trace and the run output, so it may read
 * only a variable declared `secret: false`. An undeclared one is left to the
 * check every `$env` reference meets (`env-reference-validation.ts`). An
 * address reading `$env` without naming a variable may read any of them, so it
 * is refused while any declared variable is a secret.
 */
const gotoEnvRefusals = (
  at: BrowserRunAt,
  step: RawRecord,
  index: number,
  env: EnvDeclarations
): readonly string[] => [
  ...gotoEnvReads(step)
    .filter((name) => env.declared.has(name) && !env.plain.has(name))
    .map(
      (name) =>
        `${where(at, step, index)} reads $env.${name} in \`url\`, but ${name} is not declared \`secret: false\`. A goto address is shown in the run's trace and output: declare ${name} \`secret: false\` if it holds no credential, or type the secret with a fill step.`
    ),
  ...(gotoReadsUnnamedEnv(step) && [...env.declared].some((name) => !env.plain.has(name))
    ? [
        `${where(at, step, index)} reads $env in \`url\` without naming a variable, so it can read a secret one. A goto address is shown in the run's trace and output: name each variable as $env.NAME, declared \`secret: false\`, or type the secret with a fill step.`,
      ]
    : []),
]

/** Every refusal of one browser action's steps. */
const refusalsAt = (at: BrowserRunAt, env: EnvDeclarations): readonly string[] => {
  const allowedHosts = allowedHostsOf(at.action)
  return stepsOf(at.action).flatMap((step, index) => {
    const refusal = stepRefusal(step, allowedHosts)
    return [
      ...(refusal === undefined ? [] : [`${where(at, step, index)}: ${refusal}`]),
      ...gotoEnvRefusals(at, step, index, env),
    ]
  })
}

/**
 * Refuse every browser step whose locator is ambiguous, whose `confirm` sits
 * on a click not marked irreversible, whose written-out `goto` leaves
 * `allowedHosts`, or whose `goto` address reads a variable not declared
 * `secret: false`: in an automation or an action template, a template's step
 * judged with its own variables and with those of each step using it. A
 * refusal the template's own variables already produce is not repeated for
 * each caller. The `env` declarations are read from `config` itself.
 *
 * @returns one message per refusal, empty when every step is valid
 */
export function validateBrowserRuns(config: unknown): readonly string[] {
  const env = envDeclarationsOf(config)
  const runs = reachedBrowserRuns(config)
  const own = new Set(runs.filter((at) => at.through === '').flatMap((at) => refusalsAt(at, env)))
  const throughCallers = runs
    .filter((at) => at.through !== '')
    .flatMap((at) => {
      // The same refusals in the same order, each with and without the caller named.
      const shaped = refusalsAt(at, env)
      return refusalsAt({ ...at, through: '' }, env).flatMap((message, position) =>
        own.has(message) ? [] : [shaped[position] ?? message]
      )
    })
  return [...new Set([...own, ...throughCallers])]
}

/** The hold a `confirm` asks for, in milliseconds, or `undefined` when it names none. */
const confirmHoldMs = (step: RawRecord): number | undefined => {
  const confirm = isRecord(step['confirm']) ? step['confirm'] : undefined
  const timeout = confirm?.['timeout']
  if (typeof timeout !== 'string') return undefined
  const ms = parseDuration(timeout.replace(/\s+/g, ''))
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * Refuse every `confirm` whose `timeout` would hold the browser longer than the
 * operator allows (`BROWSER_HOLD_MAX_MS`).
 *
 * @returns one message per refused step
 */
export function browserHoldRefusals(config: unknown, holdMaxMs: number): readonly string[] {
  return browserRunsOfConfig(config).flatMap((at) =>
    stepsOf(at.action).flatMap((step, index) => {
      const hold = confirmHoldMs(step)
      return hold === undefined || hold <= holdMaxMs
        ? []
        : [
            `${where(at, step, index)}: confirm.timeout holds the browser for ${String(hold)} ms, longer than the ${String(holdMaxMs)} ms the operator allows (BROWSER_HOLD_MAX_MS). Shorten the timeout, or raise BROWSER_HOLD_MAX_MS.`,
          ]
    })
  )
}
