/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The verbs of `sovrium organizations`, each calling the use-case a page or an
 * automation calls for the same act, as the operator: the shell beside the
 * database is trusted with it, and the audit log says so.
 */

import { Effect } from 'effect'
import { refuse } from '@/cli/commands/app-prelude'
import { askLine, consentStep, isInteractive } from '@/cli/runtime/confirm-prompt'
import { printLine } from '@/infrastructure/logging/cli-output'
import { onInstall } from './install'
import { surveyLines, tableLines } from './report'
import type { openOrganizationAsOperator } from '@/application/use-cases/auth/operate-organizations'
import type { App } from '@/domain/models/app'

type OperatorOpening = Effect.Success<ReturnType<typeof openOrganizationAsOperator>>

const OPERATOR = { kind: 'operator' } as const

const refuseUnknown = (id: string): never =>
  refuse(`Error: No organisation has the id ${id}. \`sovrium organizations list\` prints them.`)

/** `list`: every organisation, the records of none, and the records that match none. */
export const listOrganizations = (app: App, json: boolean): Promise<void> =>
  onInstall(app, async (run) => {
    const { surveyOrganizations } =
      await import('@/application/use-cases/auth/operate-organizations')
    const survey = await run(surveyOrganizations(app))
    if (json) printLine(JSON.stringify(survey))
    else surveyLines(app.auth?.organizations?.table, survey).forEach((line) => printLine(line))
  })

/** Why nothing was opened, for every outcome that opened nothing. */
const openingRefusal = (
  table: string | undefined,
  { name, owner }: { readonly name: string; readonly owner: string },
  outcome: Exclude<OperatorOpening, { readonly kind: 'created' }>
): string => {
  switch (outcome.kind) {
    case 'no-account':
      return `No account of this app has the address ${owner}. Its owner signs up, or is created, first.`
    case 'missing':
      return (
        `The record describing an organisation (table ${table ?? ''}) ` +
        `needs a value for ${outcome.fields.join(', ')}. Nothing was opened. ` +
        'Open it from the app with those values, or make the fields optional.'
      )
    case 'at-limit':
      return (
        `${owner} already belongs to as many organisations as one person may ` +
        '(`AUTH_ORGANIZATIONS_PER_PERSON`). Nothing was opened.'
      )
    // An opening from a page names its own fields and its opener's session; this one has neither.
    case 'no-table':
    case 'undeclared':
    case 'refused':
      return `"${name}" could not be opened. Nothing changed.`
  }
}

/** `create <name> --owner <email>`: open one for an account of the app. */
export const createOrganization = (app: App, name: string, owner: string): Promise<void> =>
  onInstall(app, async (run) => {
    const { openOrganizationAsOperator } =
      await import('@/application/use-cases/auth/operate-organizations')
    const opened = await run(openOrganizationAsOperator(app, { name, owner }))
    return opened.kind === 'created'
      ? printLine(`Opened "${name}": ${opened.id}`)
      : refuse(`Error: ${openingRefusal(app.auth?.organizations?.table, { name, owner }, opened)}`)
  })

/** `assign <id>`: give it every record that has no organisation. */
export const assignOrganization = (app: App, id: string): Promise<void> =>
  onInstall(app, async (run) => {
    const { assignOlderRecords } =
      await import('@/application/use-cases/auth/operate-organizations')
    const assigned = await run(assignOlderRecords(app, id))
    if (assigned.kind === 'absent') return refuseUnknown(id)
    if (assigned.kind === 'closed') {
      return refuse(`Error: The organisation ${id} is closed: it takes no record. Nothing changed.`)
    }
    if (assigned.tables.length === 0) {
      return printLine('Every record already has an organisation: nothing to assign.')
    }
    printLine(`Assigned to ${id}:`)
    return tableLines(assigned.tables).forEach((line) => printLine(line))
  })

/** `close <id>`: its people, keys and connected clients reach nothing of it any more. */
export const closeOrganization = (app: App, id: string): Promise<void> =>
  onInstall(app, async (run) => {
    const close = await import('@/application/use-cases/auth/close-organization')
    const { roadRecordWriter } =
      await import('@/application/use-cases/signatures/road-record-writer')
    const closedAt = await run(
      close.closeOrganization({ app, writer: roadRecordWriter }, id, OPERATOR)
    )
    if (closedAt === undefined) return refuseUnknown(id)
    return printLine(
      `Closed ${id} on ${closedAt.toISOString()}. Its records are kept until it is erased.`
    )
  })

/** Whether the operator means it: `--yes`, or the name typed on a terminal. */
const confirmErasing = async (id: string, name: string, yes: boolean): Promise<void> => {
  const step = consentStep({ yes, interactive: isInteractive() })
  if (step === 'proceed') return undefined
  const warning = `Erasing "${name}" (${id}) deletes its records, files and history for good.`
  if (step === 'refuse') {
    return refuse(
      `Error: ${warning} Nothing was erased. Pass --yes to erase it without a question.`
    )
  }
  const typed = await Effect.runPromise(askLine(`${warning}\nType its name to go on:`))
  return typed?.trim() === name.trim()
    ? undefined
    : refuse('Error: That is not its name. Nothing was erased.')
}

/** Erase it, its records written as the operator's own commands write them. */
const eraseAsOperator = async (app: App, id: string) => {
  const erase = await import('@/application/use-cases/auth/erase-organization')
  const { roadRecordWriter } = await import('@/application/use-cases/signatures/road-record-writer')
  return erase.eraseOrganization({ app, writer: roadRecordWriter }, id, OPERATOR)
}

/** `erase <id>`: delete a closed one for good. */
export const eraseOrganization = (app: App, id: string, yes: boolean): Promise<void> =>
  onInstall(app, async (run) => {
    const { organizationStanding } =
      await import('@/application/use-cases/auth/operate-organizations')
    const standing = await run(organizationStanding(id))
    if (standing === undefined) return refuseUnknown(id)
    if (standing.status === 'erased') return printLine(`${id} is already erased.`)
    const name = standing.name ?? id
    const stillOpen = (): never =>
      refuse(
        `Error: "${name}" is open. Close it first with \`sovrium organizations close ${id}\`. Nothing was erased.`
      )
    if (standing.status === 'open') return stillOpen()
    await confirmErasing(id, name, yes)
    const erased = await run(await eraseAsOperator(app, id))
    if (erased.kind === 'open') return stillOpen()
    if (erased.kind === 'absent') return refuseUnknown(id)
    const say = await import('@/domain/models/app/auth/organization-erasure-service')
    if (erased.kind === 'held') {
      return refuse(
        `Error: "${name}" cannot be erased yet: ${say.requiredLinksSentence(erased.links)}. Nothing was erased.`
      )
    }
    if (erased.kind === 'out-of-reach') {
      return refuse(
        `Error: "${name}" cannot be erased from here: ${say.storesOutOfReachSentence(erased.stores)}. Nothing was erased.`
      )
    }
    if (erased.kind === 'unfinished') {
      return refuse(`Error: "${name}" is not erased yet: ${say.filesLeftSentence(erased.files)}.`)
    }
    return printLine(`Erased ${id}.`)
  })
