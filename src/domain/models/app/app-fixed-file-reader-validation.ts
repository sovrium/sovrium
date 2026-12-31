/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { servesOrganizations } from './auth/organizations-service'
import { classifyPermissionRung, toPermissionValue } from './auth/permission-evaluation'
import { isAdminEquivalent } from './auth/roles'
import { requiredManualTriggerRole } from './automations/manual-trigger-role-service'
import {
  describeThrough,
  stepWalkerOf,
  type ReachedStep,
} from './automations/reachable-steps-service'
import { triggerOfType } from './automations/trigger-entries-service'
import { isPublicBucketFile } from './buckets/bucket-file-access-validation'
import { visibilityOf } from './pages/component-session-visibility-service'
import { collectComponents } from './pages/components/component-field-references'
import type { App } from '@/domain/models/app'

/**
 * A fixed file of a private bucket, named where a customer would read it, in an
 * app serving several organisations.
 *
 * The operator put such a file there (a template, the document a page always
 * shows), so it belongs to no organisation, and staff alone read it: a member
 * finds nothing on the page, and a run she starts by hand is refused the file.
 * An app that worked before it served organisations is accepted as it was, so
 * its author is told, once for each place.
 *
 * Nothing is said of a public bucket, of a page, a component or a start only
 * administrators have, of an automation serving every organisation or started by no person, nor
 * of a key a template fills: nobody knows whose file that is before it runs. A
 * step naming a key without its bucket is not judged either. Pure.
 */

type Automation = NonNullable<App['automations']>[number]
type Raw = Readonly<Record<string, unknown>>

interface FixedFile {
  readonly key: string
  readonly bucket: string
}

/** The props of a step that name a file it reads, at any depth of theirs. */
const FILE_PROPS = [
  'attachments',
  'file',
  'footer',
  'header',
  'image',
  'images',
  'input',
  'inputs',
  'steps',
  'template',
] as const

/** The steps naming the file they read in their own props, and the prop holding its key. */
const KEY_PROP_OF_STEP: Readonly<Record<string, 'key' | 'source'>> = {
  'ai/transcribe': 'source',
  'computer/export': 'key',
  'computer/print': 'key',
}

const isWrittenOut = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !value.includes('{{') && !value.includes('$')

const fixedFile = (key: unknown, bucket: unknown): readonly FixedFile[] =>
  isWrittenOut(key) && isWrittenOut(bucket) ? [{ key, bucket }] : []

/** Every `{ key, bucket }` a value holds, at any depth. */
const fixedFilesIn = (value: unknown): readonly FixedFile[] => {
  if (Array.isArray(value)) return value.flatMap(fixedFilesIn)
  if (!isRecord(value)) return []
  const own = fixedFile(value['key'], value['bucket'])
  return own.length > 0 ? own : Object.values(value).flatMap(fixedFilesIn)
}

const filesReadBy = (step: Raw): readonly FixedFile[] => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const keyProp = KEY_PROP_OF_STEP[`${String(step['type'])}/${String(step['operator'])}`]
  return keyProp === undefined
    ? FILE_PROPS.flatMap((name) => fixedFilesIn(props[name]))
    : fixedFile(props[keyProp], props['bucket'])
}

/** Whether the bucket named is private: not declared public, or the built-in `system` one. */
const isPrivateBucket = (app: App, name: string): boolean => {
  const bucket = (app.buckets ?? []).find((declared) => declared.name === name)
  return bucket === undefined || !isPublicBucketFile(bucket, false)
}

/** Whether a page's `access`, or the `visibility.roles` of a component, admits administrators alone. */
const isForAdministrators = (app: App, access: unknown): boolean => {
  const required = toPermissionValue(isRecord(access) ? access['require'] : access)
  return (
    classifyPermissionRung(required) === 'roles' &&
    Array.isArray(required) &&
    required.every((role: string) => isAdminEquivalent(role, app))
  )
}

/** Whether a person who is no administrator starts the automation by hand. */
const isStartedByCustomers = (app: App, automation: Automation): boolean => {
  if (automation.organizations === 'all') return false
  const manual =
    triggerOfType(automation, 'manual') !== undefined &&
    !isAdminEquivalent(requiredManualTriggerRole(automation, app), app)
  const auth = triggerOfType(automation, 'webhook')?.auth
  const webhook =
    auth?.type === 'session' &&
    auth.runAs !== 'system' &&
    (auth.requiredRole === undefined || !isAdminEquivalent(auth.requiredRole, app))
  return manual || webhook
}

/** Whether the walk reached the step through an automation serving every organisation. */
const isReachedThroughAJob = (app: App, { through }: ReachedStep): boolean =>
  through.some(
    ({ kind, name }) =>
      kind === 'automation' &&
      app.automations?.find((automation) => automation.name === name)?.organizations === 'all'
  )

const WAYS_OUT =
  'Make the bucket public, or name the file in a record of a shared table that they may read.'

const warningOf = (place: string, does: string, { key, bucket }: FixedFile): string =>
  `${place} ${does} '${key}' from the private bucket '${bucket}'. In an app serving several organisations, staff alone read a file they put there. ${WAYS_OUT}`

/** `value` without the components administrators alone are shown, nor anything inside them. */
const besidesTheirs = (app: App, value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((entry) => besidesTheirs(app, entry))
  if (!isRecord(value)) return value
  const roles = visibilityOf(value)?.roles
  // An empty list limits nobody.
  if (roles !== undefined && roles.length > 0 && isForAdministrators(app, roles)) return undefined
  return Object.fromEntries(
    Object.entries(value).map(([name, held]) => [name, besidesTheirs(app, held)])
  )
}

const drawnFiles = (app: App, value: unknown): readonly FixedFile[] =>
  collectComponents(besidesTheirs(app, value))
    .filter((component) => component['type'] === 'file-preview')
    .flatMap((component) => fixedFilesIn(component['file']))

/** The warnings `sovrium validate` prints, one for each place and file. */
export const fixedPrivateFileWarnings = (app: App): readonly string[] => {
  if (!servesOrganizations(app)) return []
  const isPrivate = ({ bucket }: FixedFile): boolean => isPrivateBucket(app, bucket)
  const walker = stepWalkerOf(app)
  const onPages = (app.pages ?? [])
    .filter((page) => !isForAdministrators(app, page.access))
    .flatMap((page) =>
      drawnFiles(app, page.components)
        .filter(isPrivate)
        .map((file) => warningOf(`Page '${page.name}'`, 'shows', file))
    )
  const inSharedComponents = (app.components ?? []).flatMap((template) =>
    drawnFiles(app, template)
      .filter(isPrivate)
      .map((file) => warningOf(`Shared component '${template.name}'`, 'shows', file))
  )
  const inAutomations = (app.automations ?? [])
    .filter((automation) => isStartedByCustomers(app, automation))
    .flatMap((automation) =>
      walker
        .fromAutomation(automation)
        .filter((reached) => !isReachedThroughAJob(app, reached))
        .flatMap(({ step, through }) =>
          filesReadBy(step)
            .filter(isPrivate)
            .map((file) =>
              warningOf(
                `Automation '${automation.name}', step '${String(step['name'])}'${describeThrough(through)},`,
                'reads',
                file
              )
            )
        )
    )
  return [...new Set([...onPages, ...inSharedComponents, ...inAutomations])]
}
