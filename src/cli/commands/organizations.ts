/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium organizations <verb>`: the operator's road to the customer
 * organisations of an app declaring `auth.organizations`.
 *
 *   list [config] [--json]
 *   create <name> [config] --owner <email>
 *   assign <id> [config]
 *   export <id> [config] --output <file>
 *   close <id> [config]
 *   erase <id> [config] [--yes]
 *
 * It opens the install's database directly, so it works with the server
 * stopped: `create` and `assign` are how an app whose older records belong to
 * nobody is made to start.
 */

import { Effect } from 'effect'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { CliExit, fromAsyncValue, withFlags, type CliStop } from '@/cli/runtime/run-command'
import { exportOrganization } from './organizations/export'
import { preparedInstall } from './organizations/install'
import {
  assignOrganization,
  closeOrganization,
  createOrganization,
  eraseOrganization,
  listOrganizations,
} from './organizations/verbs'
import type { App } from '@/domain/models/app'

const USAGE = [
  'Usage: sovrium organizations list [config] [--json]',
  '       sovrium organizations create <name> [config] --owner <email>',
  '       sovrium organizations assign <id> [config]',
  '       sovrium organizations export <id> [config] --output <file>',
  '       sovrium organizations close <id> [config]',
  '       sovrium organizations erase <id> [config] [--yes]',
].join('\n')

/** The flags `sovrium organizations` reads. */
export const organizationsFlags = defineFlags({
  owner: flag.value('--owner'),
  outputPath: flag.value('--output'),
  yes: flag.switch('--yes'),
  json: flag.switch('--json'),
})

type Act = (app: App) => Promise<void>

interface Asked {
  /** The name to open, or the id of the organisation. */
  readonly subject: string
  readonly owner: string | undefined
  readonly outputPath: string | undefined
  readonly yes: boolean
  readonly json: boolean
}

/** A flag's value, or `undefined` when it was left out or left empty. */
const given = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value.trim()

/** The verbs about one organisation; each is `undefined` when a flag it needs is missing. */
const VERBS: Readonly<Record<string, (asked: Asked) => Act | undefined>> = {
  create: ({ subject, owner }) => {
    const address = given(owner)
    return address === undefined
      ? undefined
      : (app) => createOrganization(app, subject.trim(), address)
  },
  assign:
    ({ subject }) =>
    (app) =>
      assignOrganization(app, subject),
  export: ({ subject, outputPath }) => {
    const output = given(outputPath)
    return output === undefined ? undefined : (app) => exportOrganization(app, subject, output)
  },
  close:
    ({ subject }) =>
    (app) =>
      closeOrganization(app, subject),
  erase:
    ({ subject, yes }) =>
    (app) =>
      eraseOrganization(app, subject, yes),
}

/** What the command line asks for, or `undefined` when it is not one of the verbs as written. */
const actOf = (verb: string | undefined, asked: Asked): Act | undefined => {
  if (verb === 'list') return (app) => listOrganizations(app, asked.json)
  if (verb === undefined || asked.subject.trim() === '' || !Object.hasOwn(VERBS, verb)) {
    return undefined
  }
  return VERBS[verb]?.(asked)
}

/** Handle `sovrium organizations <verb>`. The exit is explicit: a database client may outlive the work. */
export const handleOrganizationsCommand = withFlags(
  organizationsFlags,
  (args): Effect.Effect<void, CliStop> =>
    Effect.gen(function* () {
      const [verb, first, second] = args.positionalArgs ?? []
      const act = actOf(verb, { subject: first ?? '', ...args.flags })
      if (act === undefined) return yield* new CliExit({ code: 2, stderr: USAGE })
      const app = yield* fromAsyncValue(() => preparedInstall(verb === 'list' ? first : second))
      yield* fromAsyncValue(() => act(app))
      return yield* new CliExit({ code: 0 })
    })
)
