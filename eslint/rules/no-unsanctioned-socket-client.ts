/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unsanctioned-socket-client`
 *
 * A database or shell socket client (`new SQL(…)` from `bun`, `new Client(…)`
 * from `ssh2`, `basic-ftp` or `pg`) is constructed only in the modules that
 * dial a socket on purpose. `eslint/security.config.ts` turns the rule on for
 * `src/**` and lists those modules as its exceptions:
 *
 *   - the app's own database (`src/infrastructure/database/**`), whose address
 *     is the operator's `DATABASE_URL`;
 *   - an outside table's client (`connections/sql-source/sql-source-client.ts`),
 *     which dials the address the outbound socket judge resolved;
 *   - the transfer and shell sessions (`connections/sftp-session.ts`,
 *     `ftp-session.ts`, `ssh-command-session.ts`), likewise judged;
 *   - the import of a source database the operator names
 *     (`egress/import/retool-database.ts`).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * HTTP egress has one guarded door (`guardedFetch`). A socket client has none:
 * whoever constructs one chooses the address it dials, and nothing between the
 * constructor and the socket judges it. So the places that may construct one
 * are named, each judged by `judgeSocketAddress` or fed by the operator's own
 * environment, and the outbound request census
 * (`src/infrastructure/egress/outbound-request-census.test.ts`) holds each
 * `new SQL` there to a reviewed row. A new one anywhere else fails here first.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * A `new X(…)` where `X` is a value binding imported by name from one of the
 * client modules below, under any local name (`import { SQL as Db } from 'bun'`
 * then `new Db()` is reported). A type-only import constructs nothing and is
 * not reported.
 *
 * WHAT IT DOES NOT SEE
 * --------------------
 * A namespace import (`import * as bun from 'bun'; new bun.SQL()`), a client
 * passed through a variable or a factory of another module, and a client a
 * dependency opens for itself (Drizzle's own driver construction, Better Auth).
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** module → the named exports that construct a socket client. */
export const SOCKET_CLIENTS: Readonly<Record<string, readonly string[]>> = {
  bun: ['SQL'],
  ssh2: ['Client'],
  'basic-ftp': ['Client'],
  pg: ['Client', 'Pool'],
}

/** The constructors an import declaration brings in, by local name: local → `module.name`. */
export const socketClientBindings = (declaration: AnyNode): ReadonlyMap<string, string> => {
  if (declaration['importKind'] === 'type') return new Map()
  const source = (declaration['source'] as AnyNode)['value']
  if (typeof source !== 'string' || !Object.hasOwn(SOCKET_CLIENTS, source)) return new Map()
  const names = SOCKET_CLIENTS[source] ?? []
  const specifiers = (declaration['specifiers'] as readonly AnyNode[] | undefined) ?? []
  return new Map(
    specifiers.flatMap((specifier) => {
      if (specifier.type !== 'ImportSpecifier' || specifier['importKind'] === 'type') return []
      const imported = specifier['imported'] as AnyNode
      const importedName = (imported['name'] ?? imported['value']) as string
      if (!names.includes(importedName)) return []
      const local = (specifier['local'] as AnyNode)['name'] as string
      return [[local, `${source}.${importedName}`] as const]
    })
  )
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow constructing a database or shell socket client outside the modules sanctioned to dial one.',
      recommended: true,
    },
    schema: [],
    messages: {
      unsanctionedClient:
        'Constructs `{{client}}` here. A socket client dials whatever address it is given, and nothing between this constructor and the socket judges it. Construct it only in a module listed as an exception of `sovrium/no-unsanctioned-socket-client` (eslint/security.config.ts): the database adapter, or a connection module that asks `judgeSocketAddress` for its address. Adding one there also takes a row in the outbound request census.',
    },
  },

  create(context) {
    const constructors = new Map<string, string>()
    return {
      ImportDeclaration(node) {
        for (const [local, client] of socketClientBindings(node as unknown as AnyNode)) {
          constructors.set(local, client)
        }
      },
      NewExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== 'Identifier') return
        const client = constructors.get(callee['name'] as string)
        if (client === undefined) return
        context.report({ node, messageId: 'unsanctionedClient', data: { client } })
      },
    }
  },
}

export default rule
