/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Supported agent action types.
 *
 * These define what operations an agent can perform autonomously.
 * Each entry follows the `type.operator` pattern from the automation action schema.
 *
 * Categories:
 * - **Record**: CRUD on allowed tables. `record.read` and `record.list` are two
 *   distinct capabilities, not one granted twice: `read` fetches a single row by
 *   primary key, `list` returns a filtered / ordered / bounded set. Granting
 *   `read` alone therefore deliberately withholds the ability to sweep a table,
 *   which is why `list` is its own grant rather than a mode of `read`.
 * - **State**: Cross-run key-value persistence
 * - **HTTP**: External API calls
 * - **AI**: Chain LLM sub-tasks (generate, classify, extract)
 * - **Code**: Execute sandboxed TypeScript
 * - **Email**: Send emails via configured SMTP
 * - **Auth**: User management operations
 * - **File**: File storage operations
 * - **Browser**: Drive a browser towards a goal (`browser.use`), within the
 *   hosts and sessions of the agent's `tools.browser`
 * - **Manual**: Search the Sovrium manual this binary carries (`manual.search`)
 *   and read one of its articles (`manual.read`), for a help agent
 * - **Computer**: List, read, search and file documents in the folders of the
 *   agent's `tools.computer`, and tell, open or copy things on the person's
 *   computer (`computer.list`, `computer.read`, `computer.search`,
 *   `computer.notify`; `computer.write`, `computer.move`, `computer.copy`,
 *   `computer.open` and `computer.clipboard` always wait for approval)
 */
export const AgentActionSchema = Schema.Literals(
  // Record operations
  [
    'record.read',
    'record.list',
    'record.create',
    'record.update',
    'record.delete',
    'state.get',
    'state.set',
    'state.increment',
    'state.delete',
    'state.list',
    'http.request',
    'ai.generate',
    'ai.classify',
    'ai.extract',
    'code.runTypescript',
    'email.send',
    'auth.createUser',
    'auth.assignRole',
    'auth.banUser',
    'auth.unbanUser',
    'file.upload',
    'file.download',
    'file.delete',
    'file.list',
    'file.getMetadata',
    'browser.use',
    'manual.search',
    'manual.read',
    'computer.list',
    'computer.read',
    'computer.search',
    'computer.notify',
    'computer.write',
    'computer.move',
    'computer.copy',
    'computer.open',
    'computer.clipboard',
  ]
).pipe(
  Schema.annotate({
    description: 'Action type the agent can perform (type.operator format)',
  })
)

/** @public */
export type AgentAction = Schema.Schema.Type<typeof AgentActionSchema>

/**
 * A host an agent's browser may reach. The same grammar as a browser action's
 * `allowedHosts` (`automations/actions/browser/run.ts`), repeated because one
 * property never imports another.
 */
const AGENT_BROWSER_HOST_PATTERN =
  /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i

/**
 * What an agent granted `browser.use` may reach: the second gate of that tool.
 *
 * The first gate is `browser.use` itself in `tools.actions`; this one is held
 * by the browser driver, never by the model. A host or a session the agent's
 * tool call names outside these lists is refused before the browser opens,
 * and every request a page makes is checked against `allowedHosts`.
 */
export const AgentBrowserCapabilitiesSchema = Schema.Struct({
  allowedHosts: Schema.Array(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A host name, optionally with a port: "app.example.com", "*.example.com" (any sub-domain, not the domain itself), "login.example.com:8443". Written out, never a template.',
      }),
      Schema.check(Schema.isPattern(AGENT_BROWSER_HOST_PATTERN))
    )
  ).pipe(
    Schema.annotate({
      description:
        'Every host the browser may reach for this agent. A start address on another host is refused, and a request any page makes to another host is blocked, whatever a page tells the agent.',
      examples: [['portal.example.com', 'login.example.com']],
    }),
    Schema.check(Schema.isMinLength(1), Schema.isMaxLength(50))
  ),
  sessions: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'Name of a stored browser session the agent may use' }),
        Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,63}$/))
      )
    ).pipe(
      Schema.annotate({
        defaultNote: 'none: every browser the agent opens starts signed out',
        description:
          'Stored browser sessions the agent may start from: the sign-ins a `browser/run` keeps. In an app serving customer organisations, it gets the one kept for the organisation it is asked in. The agent never receives a password: a session is how it reaches pages behind a sign-in. Any other session name is refused.',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'AgentBrowserCapabilities',
    title: 'Agent Browser Capabilities',
    description:
      'The hosts and stored sessions an agent granted `browser.use` may reach. Required with `browser.use`, refused without it.',
  })
)

/** @public */
export type AgentBrowserCapabilities = Schema.Schema.Type<typeof AgentBrowserCapabilitiesSchema>

/**
 * A folder name an agent may be granted. The same rule as a `computer` step's
 * `folder` (`automations/actions/computer/folder.ts`), repeated because one
 * property never imports another.
 */
