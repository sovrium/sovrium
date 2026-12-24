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
import { rawTriggersOf } from '../../trigger-entries-service'

/**
 * What a `computer` step may not read from run data, refused at validation
 * ([internal ref] D6): in an automation anyone may start (`open-trigger-service`), or
 * an action template offered to AI clients, every prop that names a place or
 * a target holds no template. Any caller could otherwise choose which file of
 * the person's folder the app reads, overwrites, moves, sends to a bucket or
 * opens on her screen, and an earlier step's output can carry the caller's
 * value without naming it, so such a root names its places literally.
 *
 * The places are a file's `path`, a destination `to`, a bucket `key`, an
 * `open` step's `url`, and the names `folder`, `toFolder` and `bucket` (the
 * folder grammar and the bucket check already refuse a template there; they
 * are judged here too, so the message names the prop whatever refuses first).
 * The text a step writes (`content`) and a notification's words stay free:
 * they are text, never a place reached.
 *
 * Every step a root can run is judged as part of it (`reachable-steps-service`),
 * and each message names the root, the step, what it was reached through and
 * the prop. Runs over the config as written. Pure.
 *
 * The one exception keeps "file this scan" possible ([internal ref] D6): in an
 * automation every trigger of which is a `folder` trigger on one folder, a
 * step of its own (never one reached through a template or a call) may name
 * the file that arrived, `{{trigger.data.file.path}}` as the source `path` of
 * a `read`, `move`, `copy` or `import` in that very folder written literally,
 * and may place it under its own name, `{{trigger.data.file.name}}` as the
 * last segment of an otherwise literal destination (`to` of a `move` or a
 * `copy`, `path` of an `export`, `key` of an `import`). Such a step refuses
 * `replace: true`: a stranger's file never replaces the owner's.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The props of a `computer` step that name a place or a target. */
const PLACE_PROPS = ['folder', 'path', 'to', 'toFolder', 'bucket', 'key', 'url'] as const

const isComputerStep = (step: RawRecord): boolean => step['type'] === 'computer'

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The arriving file, named whole: `{{trigger.data.file.path}}`. */
const ARRIVING_PATH = /^\{\{\s*trigger\.data\.file\.path\s*\}\}$/

/** A literal place ending on the arriving file's own name: `processed/{{trigger.data.file.name}}`. */
const UNDER_ITS_NAME = /^(?:[^{}]+\/)?\{\{\s*trigger\.data\.file\.name\s*\}\}$/

/** The operators whose `path` is the file they take, and the prop each one places it at. */
const SOURCE_PROPS: Readonly<Record<string, string | undefined>> = {
  read: undefined,
  move: 'to',
  copy: 'to',
  import: 'key',
}

/** The folder every trigger of `root` watches, when each one is a `folder` trigger on it. */
const arrivalFolderOf = (root: StepRoot): string | undefined => {
  if (root.noun !== 'automation') return undefined
  const triggers = rawTriggersOf(root.written)
  const folders = new Set(
    triggers.map((trigger) => (trigger['type'] === 'folder' ? trigger['folder'] : undefined))
  )
  const [folder] = [...folders]
  return triggers.length > 0 && folders.size === 1 && typeof folder === 'string'
    ? folder
    : undefined
}

/**
 * The templated place props of a step that the exception lets through, each
 * placing the arriving file of `folder`: its source `path`, and the
 * destination that keeps its own name.
 */
const arrivingFileProps = (
  step: RawRecord,
  props: RawRecord,
  folder: string
): readonly string[] => {
  const operator = String(step['operator'] ?? '')
  if (operator === 'export') return matches(UNDER_ITS_NAME, props['path']) ? ['path'] : []
  const takesSource = operator in SOURCE_PROPS && props['folder'] === folder
  if (!takesSource || !matches(ARRIVING_PATH, props['path'])) return []
  const destination = SOURCE_PROPS[operator]
  return destination !== undefined && matches(UNDER_ITS_NAME, props[destination])
    ? ['path', destination]
    : ['path']
}

/** Is `value` a string `pattern` matches? */
const matches = (pattern: Readonly<RegExp>, value: unknown): boolean =>
  typeof value === 'string' && pattern.test(value)

/** The refusal of `replace: true` on a step placing the arriving file of `folder`. */
const replaceRefusal = (where: string, operator: string, folder: string, open: string): string =>
  `${where}: the computer/${operator} places the file that arrived in the folder "${folder}" and says replace: true, and whoever fills that folder chooses the file's name (${open}): remove replace, so a file someone else named never replaces one already there.`

/** The folder whose arriving file a step reached directly may name, and the props it names it in. */
const exceptionOf = (
  root: StepRoot,
  step: RawRecord,
  props: RawRecord,
  direct: boolean
): { readonly folder: string | undefined; readonly excepted: readonly string[] } => {
  const folder = direct ? arrivalFolderOf(root) : undefined
  return { folder, excepted: folder === undefined ? [] : arrivingFileProps(step, props, folder) }
}

const stepRefusals = (root: StepRoot, { step, through }: ReachedStep): readonly string[] => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const { folder, excepted } = exceptionOf(root, step, props, through.length === 0)
  const templated = PLACE_PROPS.filter(
    (prop) => holdsTemplate(props[prop]) && !excepted.includes(prop)
  )
  const replaces = excepted.length > 0 && props['replace'] === true
  const open = templated.length === 0 && !replaces ? undefined : root.openReason()
  if (open === undefined) return []
  const where = `${capitalised(root.label)}, step '${String(step['name'] ?? '(unnamed)')}'${describeThrough(through)}`
  const operator = String(step['operator'] ?? '')
  return [
    ...(replaces ? [replaceRefusal(where, operator, String(folder), open)] : []),
    ...templated.map(
      (prop) =>
        `${where}: the computer/${operator} ${prop} holds a template, and anyone may start the ${root.noun} (${open}): write the ${prop} literally, or start it from a trigger only the team can fire.`
    ),
  ]
}

/**
 * Refuse every `computer` step taking a templated place while anyone may
 * start the run it is part of.
 *
 * @returns one message per refused prop, empty when every step names its places literally
 */
export function validateComputerPlaceTemplates(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const messages = stepRootsOf(config, isComputerStep).flatMap((root) =>
    root.steps
      .filter((reached) => isComputerStep(reached.step))
      .flatMap((reached) => stepRefusals(root, reached))
  )
  return [...new Set(messages)]
}
