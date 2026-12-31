#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Audit Log Label Drift — every value the audit trail can carry has a label in
 * the operator console's audit-log page, in English and in French.
 *
 * WHY IT EXISTS
 * -------------
 * An action added to `ACTION_CATALOG` needs a label on the console, and
 * nothing cheaper than the E2E regression
 * `specs/admin/console/dashboard/audit-log.spec.ts` reads both sides:
 * `action-catalog.test.ts` checks the codes' shape and resource types, the
 * console's i18n parity test checks the keys the page names, and this one
 * reads the page's `valueLabels` against the catalogue. It also compares the
 * action filter's map with the column's, because the two are hand-copied.
 *
 * An engine change that adds an action touches `src/domain`, not `src/admin`,
 * so a check keyed to the console tree would not run for it. This one runs in
 * the Global Drift Check AND, through its real-tree test, in every
 * `bun test:unit`.
 *
 * WHAT IT HOLDS (ENFORCING, no ignore list)
 * -----------------------------------------
 * Four DOMAINS, each read from its source of truth in `src/domain`, and the
 * MIRRORS that label it on `dashboard-audit-log`:
 *
 *   actions        `ACTION_CATALOG` keys         → Action column, action filter
 *   resource types `ACTION_CATALOG` values       → Resource column, resource filter
 *   transports     `auditTransportSchema`        → Transport column, transport filter
 *   results        `auditResultSchema`           → Result column
 *
 * For every domain:
 *   1. every value has a label in every one of its mirrors;
 *   2. the mirrors of one domain hold the same keys (a key in one and not the
 *      other is drift, whichever side it is on);
 *   3. every label is a `$t:` key, and that key exists in BOTH the English and
 *      the French tables, read MERGED as `src/admin/app.ts` ships them (so a
 *      key placed in another area file still counts).
 *
 * A mirror key that names no value of its domain (a label for an action the
 * catalogue does not hold) is REPORTED on the census line, not failed: some
 * are labels for codes written outside the catalogue.
 *
 * The fix is in the page JSON and both i18n files.
 *
 * Skip flag: `--skip-audit-log-labels`.
 */

import adminApp from '@/admin/app'
import { ACTION_CATALOG } from '@/domain/models/api/admin/audit-log/action-catalog'
import { auditResultSchema, auditTransportSchema } from '@/domain/models/api/admin/audit-log/entry'
import { splitLeadingTranslationKey } from '@/domain/models/app/languages/translation-resolver'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloors, censusLine } from '../lib/drift/floors'
import type { DriftOutcome } from '../lib/drift-types'

export const PAGE_NAME = 'dashboard-audit-log'
export const PAGE_FILE = 'src/admin/config/pages/dashboard-audit-log.page.json'
const EN_FILE = 'src/admin/config/i18n/console.ts'
const FR_FILE = 'src/admin/config/i18n/fr-console.ts'
const OWNER = 'product-surface-pilot'

export type DomainId = 'action' | 'resource' | 'transport' | 'result'

/** One labelling map on the page, as `value → label`. */
export interface Mirror {
  readonly domain: DomainId
  /** Where it sits on the page, for the message. */
  readonly where: string
  readonly labels: Readonly<Record<string, string>>
}

export interface LabelInputs {
  readonly domains: Readonly<Record<DomainId, readonly string[]>>
  readonly mirrors: readonly Mirror[]
  readonly en: Readonly<Record<string, string>>
  readonly fr: Readonly<Record<string, string>>
}

export interface LabelFinding {
  readonly domain: DomainId
  readonly value: string
  readonly message: string
}

const DOMAIN_NOUN: Readonly<Record<DomainId, string>> = {
  action: 'action',
  resource: 'resource type',
  transport: 'transport',
  result: 'result',
}