const AGENT_COMPUTER_FOLDER_PATTERN = /^[a-z][a-z0-9-]{0,62}$/

/**
 * The folders an agent granted a `computer.*` tool may reach: the second gate
 * of those tools, held by the engine, never by the model.
 */
export const AgentComputerCapabilitiesSchema = Schema.Struct({
  folders: Schema.Array(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A folder name: lower-case letters, digits and -, starting with a letter. It names a folder the person grants in the desktop app, or one an environment variable binds on a server, never a path on the machine.',
      }),
      Schema.check(
        Schema.makeFilter((name: string) =>
          AGENT_COMPUTER_FOLDER_PATTERN.test(name)
            ? true
            : `'${name}' is refused: a folder name is lower-case letters, digits and -, starts with a letter, and holds at most 63 characters (contracts, contracts-filed); it names a folder, never a path to one`
        )
      )
    )
  ).pipe(
    Schema.annotate({
      description:
        'The folders an unattended agent’s `computer.*` tools may reach; a path in any other folder is refused as a tool error, whatever the model asks. Writing, moving, copying and opening always wait for approval. An agent that reads files and can send data out must list that action in `approval.required`.',
      examples: [['contracts', 'contracts-filed']],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'AgentComputerCapabilities',
    title: 'Agent Computer Capabilities',
    description:
      'The folders an agent granted a `computer.*` tool may reach. Required with any `computer.*` action, refused without one.',
  })
)

/** @public */
export type AgentComputerCapabilities = Schema.Schema.Type<typeof AgentComputerCapabilitiesSchema>

/** `browser.use` and `tools.browser` come together, or not at all. */
const browserGrantIsWhole = (capabilities: {
  readonly actions: ReadonlyArray<string>
  readonly browser?: unknown
}): boolean => capabilities.actions.includes('browser.use') === (capabilities.browser !== undefined)

/** Any `computer.*` action and `tools.computer` come together, or not at all. */
const computerGrantIsWhole = (capabilities: {
  readonly actions: ReadonlyArray<string>
  readonly computer?: unknown
}): boolean =>
  capabilities.actions.some((action) => action.startsWith('computer.')) ===
  (capabilities.computer !== undefined)

/**
 * AgentCapabilitiesSchema defines what an agent's unattended runs may use.
 *
 * An unattended run (a schedule, an automation step) has no person behind it,
 * so it acts as the agent's `role`, narrowed by this allowlist: both the role
 * and the allowlist must admit a table or an action.
 *
 * In a chat the agent acts as the person talking to it: the data tools cover
 * every table that person may use, whatever `tables` lists, while `actions`
 * still decides the agent's non-data actions (email, HTTP, AI, files, browser,
 * manual, state, auth, computer).
 */
export const AgentCapabilitiesSchema = Schema.Struct({
  /** Tables an unattended run may use (must reference tables defined in the schema) */
  tables: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'Table name an unattended run of the agent may use' }),
        Schema.check(Schema.isMinLength(1))
      )
    ).pipe(
      Schema.annotate({
        description:
          'Tables an unattended run (a schedule, an automation step) may use, within the agent’s `role`. In a chat the agent uses the person’s tables instead: every table that person may use, whether listed here or not. Each name must be a table of the app.',
        defaultNote: 'none: an unattended run reaches no table',
        examples: [['tickets', 'customers']],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),

  /** Action types the agent can perform */
  actions: Schema.Array(AgentActionSchema).pipe(
    Schema.annotate({
      description:
        'Action types the agent may perform. The `record.*` actions bind unattended runs only: in a chat the data tools follow the person’s tables. The other actions (email, HTTP, AI, files, browser, manual, state, auth, computer) are the agent’s in a chat as in an unattended run.',
      examples: [['record.read', 'record.update']],
    }),
    Schema.check(Schema.isMinLength(1))
  ),

  /** Hosts and sessions for `browser.use` (required with it, refused without it) */
  browser: Schema.optional(AgentBrowserCapabilitiesSchema),

  /** Folders for the `computer.*` actions (required with one, refused without any) */
  computer: Schema.optional(AgentComputerCapabilitiesSchema),
}).pipe(
  Schema.annotate({
    identifier: 'AgentCapabilities',
    title: 'Agent Capabilities',
    description:
      'What an unattended run of the agent may use, within its `role`: the tables and the actions. In a chat the agent uses the person’s tables, and `actions` still decides its non-data actions.',
  }),
  Schema.check(
    Schema.makeFilter(browserGrantIsWhole, {
      message:
        '`browser.use` in `actions` requires `browser: { allowedHosts }`, and `browser` is refused without `browser.use`',
    })
  ),
  Schema.check(
    Schema.makeFilter(computerGrantIsWhole, {
      message:
        'a `computer.*` action in `actions` requires `computer: { folders }`, and `computer` is refused without a `computer.*` action',
    })
  )
)

/** @public */
export type AgentCapabilities = Schema.Schema.Type<typeof AgentCapabilitiesSchema>
