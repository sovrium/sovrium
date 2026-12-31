/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The findings a configuration has ACCEPTED, through its decision register
 * (`decisions[].accepts`).
 *
 * A finding is matched by its kind and the NODE it is about (`form:quote-request`,
 * `table:price-list`), never by its label: a table and a form may share a name.
 * Only a decision whose status is `accepted` accepts anything; a proposed or a
 * superseded record is history. When two accepted decisions accept the same
 * finding, the first in declared order is the one named.
 *
 * Two readers, one matching rule: the graph read moves an accepted finding out
 * of the list left to review, and `sovrium validate` warns about an acceptance
 * the configuration no longer raises. The warning is never a refusal: like
 * `touches`, a register stays honest about an exposure closed since.
 */

import { deriveFindings } from '@/application/use-cases/admin/organisation-graph-findings'
import { resourceTargets } from '@/application/use-cases/admin/organisation-graph-projection'
import type {
  AdminOrganisationGraphAcceptedFinding,
  AdminOrganisationGraphFinding,
} from '@/domain/models/api/admin/organisation/graph'
import type { App } from '@/domain/models/app'
import type { DecisionAcceptance } from '@/domain/models/app/decisions/accepts'

/** One acceptance of an accepted decision, with the resource it names spelled out. */
interface Acceptance {
  readonly decision: string
  readonly title: string
  readonly finding: DecisionAcceptance['finding']
  readonly resource: 'table' | 'form' | 'page' | 'bucket'
  readonly name: string
}

/** The resource kind an acceptance names, and the name under it. */
const resourceOf = (
  acceptance: DecisionAcceptance
): { readonly resource: Acceptance['resource']; readonly name: string } => {
  if ('table' in acceptance) return { resource: 'table', name: acceptance.table }
  if ('form' in acceptance) return { resource: 'form', name: acceptance.form }
  if ('page' in acceptance) return { resource: 'page', name: acceptance.page }
  return { resource: 'bucket', name: acceptance.bucket }
}

/** The key a finding and an acceptance share: the finding kind and the node it is about. */
const matchKey = (kind: string, nodeId: string): string => `${kind}|${nodeId}`

/** Every acceptance of every ACCEPTED decision, in declared order. */
const acceptancesOf = (app: Readonly<App>): readonly Acceptance[] =>
  (app.decisions ?? [])
    .filter((decision) => decision.status === 'accepted')
    .flatMap((decision) =>
      (decision.accepts ?? []).map((acceptance) => ({
        decision: decision.id,
        title: decision.title,
        finding: acceptance.finding,
        ...resourceOf(acceptance),
      }))
    )

/** The node an acceptance is about: `<resource>:<name>`, the id the graph draws it as. */
const nodeIdOf = (acceptance: Acceptance): string => `${acceptance.resource}:${acceptance.name}`

/**
 * Split the findings into those left to review and those an accepted decision
 * accepts, each list in the order the findings came in. A finding is matched
 * on its kind and its first node, the resource it is about.
 */
export const partitionAcceptedFindings = (
  app: Readonly<App>,
  findings: readonly AdminOrganisationGraphFinding[]
): {
  readonly findings: readonly AdminOrganisationGraphFinding[]
  readonly acceptedFindings: readonly AdminOrganisationGraphAcceptedFinding[]
} => {
  const byKey = acceptancesOf(app).reduce<ReadonlyMap<string, Acceptance>>((map, acceptance) => {
    const key = matchKey(acceptance.finding, nodeIdOf(acceptance))
    // The first accepting decision in declared order is the one named.
    return map.has(key) ? map : new Map([...map, [key, acceptance]])
  }, new Map())
  const acceptanceOf = (finding: AdminOrganisationGraphFinding): Acceptance | undefined => {
    const [nodeId] = finding.nodes
    return nodeId === undefined ? undefined : byKey.get(matchKey(finding.kind, nodeId))
  }
  return {
    findings: findings.filter((finding) => acceptanceOf(finding) === undefined),
    acceptedFindings: findings.flatMap((finding) => {
      const acceptance = acceptanceOf(finding)
      return acceptance === undefined
        ? []
        : [{ ...finding, acceptedBy: { decision: acceptance.decision, title: acceptance.title } }]
    }),
  }
}

/**
 * One sentence per acceptance of an accepted decision that names a finding
 * this configuration does not raise: the resource is not declared, or its
 * permissions no longer produce that finding. `sovrium validate` prints each as
 * a warning; nothing refuses the config.
 */
export const staleAcceptanceWarnings = (app: Readonly<App>): readonly string[] => {
  const acceptances = acceptancesOf(app)
  if (acceptances.length === 0) return []
  // The two acceptable kinds read the config alone: no account is needed to raise them.
  const raised = new Set(
    deriveFindings(resourceTargets(app as App), [], []).flatMap((finding) =>
      finding.nodes[0] === undefined ? [] : [matchKey(finding.kind, finding.nodes[0])]
    )
  )
  return acceptances
    .filter((acceptance) => !raised.has(matchKey(acceptance.finding, nodeIdOf(acceptance))))
    .map(
      (acceptance) =>
        `Decision ${acceptance.decision} accepts ${acceptance.finding} on ${acceptance.resource} "${acceptance.name}", but this config raises no such finding: the ${acceptance.resource} is not declared, or its permissions no longer cause it.`
    )
}