const DOMAIN_SOURCE: Readonly<Record<DomainId, string>> = {
  action: '`ACTION_CATALOG` (src/domain/models/api/admin/audit-log/action-catalog.ts)',
  resource: 'the `ACTION_CATALOG` values (src/domain/models/api/admin/audit-log/action-catalog.ts)',
  transport: '`auditTransportSchema` (src/domain/models/api/admin/audit-log/entry.ts)',
  result: '`auditResultSchema` (src/domain/models/api/admin/audit-log/entry.ts)',
}

const mirrorsOf = (inputs: LabelInputs, domain: DomainId): readonly Mirror[] =>
  inputs.mirrors.filter((m) => m.domain === domain)

/** Rule 1 — every value of a domain is labelled in each of its mirrors. Pure. */
const missingLabels = (inputs: LabelInputs, domain: DomainId): readonly LabelFinding[] =>
  inputs.domains[domain].flatMap((value) =>
    mirrorsOf(inputs, domain)
      .filter((mirror) => !(value in mirror.labels))
      .map((mirror) => ({
        domain,
        value,
        message: `${DOMAIN_NOUN[domain]} \`${value}\` (from ${DOMAIN_SOURCE[domain]}) has no label in ${mirror.where}`,
      }))
  )

/** Rule 2 — the mirrors of one domain hold the same keys. Pure. */
const unevenMirrors = (inputs: LabelInputs, domain: DomainId): readonly LabelFinding[] => {
  const mirrors = mirrorsOf(inputs, domain)
  const all = new Set(mirrors.flatMap((m) => Object.keys(m.labels)))
  const values = new Set(inputs.domains[domain])
  return [...all]
    .filter((key) => !values.has(key)) // a domain value is already reported by rule 1
    .flatMap((key) =>
      mirrors
        .filter((mirror) => !(key in mirror.labels))
        .map((mirror) => ({
          domain,
          value: key,
          message: `${DOMAIN_NOUN[domain]} label \`${key}\` is in another ${DOMAIN_NOUN[domain]} map of the page but not in ${mirror.where} (the maps must hold the same keys)`,
        }))
    )
}

/** Rule 3 — every label is a `$t:` key present in English and French. Pure. */
const untranslated = (inputs: LabelInputs): readonly LabelFinding[] =>
  inputs.mirrors.flatMap((mirror) =>
    Object.entries(mirror.labels).flatMap(([value, label]) => {
      const split = splitLeadingTranslationKey(label)
      if (split === undefined || split.rest !== '') {
        return [
          {
            domain: mirror.domain,
            value,
            message: `the label of ${DOMAIN_NOUN[mirror.domain]} \`${value}\` in ${mirror.where} is \`${label}\`, not a bare \`$t:\` key (the console is bilingual)`,
          },
        ]
      }
      const missing = [
        ...(split.key in inputs.en ? [] : [`English (${EN_FILE})`]),
        ...(split.key in inputs.fr ? [] : [`French (${FR_FILE})`]),
      ]
      return missing.length === 0
        ? []
        : [
            {
              domain: mirror.domain,
              value,
              message: `\`${split.key}\`, the label of ${DOMAIN_NOUN[mirror.domain]} \`${value}\` in ${mirror.where}, is missing from the ${missing.join(' and the ')} translations`,
            },
          ]
    })
  )

const DOMAINS: readonly DomainId[] = ['action', 'resource', 'transport', 'result']

/** Every finding, in a stable order. Pure. */
export const findLabelDrift = (inputs: LabelInputs): readonly LabelFinding[] => [
  ...DOMAINS.flatMap((d) => missingLabels(inputs, d)),
  ...DOMAINS.flatMap((d) => unevenMirrors(inputs, d)),
  ...untranslated(inputs),
]

/** Mirror keys naming no value of their domain (reported, never failed). Pure. */
export const unknownLabelKeys = (inputs: LabelInputs): readonly string[] =>
  [
    ...new Set(
      inputs.mirrors.flatMap((m) =>
        Object.keys(m.labels)
          .filter((key) => !inputs.domains[m.domain].includes(key))
          .map((key) => `${DOMAIN_NOUN[m.domain]} \`${key}\``)
      )
    ),
  ].sort()

