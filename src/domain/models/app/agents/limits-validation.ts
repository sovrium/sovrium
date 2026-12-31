/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time rules of an agent's allowance for each member
 * (`limits.perMember`), each refusal naming the agent:
 *
 *  - it counts the tokens of signed-in members, so it needs `auth`;
 *  - every role its `roles` lists is a role of the app (a built-in one, or one
 *    `auth.roles` declares).
 *
 * Loose-typed, like the other agent cross-checks, so the `AppSchema` filter
 * running it never narrows the App type.
 */

import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'

interface LooseAllowanceAgent {
  readonly name?: string
  readonly limits?: {
    readonly perMember?: { readonly roles?: Readonly<Record<string, unknown>> }
  }
}

interface LooseAllowanceApp {
  readonly agents?: ReadonlyArray<LooseAllowanceAgent>
  readonly auth?: { readonly roles?: ReadonlyArray<{ readonly name?: string }> }
}

/** How a refusal names an agent. */
const named = (agent: LooseAllowanceAgent): string => agent.name ?? '<unnamed>'

/** The first refusal of the agents' allowances for each member, or `undefined`. */
export const validateAgentMemberAllowances = (app: LooseAllowanceApp): string | undefined => {
  const counted = (app.agents ?? []).filter((agent) => agent.limits?.perMember !== undefined)
  if (counted.length === 0) return undefined
  if (!app.auth) {
    return `Agent '${named(counted[0] ?? {})}': \`limits.perMember\` counts the tokens of signed-in members, so it needs \`auth\`.`
  }
  const roles = new Set<string | undefined>([
    ...BUILT_IN_ROLES,
    ...(app.auth.roles ?? []).map((role) => role.name),
  ])
  const unknown = counted
    .flatMap((agent) =>
      Object.keys(agent.limits?.perMember?.roles ?? {})
        .filter((role) => !roles.has(role))
        .map((role) => ({ agent: named(agent), role }))
    )
    .at(0)
  return unknown === undefined
    ? undefined
    : `Agent '${unknown.agent}': \`limits.perMember.roles\` names '${unknown.role}', which is not a role of this app.`
}
