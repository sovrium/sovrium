/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The NAMES of the gates, and the drift checks' skip flags, with nothing else.
 *
 * `check-drift.ts` imports every drift module to build its registry, so reading
 * a name or a flag from it costs the whole drift closure (and `check-quality.ts`
 * paid exactly that to forward skip flags). This module is the light half: the
 * registry binds each check's `run` to an entry here through {@link driftGate},
 * the quality pipeline types its step names against {@link QUALITY_STEP_NAMES},
 * and `Gate Contract Coverage` reads both lists without importing either.
 *
 * Order is the registry's order. A check is added here AND bound in a registry
 * list; `check-drift.test.ts` fails when an entry is bound twice or not at all.
 */

/** One drift check: its name, and the flag that skips it (absent = unskippable). */
export interface DriftGateName {
  readonly name: string
  readonly skipFlag?: string
}

export const DRIFT_GATES = [
  { name: 'Bun Version Drift', skipFlag: '--skip-bun-version-drift' },
  { name: 'Workflow Pins', skipFlag: '--skip-workflow-pins' },
  { name: 'Issue Taxonomy Drift', skipFlag: '--skip-issue-taxonomy' },
  { name: 'Snapshot Zero Bytes', skipFlag: '--skip-snapshot-zero-bytes' },
  { name: 'Snapshot Baselines Present', skipFlag: '--skip-snapshot-baselines-present' },
  { name: 'Unit Wall-Clock Bounds', skipFlag: '--skip-unit-wall-clock' },
  { name: 'Domain Test Substance', skipFlag: '--skip-domain-test-substance' },
  { name: 'Cost Criteria Comparisons', skipFlag: '--skip-cost-criteria' },
  { name: 'Vendored Snapshot Drift', skipFlag: '--skip-vendored-snapshot-drift' },
  { name: 'Shadcn Provenance', skipFlag: '--skip-shadcn-provenance' },
  { name: 'Shadcn Token Contract', skipFlag: '--skip-shadcn-token-contract' },
  { name: 'Shadcn Dependency Allow-List', skipFlag: '--skip-shadcn-dependency-allow-list' },
  { name: 'Primitive Payload Ledger', skipFlag: '--skip-primitive-payload-ledger' },
  { name: 'Part Vocabulary', skipFlag: '--skip-part-vocabulary' },
  { name: 'Superseded Files', skipFlag: '--skip-superseded-files' },
  { name: 'Variant Mechanism', skipFlag: '--skip-variant-mechanism' },
  { name: 'Shadcn Registry Drift', skipFlag: '--skip-shadcn-registry-drift' },
  { name: 'Shadcn Reference Drift', skipFlag: '--skip-shadcn-reference-drift' },
  { name: 'Console Block Parity', skipFlag: '--skip-console-block-parity' },
  { name: 'Design Adapter Contract Drift', skipFlag: '--skip-design-adapter-contract-drift' },
  { name: 'Import Source Contract Drift', skipFlag: '--skip-import-source-contract-drift' },
  { name: 'Figma Plugin Drift', skipFlag: '--skip-figma-plugin-drift' },
  { name: 'Console Design Reference Drift', skipFlag: '--skip-console-design-reference' },
  { name: 'Impeccable Version Drift', skipFlag: '--skip-impeccable-version-drift' },
  { name: 'Rendered Button Anatomy', skipFlag: '--skip-rendered-button-anatomy' },
  { name: 'Third-Party License Drift', skipFlag: '--skip-third-party-licenses' },
  { name: 'Desktop Version Drift', skipFlag: '--skip-desktop-version-drift' },
  { name: 'CLI Voice Drift', skipFlag: '--skip-cli-voice-drift' },
  { name: 'Design Token Drift' },
  { name: 'Brand Zone Drift' },
  { name: 'Chart Palette Drift', skipFlag: '--skip-chart-palette-drift' },
  { name: 'Schema Drift', skipFlag: '--skip-schema-drift' },
  { name: 'Embedded TS-Lib Drift', skipFlag: '--skip-embedded-ts-drift' },
  { name: 'Sandbox Globals Drift', skipFlag: '--skip-sandbox-globals-drift' },
  { name: 'Config Types Declaration Drift', skipFlag: '--skip-config-types-drift' },
  { name: 'Sovrium Specifier Surface Drift', skipFlag: '--skip-sovrium-surface' },
  { name: 'Admin Config Only', skipFlag: '--skip-admin-config-only' },
  { name: 'Kit Stamp Drift', skipFlag: '--skip-kit-stamp-drift' },
  { name: 'Audit Log Label Drift', skipFlag: '--skip-audit-log-labels' },
  { name: 'Library Entry Validity', skipFlag: '--skip-library-entries' },
  { name: 'Library Operations', skipFlag: '--skip-library-operations' },
  { name: 'Skills Reference Drift', skipFlag: '--skip-skills-references' },
  { name: 'CodeContext Mirror Parity', skipFlag: '--skip-codecontext-parity' },
  { name: 'Template Helper Drift', skipFlag: '--skip-template-helpers-drift' },
  { name: 'Template Arbitrary-Class Drift', skipFlag: '--skip-template-classes' },
  { name: 'SQLite Coverage Drift', skipFlag: '--skip-sqlite-coverage-drift' },
  { name: 'Released Migration Immutability', skipFlag: '--skip-migration-immutability' },
  { name: 'Migration Snapshot Chain', skipFlag: '--skip-migration-snapshot-chain' },
  { name: 'Postgres-Only DDL Gating', skipFlag: '--skip-pg-ddl-gating' },
  { name: 'Engine Script Importers', skipFlag: '--skip-engine-script-importers' },
  { name: 'SQL Literal Markers', skipFlag: '--skip-sql-literal-markers' },
  { name: 'Change Feed Write Coverage', skipFlag: '--skip-change-feed-write-coverage' },
  { name: 'Data Plan Coverage', skipFlag: '--skip-data-plan-coverage' },
  { name: 'Anonymous Request Bounds', skipFlag: '--skip-anonymous-request-bounds' },
  { name: 'Docs Link Drift', skipFlag: '--skip-docs-links-drift' },
  { name: 'README Drift', skipFlag: '--skip-readme' },
  { name: 'Doc Version Header Drift', skipFlag: '--skip-doc-version-drift' },
  { name: 'Docs CLI Command Drift', skipFlag: '--skip-docs-cli-drift' },
  { name: 'Doc Description Length', skipFlag: '--skip-doc-description-length' },
  { name: 'Spaced Em Dash Drift', skipFlag: '--skip-spaced-em-dash' },
  { name: 'Docs Schema Vocabulary Drift', skipFlag: '--skip-docs-schema-vocab-drift' },
  { name: 'Docs Config Fence Drift', skipFlag: '--skip-docs-config-fence-drift' },
  { name: 'Docs Internal Reference Drift', skipFlag: '--skip-docs-internal-references' },
  { name: 'Docs Readability', skipFlag: '--skip-docs-readability' },
  { name: 'Refusal Version Drift', skipFlag: '--skip-refusal-version' },
  { name: 'Competitor Name Drift', skipFlag: '--skip-competitor-names' },
  { name: 'Public Content', skipFlag: '--skip-public-content' },
  { name: 'Instruction Budget', skipFlag: '--skip-instruction-budget' },
  { name: 'Agent Context Budget', skipFlag: '--skip-agent-context-budget' },
  { name: 'Agent Tool Parity', skipFlag: '--skip-agent-tool-parity' },
  { name: 'Optional Resource Catalogue', skipFlag: '--skip-optional-resource-catalogue' },
  { name: 'Lint Canary', skipFlag: '--skip-lint-canary' },
  { name: 'Skill Eval Tools Drift', skipFlag: '--skip-skill-eval-tools' },
  { name: 'Agent Instructions Drift', skipFlag: '--skip-agent-instructions' },
  { name: 'Agent Files', skipFlag: '--skip-agent-files' },
  { name: 'Committed Guard Rules', skipFlag: '--skip-committed-guard-rules' },
  { name: 'Own Runtime Catalogue Drift', skipFlag: '--skip-own-runtime-catalogue' },
  { name: 'Config Write HTTP Isolation', skipFlag: '--skip-config-write-http-isolation' },
  { name: 'Row-Level Door Census', skipFlag: '--skip-row-level-door-census' },
  { name: 'Share Door Census', skipFlag: '--skip-share-door-census' },
  { name: 'Admission Class Census', skipFlag: '--skip-admission-class-census' },
  { name: 'No-Auth Door Census', skipFlag: '--skip-no-auth-door-census' },
  { name: 'Organization Door Census', skipFlag: '--skip-organization-door-census' },
  { name: 'NODE_ENV Census', skipFlag: '--skip-node-env-census' },
  { name: 'Kernel Duplicate Names', skipFlag: '--skip-kernel-duplicate-names' },
  { name: 'Canonical JSON Single Definition', skipFlag: '--skip-canonical-json-definition' },
  { name: 'Type-Only Allowance Truth', skipFlag: '--skip-type-only-allowances' },
  { name: 'Database Proxy Census', skipFlag: '--skip-database-proxy-census' },
  { name: 'Record Forget Pairs', skipFlag: '--skip-record-forget-pairs' },
  { name: 'Error Envelope Drift', skipFlag: '--skip-error-envelope-drift' },
  { name: 'Infrastructure Key Census', skipFlag: '--skip-infrastructure-key-census' },
  { name: 'Dead Option Census', skipFlag: '--skip-dead-schema-options' },
  { name: 'Write Receipt Coverage', skipFlag: '--skip-write-receipt-coverage' },
  { name: 'SQL Read Shape', skipFlag: '--skip-sql-read-shape' },
  { name: 'Page Read Width Census', skipFlag: '--skip-page-read-width-census' },
  { name: 'Template Asset References', skipFlag: '--skip-template-asset-references' },
  { name: 'Template File Layout', skipFlag: '--skip-template-file-layout' },
  { name: 'Image Format Drift', skipFlag: '--skip-image-format-drift' },
  { name: 'Admin MCP Parity', skipFlag: '--skip-admin-mcp-parity' },
  { name: 'Permission Evaluator Drift', skipFlag: '--skip-permission-evaluator-drift' },
  { name: 'Component Renderer Drift', skipFlag: '--skip-component-renderer-drift' },
  { name: 'Schema Option Census', skipFlag: '--skip-schema-option-census' },
  { name: 'Doc Annotation Census', skipFlag: '--skip-doc-annotation-census' },
  { name: 'Doc File Presence', skipFlag: '--skip-doc-coverage' },
  { name: 'Island Drift', skipFlag: '--skip-island-drift' },
  { name: 'Island Props Forwarding', skipFlag: '--skip-island-props-forwarding' },
  { name: 'Island Payload Budget', skipFlag: '--skip-island-payload-budget' },
  { name: 'Performance Budget Drift', skipFlag: '--skip-performance-budget-drift' },
  { name: 'Config Compatibility', skipFlag: '--skip-config-compat' },
  { name: 'Effect Runtime Drift', skipFlag: '--skip-effect-runtime-drift' },
  { name: 'Effect Span Census', skipFlag: '--skip-effect-span-census' },
  { name: 'Spec Oracle Drift', skipFlag: '--skip-spec-oracle-drift' },
  { name: 'Stale RED Claim Drift', skipFlag: '--skip-stale-red-claims' },
  { name: 'Decision Id Drift', skipFlag: '--skip-decision-ids' },
  { name: 'Spec Id Uniqueness', skipFlag: '--skip-spec-id-uniqueness' },
  { name: 'Spec Count Header Drift', skipFlag: '--skip-spec-count-header-drift' },
  { name: 'Domain Header Drift', skipFlag: '--skip-domain-header-drift' },
  { name: 'Spec Source Header Drift', skipFlag: '--skip-spec-source-drift' },
  { name: 'Spec Mapping Coverage', skipFlag: '--skip-spec-mapping-coverage' },
  { name: 'Boundary Pattern Liveness', skipFlag: '--skip-boundary-liveness' },
  { name: 'ESLint Files Liveness', skipFlag: '--skip-eslint-files-liveness' },
  { name: 'Layout Drift', skipFlag: '--skip-layout' },
  { name: 'Layout Scorecard', skipFlag: '--skip-layout-scorecard' },
  { name: 'File Structure Doc Drift', skipFlag: '--skip-file-structure-doc' },
  { name: 'Path Reference Drift', skipFlag: '--skip-path-references' },
  { name: 'Comment Internal-Id Drift', skipFlag: '--skip-comment-ids' },
  { name: 'Temp Directory Prefix Drift', skipFlag: '--skip-tmp-prefix' },
  { name: 'Public Changelog Scope Drift', skipFlag: '--skip-changelog-scopes' },
  { name: 'File Size Ceilings', skipFlag: '--skip-ceilings' },
  { name: 'CSS Attribution Census', skipFlag: '--skip-css-attribution' },
  { name: 'CSS Island Hosts', skipFlag: '--skip-css-island-hosts' },
  { name: 'Generated Assets Drift', skipFlag: '--skip-generated-assets-drift' },
  { name: 'Gate Contract Coverage', skipFlag: '--skip-gate-contract-coverage' },
] as const satisfies readonly DriftGateName[]