export const evaluateLabelDrift = (findings: readonly LabelFinding[]): DriftOutcome => {
  if (findings.length === 0) {
    return {
      ok: true,
      report:
        'Every audit action, resource type, transport and result has an EN and FR console label.',
    }
  }
  return {
    ok: false,
    report: [
      `Audit log label drift: ${findings.length} finding(s) on ${PAGE_FILE}.`,
      '',
      ...findings.map((f) => `  ${f.message}`),
      '',
      '  Fix, in the same change as the code that added the value:',
      `    1. in ${PAGE_FILE}, add`,
      '         "<value>": "$t:admin.auditLog.<area>.<value>"   (area: action | resource | transport | result)',
      "       to EVERY map named above. The Action column's `valueLabels` and the action filter's",
      '       `dataSource.valueLabels` hold the same keys; the resource and transport filters are',
      '       `options` arrays of { value, label }. A `-` segment is camelCased in the key, as',
      '       `storage.owed-deletes.forgotten` -> `admin.auditLog.action.storage.owedDeletes.forgotten`;',
      `    2. add the key and its text to BOTH ${EN_FILE} and ${FR_FILE};`,
      '    3. `bun run build:admin-preset`, which Generated Assets Drift then holds.',
      `  Owner of the labels and copy: ${OWNER}. This check has no ignore list.`,
    ].join('\n'),
  }
}

// ─── Reading the real tree ──────────────────────────────────────────────────

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const collect = (value: unknown, pred: (node: Node) => boolean): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap((v) => collect(v, pred))
  if (!isNode(value)) return []
  return [...(pred(value) ? [value] : []), ...Object.values(value).flatMap((v) => collect(v, pred))]
}

const asLabels = (value: unknown, where: string): Readonly<Record<string, string>> => {
  if (!isNode(value) || !Object.values(value).every((v) => typeof v === 'string')) {
    throw new TypeError(`check-audit-log-labels: ${where} is not a string map on ${PAGE_FILE}.`)
  }
  return value as Readonly<Record<string, string>>
}

const optionsAsLabels = (value: unknown, where: string): Readonly<Record<string, string>> => {
  if (!Array.isArray(value)) {
    throw new TypeError(
      `check-audit-log-labels: ${where} has no \`options\` array on ${PAGE_FILE}.`
    )
  }
  return Object.fromEntries(
    value.map((option: unknown) => {
      if (!isNode(option) || typeof option.value !== 'string' || typeof option.label !== 'string') {
        throw new TypeError(
          `check-audit-log-labels: an option of ${where} has no string value/label.`
        )
      }
      return [option.value, option.label]
    })
  )
}

/** Exactly one node matching, or a thrown broken-instrument error naming it. */
const one = (nodes: readonly Node[], what: string): Node => {
  const [node, ...rest] = nodes
  if (node === undefined || rest.length > 0) {
    throw new Error(
      `check-audit-log-labels: expected exactly one ${what} on page \`${PAGE_NAME}\`, found ${nodes.length}. ` +
        'The page was restructured; point this check at the new location rather than letting it read nothing.'
    )
  }
  return node
}

/** A map's place on the page, for the message. */
const at = (where: string): string => `the ${where} of ${PAGE_FILE}`

