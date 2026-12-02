/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'

/**
 * The hint `sovrium validate` gives a page that reads a webhook automation of
 * its own app whose steps only read: a read model says the same read, runs it
 * as each reader with her own permissions, and writes no run. A source that is
 * an automation which writes, sends, calls out or asks an AI gets no hint: a
 * read model could not replace it. Never a refusal: the page keeps working.
 */

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nodesUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesUnder)
  if (!isNode(value)) return []
  return [value, ...Object.values(value).flatMap(nodesUnder)]
}

/** The steps that only read, judged on the config: a record read, code, a condition, the answer. */
const READ_ONLY_STEPS: Readonly<Record<string, ReadonlySet<string> | 'any'>> = {
  record: new Set(['list', 'read', 'aggregate']),
  code: 'any',
  filter: 'any',
  webhook: new Set(['response']),
}

const stepReadsOnly = (step: unknown): boolean => {
  if (!isNode(step)) return false
  const allowed = READ_ONLY_STEPS[String(step['type'])]
  return allowed === 'any' || (allowed?.has(String(step['operator'])) ?? false)
}

/** Whether an automation is a webhook entry point whose every step only reads. */
const readOnlyWebhook = (automation: Node): boolean => {
  const triggers = [
    automation['trigger'],
    ...(Array.isArray(automation['triggers']) ? automation['triggers'] : []),
  ]
  const webhook = triggers.some((trigger) => isNode(trigger) && trigger['type'] === 'webhook')
  const steps = Array.isArray(automation['actions']) ? automation['actions'] : []
  return webhook && steps.length > 0 && steps.every(stepReadsOnly)
}

const WEBHOOK_ENDPOINT = /^\/api\/automations\/([^/?]+)\/webhook(?:[?#].*)?$/

/** The endpoint a data source reads, inline or through the `systemSources` catalog. */
const endpointOf = (app: App, dataSource: Node): string | undefined => {
  const { system, systemSource: named } = dataSource
  if (isNode(system) && typeof system['endpoint'] === 'string') return system['endpoint']
  const entry = (app.systemSources ?? []).find((source) => source.name === named)
  return entry?.endpoint
}

/** One `Warning:` line per read-only webhook automation a page reads as a source. */
export const readOnlyWebhookSourceHints = (app: App): readonly string[] => {
  const automations = (app.automations ?? []) as readonly Node[]
  const hints = (app.pages ?? []).flatMap((page) =>
    nodesUnder(page.components)
      .map((node) => node['dataSource'])
      .filter(isNode)
      .flatMap((dataSource) => {
        const name = WEBHOOK_ENDPOINT.exec(endpointOf(app, dataSource) ?? '')?.[1]
        const automation = automations.find((candidate) => candidate['name'] === name)
        return automation !== undefined && readOnlyWebhook(automation)
          ? [
              `page '${page.name}' reads webhook automation '${String(name)}', whose steps only read: declare that read as a readModels entry and bind it with dataSource.readModel, so it runs as each reader with her permissions and writes no run`,
            ]
          : []
      })
  )
  return [...new Set(hints)]
}