export type DriftCheckName = (typeof DRIFT_GATES)[number]['name']

/** Every drift skip flag, in registry order (`check-quality.ts` forwards these). */
export const DRIFT_SKIP_FLAGS: readonly string[] = DRIFT_GATES.flatMap((gate) =>
  'skipFlag' in gate ? [gate.skipFlag] : []
)

/**
 * The registry half of an entry: `{ ...driftGate('Schema Drift'), run }`. The
 * name is typed against {@link DRIFT_GATES}, so a misspelt name does not compile,
 * and the flag lives here only.
 */
export const driftGate = <N extends DriftCheckName>(
  name: N
): Extract<(typeof DRIFT_GATES)[number], { readonly name: N }> => {
  const gate = DRIFT_GATES.find((entry) => entry.name === name)
  if (gate === undefined) throw new Error(`driftGate: no registry entry named ${name}`)
  return gate as Extract<(typeof DRIFT_GATES)[number], { readonly name: N }>
}

/**
 * The top-level steps of `bun run quality`, as `check-quality.ts` names them
 * (it types every step's `name` against this list).
 */
export const QUALITY_STEP_NAMES = [
  'Format',
  'Lint',
  'Workflow Lint',
  'Drift Checks',
  'Committed Secrets',
  'Dependency Audit',
  'TypeScript',
  'Effect Diagnostics',
  'Declaration Emit',
  'Unit Tests',
  'Knip',
  'Test File Presence',
  'E2E Regression Tests',
  'E2E Ran Gate',
] as const

export type QualityStepName = (typeof QUALITY_STEP_NAMES)[number]