/** The labelling maps of the audit-log page, located by structure. */
export const readMirrors = (page: unknown): readonly Mirror[] => {
  const column = (field: string): Node =>
    one(
      collect(page, (n) => n.field === field && 'valueLabels' in n),
      `\`${field}\` column with \`valueLabels\``
    )
  const select = (id: string): Node =>
    one(
      collect(page, (n) => n.type === 'native-select' && isNode(n.props) && n.props.id === id),
      `native-select#${id}`
    )
  const actionFilter = select('audit-log-action-filter')
  return [
    {
      domain: 'action',
      where: at("Action column's `valueLabels`"),
      labels: asLabels(column('action').valueLabels, 'the action column'),
    },
    {
      domain: 'action',
      where: at("action filter's `dataSource.valueLabels` (native-select#audit-log-action-filter)"),
      labels: asLabels(
        isNode(actionFilter.dataSource) ? actionFilter.dataSource.valueLabels : undefined,
        'the action filter'
      ),
    },
    {
      domain: 'resource',
      where: at("Resource column's `valueLabels`"),
      labels: asLabels(column('resource.type').valueLabels, 'the resource column'),
    },
    {
      domain: 'resource',
      where: at("resource filter's `options` (native-select#audit-log-resource-filter)"),
      labels: optionsAsLabels(select('audit-log-resource-filter').options, 'the resource filter'),
    },
    {
      domain: 'transport',
      where: at("Transport column's `valueLabels`"),
      labels: asLabels(column('transport').valueLabels, 'the transport column'),
    },
    {
      domain: 'transport',
      where: at("transport filter's `options` (native-select#audit-log-transport-filter)"),
      labels: optionsAsLabels(select('audit-log-transport-filter').options, 'the transport filter'),
    },
    {
      domain: 'result',
      where: at("Result column's `valueLabels`"),
      labels: asLabels(column('result').valueLabels, 'the result column'),
    },
  ]
}

/** The real inputs: the catalogue and enums from `src/domain`, the page and tables from `src/admin/app.ts`. */
export const readLabelInputs = (): LabelInputs => {
  const app = adminApp as {
    readonly pages?: readonly { readonly name?: string }[]
    readonly languages?: {
      readonly translations?: Readonly<Record<string, Record<string, string>>>
    }
  }
  const page = one(
    (app.pages ?? []).filter((p) => p.name === PAGE_NAME) as readonly Node[],
    `page named \`${PAGE_NAME}\` in src/admin/app.ts`
  )
  const translations = app.languages?.translations ?? {}
  return {
    domains: {
      action: Object.keys(ACTION_CATALOG),
      resource: [...new Set(Object.values(ACTION_CATALOG))],
      transport: [...auditTransportSchema.literals],
      result: [...auditResultSchema.literals],
    },
    mirrors: readMirrors(page),
    en: translations.en ?? {},
    fr: translations.fr ?? {},
  }
}

/** Below these the instrument is broken (a moved catalogue, an unmerged table), not the tree clean. */
export const MIN_ACTIONS = 50
export const MIN_TRANSLATIONS = 500

export const runAuditLogLabels = (inputs: LabelInputs = readLabelInputs()): DriftOutcome => {
  assertFloors([
    {
      check: 'check-audit-log-labels',
      name: 'catalogued audit action(s)',
      actual: inputs.domains.action.length,
      min: MIN_ACTIONS,
      why: 'ACTION_CATALOG was not read (a moved or renamed export), so a missing label would pass.',
    },
    {
      check: 'check-audit-log-labels',
      name: 'English console translation(s)',
      actual: Object.keys(inputs.en).length,
      min: MIN_TRANSLATIONS,
      why: 'The merged English table was not read, so every key would read as missing or be skipped.',
    },
    {
      check: 'check-audit-log-labels',
      name: 'French console translation(s)',
      actual: Object.keys(inputs.fr).length,
      min: MIN_TRANSLATIONS,
      why: 'The merged French table was not read, so every key would read as missing or be skipped.',
    },
  ])
  const unknown = unknownLabelKeys(inputs)
  censusLine('Audit Log Label Drift', [
    `${inputs.domains.action.length} action(s), ${inputs.domains.resource.length} resource type(s), ` +
      `${inputs.domains.transport.length} transport(s), ${inputs.domains.result.length} result(s)`,
    `${inputs.mirrors.length} label map(s) on ${PAGE_NAME}`,
    `${unknown.length} label(s) for no catalogued value (reported, not failed)${unknown.length > 0 ? `: ${unknown.join(', ')}` : ''}`,
  ])
  return evaluateLabelDrift(findLabelDrift(inputs))
}

if (import.meta.main) {
  const outcome = runAuditLogLabels()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
