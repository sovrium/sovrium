/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The prose report of `check-library-entries.ts`: findings grouped by rule,
 * each group closed by the remedy for that rule.
 */

import type { Finding, FindingRule } from '../../drift/check-library-entries'

const REMEDY: Readonly<Record<FindingRule, string>> = {
  decodes:
    'Fix the entry’s `build` so its fragment matches AppSchema — the probe installs it with its defaults, exactly as `sovrium library add` would.',
  requires: 'Ship the required entry first, or drop it from `requires`.',
  'env-unlisted': 'List the variable in the entry’s `env`, so `add` writes it to `.env.example`.',
  'env-unread': 'Drop the name from `env`, or read it from the fragment.',
  article:
    'The article is rendered from the entry by `buildLibraryManual`; an absent one means the renderer and the catalogue disagree.',
  'public-prose':
    'Entry prose ships in the binary. Rewrite the sentence for a stranger — there is no exemption list.',
  'names-only':
    'Name the provider in words. Logos and trademark artwork are never shipped in the library.',
  provenance:
    'Set `provider.docsUrl` to the https page documenting the API, and `provider.verifiedOn` to the date you checked it (YYYY-MM-DD).',
}

export const entriesNoun = (count: number): string =>
  `${count} ${count === 1 ? 'entry' : 'entries'}`

export function formatReport(findings: readonly Finding[]): string {
  const rules = [...new Set(findings.map((finding) => finding.rule))]
  return [
    `Library Entry Validity: ${findings.length} finding(s).`,
    ...rules.flatMap((rule) => {
      const matched = findings.filter((finding) => finding.rule === rule)
      return [
        '',
        `  ${rule} (${matched.length}):`,
        ...matched.map((finding) => `    ${finding.entry} — ${finding.detail}`),
        `    → ${REMEDY[rule]}`,
      ]
    }),
    '',
    '  Re-run: bun run scripts/drift/check-library-entries.ts',
  ].join('\n')
}
