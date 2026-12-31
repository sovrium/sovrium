#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Global Drift Check Orchestrator
 *
 * Consolidates every "committed-artifact staleness" drift check into ONE gate.
 * Each check shares the same shape: regenerate/derive an artifact from its
 * source of truth, compare against the committed copy, and fail with the exact
 * regenerate-and-commit command. This orchestrator runs them all in-process,
 * in one Bun process.
 *
 * Checks (imported as `run*()` functions; each source file keeps its own
 * standalone `import.meta.main` CLI shim):
 *   - Design Token Drift         (check-design-tokens.ts — unskippable, DEC-026)
 *   - Brand Zone Drift           (check-brand-zone-drift.ts — unskippable; the template apps)
 *   - Schema Drift               (check-schema-drift.ts)
 *   - Embedded TS-Lib Drift      (check-embedded-ts-version-drift.ts)
 *   - Sandbox Globals Drift      (check-sandbox-globals-drift.ts)
 *   - Config Types Declaration Drift (check-config-types-declaration.ts)
 *   Sovrium Specifier Surface Drift — every `from 'sovrium'` import in the CLI config
 *                                fixtures is type-only and names something the
 *                                shipped declaration exports
 *                                (check-sovrium-specifier-surface.ts)
 *   Admin Config Only          — the console is config, never builder code
 *                                (check-admin-config-only.ts; the console's own
 *                                import direction is held by the `admin-config`
 *                                boundary element)
 *   Kit Stamp Drift            — every kit type a design-system console page stamps
 *                                on a real element is a catalogued component type
 *                                (check-kit-stamp-drift.ts)
 *   Audit Log Label Drift      — every audit action, resource type, transport and
 *                                result has a label in every map of the console's
 *                                audit-log page, the maps agree, each `$t:` key is in EN and FR
 *                                (check-audit-log-labels.ts)
 *   Library Entry Validity     — every `sovrium library` entry decodes inside a
 *                                minimal app, resolves its requirements, declares
 *                                every `$env` it reads, is documented, ships no
 *                                internal reference and no artwork
 *                                (check-library-entries.ts)
 *   Library Operations         — every generated operation set has its recorded
 *                                digest, regenerates byte-equal from its pinned
 *                                vendor spec when that is on the machine, decodes
 *                                as connection operations, ships functional facts
 *                                only, and stays within its size ceiling
 *                                (check-library-operations.ts)
 *   Skills Reference Drift     — every Agent Skill names only what the binary
 *                                has: manual addresses that resolve, config
 *                                tool suffixes the MCP server publishes,
 *                                reference links that exist, current generated
 *                                catalogues (check-skills-references.ts)
 *   - CodeContext Mirror Parity  (check-codecontext-mirror-parity.ts)
 *   - Template Helper Drift      (check-template-helpers-drift.ts)
 *   - SQLite Coverage Drift      (check-sqlite-coverage-drift.ts)
 *   - Released Migration Immutability (check-released-migration-immutability.ts)
 *   - Docs Link Drift            (check-docs-links.ts)
 *   - README Drift               (check-readme-drift.ts)
 *   - Docs CLI Command Drift     (check-docs-cli-commands.ts)
 *   - Doc Description Length     (check-doc-description-length.ts)
 *   - Docs Schema Vocabulary Drift (check-docs-schema-vocabulary.ts)
 *   - Docs Config Fence Drift    (check-docs-config-fences.ts)
 *   - Docs Internal Reference Drift (check-docs-internal-references.ts)
 *   - Docs Readability           (check-docs-readability.ts — REPORT-ONLY)
 *   - Instruction Budget, Agent Context Budget (lib/drift/harness-checks — sizes; 2nd REPORT-ONLY)
 *   - Gate Contract Coverage, Optional Resource Catalogue, Lint Canary, Skill Eval Tools Drift (id.)
 *   - Row-Level Door Census      (check-row-level-door-census.ts)
 *   - Database Proxy Census      (check-database-proxy-census.ts — ENFORCING)
 *   - Image Format Drift         (check-image-format-drift.ts)
 *   - Admin MCP Parity           (check-admin-mcp-parity-drift.ts)
 *   - Permission Evaluator Drift (check-permission-evaluator-drift.ts)
 *   - Component Renderer Drift   (check-component-renderer-drift.ts)
 *   - Doc Annotation Census    (check-doc-annotation-census.ts)
 *   - Schema Option Census      (check-schema-option-census.ts)
 *   - Effect Runtime Drift       (check-effect-runtime-drift.ts)
 *   - Effect Span Census         (check-effect-span-census.ts)
 *   - Island Drift               (check-island-drift.ts)
 *   - Issue Taxonomy Drift       (check-issue-taxonomy.ts)
 *   - Island Props Forwarding    (check-island-props-forwarding.ts — REPORT-ONLY)
 *   - Boundary Pattern Liveness  (check-boundary-liveness.ts)
 *   - ESLint Files Liveness      (check-eslint-files-liveness.ts)
 *   - Layout Drift               (check-layout.ts — ENFORCING per tree)
 *   - Layout Scorecard           (check-layout-scorecard.ts — REPORT-ONLY, see below)
 *   - File Structure Doc Drift   (check-file-structure-doc-drift.ts)
 *   - Path Reference Drift       (check-path-references.ts — BASELINED)
 *   - Comment Internal-Id Drift  (check-comment-internal-ids.ts — BASELINED ratchet)
 *   - Temp Directory Prefix Drift (check-tmp-prefix.ts)
 *   - Public Changelog Scope Drift  (check-public-changelog-scopes.ts)
 *   - Island Payload Budget      (check-island-payload-budget.ts)
 *   - Performance Budget Drift   (check-performance-budget.ts)
 *   - CSS Attribution Census / CSS Island Hosts (lib/drift/css-checks — census REPORT-ONLY)
 *   - Spec Oracle Drift          (check-spec-oracle-drift.ts — REPORT-ONLY)
 *   - Stale RED Claim Drift      (check-stale-red-claims.ts — BASELINED)
 *   - Generated Assets Drift     (check-generated-assets-drift.ts — MUTATING)
 *
 * Execution model (correctness, not speed):
 *   1. Pure-read checks run CONCURRENTLY (all read-only + fast).
 *   2. The single MUTATING check (generated-assets, which transiently rewrites
 *      committed `src/` files under a save→restore cycle) runs STRICTLY ALONE
 *      afterwards, so its writes can never overlap a concurrent read.
 *   3. ALL outcomes are aggregated; every failed check's verbatim report is
 *      printed (reporting all drift at once, not fail-fast on the first).
 *
 * Invoked by:
 *   - `bun run scripts/quality/check-drift.ts` (standalone; supports every --skip-* flag)
 *   - `bun run quality` (via scripts/quality/check-quality.ts, as the "Drift Checks" gate)
 *
 * Flags:
 *   --skip-drift                    skip the ENTIRE gate (no checks run)
 *   --skip-bun-version-drift        skip Bun Version Drift
 *   --skip-workflow-pins            skip Workflow Pins
 *   --skip-snapshot-{zero-bytes,baselines-present}  skip Snapshot Zero Bytes / Baselines Present (lib/drift/test-suite-checks)
 *   --skip-issue-taxonomy           skip Issue Taxonomy Drift
 *   --skip-vendored-snapshot-drift  skip Vendored Snapshot Drift
 *   --skip-shadcn-*, --skip-{design-adapter,import-source}-contract-drift, --skip-figma-plugin-drift, --skip-console-design-reference, --skip-impeccable-version-drift, --skip-rendered-button-anatomy  (lib/drift/{shadcn,design-system}-*)
 *   --skip-third-party-licenses     skip Third-Party License Drift
 *   --skip-desktop-version-drift    skip Desktop Version Drift
 *   --skip-chart-palette-drift      skip Chart Palette Drift
 *   --skip-generated-assets-drift   skip Generated Assets Drift
 *   --skip-schema-drift             skip Schema Drift
 *   --skip-embedded-ts-drift        skip Embedded TS-Lib Drift
 *   --skip-sandbox-globals-drift    skip Sandbox Globals Drift
 *   --skip-config-types-drift       skip Config Types Declaration Drift
 *   --skip-sovrium-surface          skip Sovrium Specifier Surface Drift
 *   --skip-admin-config-only        skip Admin Config Only
 *   --skip-record-forget-pairs      skip Record Forget Pairs
 *   --skip-error-envelope-drift     skip Error Envelope Drift
 *   --skip-kit-stamp-drift          skip Kit Stamp Drift
 *   --skip-audit-log-labels         skip Audit Log Label Drift
 *   --skip-library-entries          skip Library Entry Validity
 *   --skip-library-operations       skip Library Operations
 *   --skip-skills-references        skip Skills Reference Drift
 *   --skip-codecontext-parity       skip CodeContext Mirror Parity
 *   --skip-template-helpers-drift   skip Template Helper Drift
 *   --skip-template-classes         skip Template Arbitrary-Class Drift
 *   --skip-sqlite-coverage-drift    skip SQLite Coverage Drift
 *   --skip-migration-immutability   skip Released Migration Immutability
 *   --skip-pg-ddl-gating            skip Postgres-Only DDL Gating
 *   --skip-engine-script-importers  skip Engine Script Importers
 *   --skip-docs-links-drift         skip Docs Link Drift
 *   --skip-readme                   skip README Drift
 *   --skip-doc-version-drift        skip Doc Version Header Drift
 *   --skip-docs-cli-drift           skip Docs CLI Command Drift
 *   --skip-doc-description-length   skip Doc Description Length (ENFORCING)
 *   --skip-docs-schema-vocab-drift  skip Docs Schema Vocabulary Drift
 *   --skip-docs-config-fence-drift  skip Docs Config Fence Drift
 *   --skip-docs-internal-references skip Docs Internal Reference Drift (ENFORCING)
 *   --skip-docs-readability         skip Docs Readability (report-only)
 *   --skip-instruction-budget / -agent-context-budget / -agent-tool-parity (lib/drift/harness-checks)
 *   --skip-gate-contract-coverage / -optional-resource-catalogue / -skill-eval-tools (lib/drift/harness-checks)
 *   --skip-row-level-door-census    skip Row-Level Door Census (ENFORCING)
 *   --skip-database-proxy-census    skip Database Proxy Census
 *   --skip-image-format-drift       skip Image Format Drift
 *   --skip-admin-mcp-parity            skip Admin MCP Parity
 *   --skip-permission-evaluator-drift  skip Permission Evaluator Drift
 *   --skip-component-renderer-drift    skip Component Renderer Drift
 *   --skip-doc-annotation-census       skip Doc Annotation Census (ENFORCING)
 *   --skip-doc-coverage                skip Doc File Presence
 *   --skip-schema-option-census        skip Schema Option Census
 *   --skip-effect-runtime-drift     skip Effect Runtime Drift
 *   --skip-effect-span-census       skip Effect Span Census (span coverage)
 *   --skip-island-drift             skip Island Drift
 *   --skip-island-props-forwarding  skip Island Props Forwarding (report-only)
 *   --skip-boundary-liveness        skip Boundary Pattern Liveness
 *   --skip-eslint-files-liveness    skip ESLint Files Liveness
 *   --skip-layout                   skip Layout Drift
 *   --skip-layout-scorecard         skip Layout Scorecard (report-only; WITHOUT `--strict`,
 *                                   which waits for the `SRC_DEFERRED` rows of `eslint/layout-policy.ts`
 *                                   to reach zero — read the count off the scorecard, never off this header)
 *   --skip-file-structure-doc       skip File Structure Doc Drift
 *   --skip-path-references          skip Path Reference Drift
 *   --skip-comment-ids              skip Comment Internal-Id Drift
 *   --skip-tmp-prefix               skip Temp Directory Prefix Drift
 *   --skip-changelog-scopes         skip Public Changelog Scope Drift
 *   --skip-ceilings                 skip File Size Ceilings
 *   --skip-island-payload-budget    skip Island Payload Budget
 *   --skip-performance-budget-drift skip Performance Budget Drift
 *   --skip-css-attribution, --skip-css-island-hosts  skip CSS Attribution Census / CSS Island Hosts
 *   --skip-spec-oracle-drift        skip Spec Oracle Drift (report-only)
 *   --skip-stale-red-claims         skip Stale RED Claim Drift
 *   --skip-decision-ids, --skip-spec-id-uniqueness  skip Decision Id Drift / Spec Id Uniqueness (lib/drift/id-checks)
 *   (Design Token Drift and Brand Zone Drift are unskippable: design-system
 *    locks, and a lock that can be routed around is a suggestion.)
 *
 * Exit codes: 0 all checks clean (or all skipped), 1 any check failed.
 */

import * as Effect from 'effect/Effect'
import {
  formatDuration,
  printFailure,
  printJournal,
  printStderr,
} from '@/infrastructure/logging/cli-output'
import { runAdminConfigOnly } from '../drift/check-admin-config-only'
import { runAdminMcpParityDrift } from '../drift/check-admin-mcp-parity-drift'
import { runAnonymousRequestBounds } from '../drift/check-anonymous-request-bounds'
import { runAuditLogLabels } from '../drift/check-audit-log-labels'
import { runBoundaryLiveness } from '../drift/check-boundary-liveness'
import { runBrandZoneDrift } from '../drift/check-brand-zone-drift'
import { runBunVersionDrift } from '../drift/check-bun-version-drift'
import { runChartPaletteDrift } from '../drift/check-chart-palette-drift'
import { runCliVoiceDrift } from '../drift/check-cli-voice'
import { runCodeContextMirrorParity } from '../drift/check-codecontext-mirror-parity'
import { runCommentInternalIds } from '../drift/check-comment-internal-ids'
import { runComponentRendererDrift } from '../drift/check-component-renderer-drift'
import { runConfigCompatibility } from '../drift/check-config-compatibility'
import { runConfigTypesDeclarationDrift } from '../drift/check-config-types-declaration'
import { runDesignTokenDrift } from '../drift/check-design-tokens'
import { runDesktopVersionDrift } from '../drift/check-desktop-version-drift'
import { runDocAnnotationCensus } from '../drift/check-doc-annotation-census'
import { runDocCoverage } from '../drift/check-doc-coverage'
import { runDocDescriptionLength } from '../drift/check-doc-description-length'
import { runDocVersionDriftAsync } from '../drift/check-doc-version-drift'
import { runDocsCliCommandsDrift } from '../drift/check-docs-cli-commands'
import { runDocsConfigFenceDrift } from '../drift/check-docs-config-fences'
import { runDocsLinksDrift } from '../drift/check-docs-links'
import { runDocsSchemaVocabularyDrift } from '../drift/check-docs-schema-vocabulary'
import { runDomainHeaderDrift } from '../drift/check-domain-header-drift'
import { runEffectRuntimeDrift } from '../drift/check-effect-runtime-drift'
import { runEffectSpanCensus } from '../drift/check-effect-span-census'
import { runEmbeddedTsDrift } from '../drift/check-embedded-ts-version-drift'
import { runEslintFilesLiveness } from '../drift/check-eslint-files-liveness'
import { runFileSizeCeilings } from '../drift/check-file-size-ceilings'
import { runFileStructureDocDrift } from '../drift/check-file-structure-doc-drift'
import { runGeneratedAssetsDrift } from '../drift/check-generated-assets-drift'
import { runImageFormatDrift } from '../drift/check-image-format-drift'
import { runIslandDrift } from '../drift/check-island-drift'
import { runIslandPayloadBudget } from '../drift/check-island-payload-budget'
import { runIslandPropsForwardingDrift } from '../drift/check-island-props-forwarding'
import { runIssueTaxonomyDrift } from '../drift/check-issue-taxonomy'
import { runKitStampDrift } from '../drift/check-kit-stamp-drift'
import { runLayoutDrift } from '../drift/check-layout'
import { runLayoutScorecard } from '../drift/check-layout-scorecard'
import { runLibraryEntryValidity } from '../drift/check-library-entries'
import { runLibraryOperations } from '../drift/check-library-operations'
import { runPathReferenceDrift } from '../drift/check-path-references'
import { runPerformanceBudgetDrift } from '../drift/check-performance-budget'
import { runPermissionEvaluatorDrift } from '../drift/check-permission-evaluator-drift'
import { runPublicChangelogScopeDrift } from '../drift/check-public-changelog-scopes'
import { runReadmeDrift } from '../drift/check-readme-drift'
import { runSandboxGlobalsDrift } from '../drift/check-sandbox-globals-drift'
import { runSchemaDrift } from '../drift/check-schema-drift'
import { runSchemaOptionCensus } from '../drift/check-schema-option-census'
import { runSkillsReferences } from '../drift/check-skills-references'
import { runSovriumSpecifierSurfaceDrift } from '../drift/check-sovrium-specifier-surface'
import { runSpacedEmDash } from '../drift/check-spaced-em-dash'
import { runSpecCountHeaderDrift } from '../drift/check-spec-count-header-drift'
import { runSpecMappingCoverage } from '../drift/check-spec-mapping-coverage'
import { runSpecOracleDrift } from '../drift/check-spec-oracle-drift'
import { runSpecSourceHeaderDrift } from '../drift/check-spec-source-header-drift'
import { runStaleRedClaimsDrift } from '../drift/check-stale-red-claims'
import { runTemplateArbitraryClasses } from '../drift/check-template-arbitrary-classes'
import { runTemplateHelpersDrift } from '../drift/check-template-helpers-drift'
import { runThirdPartyLicenses } from '../drift/check-third-party-licenses'
import { runTmpPrefixDrift } from '../drift/check-tmp-prefix'
import { runVendoredSnapshotDrift } from '../drift/check-vendored-snapshot-drift'
import { runWorkflowPins } from '../drift/check-workflow-pins'
import { CSS_DRIFT_CHECKS } from '../lib/drift/css-checks'
import { IDLE_LOAD, deadlineFor, renderDeadlineCensus } from '../lib/drift/deadlines'
import { DESIGN_SYSTEM_DRIFT_CHECKS } from '../lib/drift/design-system-checks'
import { DOCS_PROSE_DRIFT_CHECKS } from '../lib/drift/docs-prose-checks'
import { HARNESS_DRIFT_CHECKS } from '../lib/drift/harness-checks'
import { ID_DRIFT_CHECKS } from '../lib/drift/id-checks'
import { driftGate } from '../lib/drift/registry-names'
import { SHADCN_DRIFT_CHECKS } from '../lib/drift/shadcn-checks'
import { SRC_CENSUS_DRIFT_CHECKS } from '../lib/drift/src-census-checks'
import { TEST_SUITE_DRIFT_CHECKS } from '../lib/drift/test-suite-checks'
import { runSteps } from '../lib/effect/steps'
import { gateContractLine } from '../lib/gate-contract'
import { loadReading, type LoadReading, type MachineLoad } from '../lib/load-aware-budget'
import { suppressScopeNotes, toolBanner } from '../lib/tool-output'
import { DATABASE_DRIFT_CHECKS } from './check-drift-database-checks'
import type { DriftOutcome } from '../lib/drift-types'
import type { Step, StepOutcome } from '../lib/effect/steps'
import type * as Duration from 'effect/Duration'

export interface DriftCheck {
  readonly name: string
  /** CLI flag that skips this check; `undefined` = unskippable (Design Token Drift). */
  readonly skipFlag?: string
  /**
   * True ONLY for checks that transiently mutate the working tree. Mutating
   * checks run strictly serially, never concurrently with a read.
   */
  readonly mutating?: boolean
  /** This check's own deadline; defaults to `DEFAULT_CHECK_TIMEOUT` (`lib/drift/deadlines.ts`). */
  readonly timeout?: Duration.Duration
  readonly run: () => DriftOutcome | Promise<DriftOutcome>
}

/**
 * The full registry. Pure-read checks first (run concurrently); the mutating
 * check last (run alone). Names mirror the original `check-quality.ts` step
 * labels so failure output stays familiar.
 */
const CHECKS: readonly DriftCheck[] = [
  // Binds the Bun pin across this repository's declarations: CI installs the
  // `package.json` version, a laptop runs its own, and both touch bun.lock.
  { ...driftGate('Bun Version Drift'), run: runBunVersionDrift },
  // Vendored Snapshot Drift binds each upstream `vendor:fetch` brings (vendored-snapshots.json,
  // ADR-031) to its installed version, and refuses any file tracked under `vendor/`.
  // SHA-pinned `uses:` + no top-level write permission (check-workflow-pins.ts).
  { ...driftGate('Workflow Pins'), run: () => runWorkflowPins() },
  // labels.yml == specs/ domains == issue forms == triage workflow == file-issue.ts (ADR-048).
  {
    ...driftGate('Issue Taxonomy Drift'),
    run: () => runIssueTaxonomyDrift(),
  },
  // E2E baselines (none empty, none missing) and unit tests (no sub-second wall-clock bound).
  ...TEST_SUITE_DRIFT_CHECKS,
  {
    ...driftGate('Vendored Snapshot Drift'),
    run: () => runVendoredSnapshotDrift(),
  },
  // The shadcn parity gates (ADR-045), beginning with Shadcn Registry Drift on this model.
  ...SHADCN_DRIFT_CHECKS,
  ...DESIGN_SYSTEM_DRIFT_CHECKS,
  // Every license whose TEXT must travel (MPL, OFL, PSF, NOTICE…) is in `licenses/`, and shipped.
  {
    ...driftGate('Third-Party License Drift'),
    run: () => runThirdPartyLicenses(),
  },
  // Third in the "a pin outside the file that declares it" cluster, after Bun
  // Version Drift and Vendored Snapshot Drift. This one binds the desktop
  // shell's four version declarations to the root `package.json` — ADR-036 D8
  // names the cost it protects against ("Two runtimes to keep in step"), and the
  // only other check on that invariant runs at LAUNCH, on the user's machine.
  //
  // It passes on a tree with no `desktop/` in it, because the release plumbing
  // lands before the scaffold and the two cannot share a commit (`desktop/` is
  // a product path, `scripts/` is not). That branch fires only when ALL FOUR
  // manifests are absent; one of them appearing makes every one required.
  {
    ...driftGate('Desktop Version Drift'),
    run: () => runDesktopVersionDrift(),
  },
  { ...driftGate('CLI Voice Drift'), run: () => runCliVoiceDrift() },
  { ...driftGate('Design Token Drift'), run: () => runDesignTokenDrift() },
  // Adjacent to Design Token Drift on purpose: they are the design-system
  // locks, and reading them together is how the summary stays legible. Also
  // unskippable — see the flag block in the header.
  { ...driftGate('Brand Zone Drift'), run: () => runBrandZoneDrift() },
  // Beside the design-system locks, but skippable: those two guard the ONE
  // token source, this one guards hand-kept COPIES of a slice of it. The five
  // chart series hues live in `DEFAULT_CHART_COLORS`, and the calendar and
  // timeline islands each keep a literal `#RRGGBB` copy because
  // `deriveOptionChipColors` parses nothing else; a `var(--chart-N, #…)`
  // fallback would carry another copy of one slot. Nothing compared them before.
  {
    ...driftGate('Chart Palette Drift'),
    run: () => runChartPaletteDrift(),
  },
  { ...driftGate('Schema Drift'), run: () => runSchemaDrift() },
  {
    ...driftGate('Embedded TS-Lib Drift'),
    run: () => runEmbeddedTsDrift(),
  },
  // Adjacent to Embedded TS-Lib Drift on purpose: both guard an INPUT to the
  // same startup validator, and both failure modes are a hard boot failure
  // rather than a degraded feature. That check holds the lib corpus's VERSION;
  // this one holds the sandbox's GLOBALS — the surface the runtime grants
  // (`vm.createContext` in code.ts) against the surface the validator can
  // resolve (`CODE_CONTEXT_PRELUDE`). A global granted at runtime and declared
  // nowhere the validator can see would make every config whose code action
  // touches it die at boot with `Cannot find name '…'`.
  {
    ...driftGate('Sandbox Globals Drift'),
    run: () => runSandboxGlobalsDrift(),
  },
  // Adjacent to Sandbox Globals Drift on purpose: same family — a DECLARED
  // TypeScript surface bound to what the runtime can actually provide, asserted
  // from outside the type system because one side is not a type.
  //
  // This one holds the `declare module 'sovrium'` payload the binary writes out
  // via `sovrium types`. Its invariant is that the payload declares TYPES ONLY.
  // That is not tidiness: `import type` is erased at transpile time so the
  // binary never resolves the specifier, while a VALUE import survives and dies
  // with `Cannot find package` — even with the package installed beside app.ts,
  // because the binary leaves bare-package specifiers unresolved. So a declaration
  // carrying a `defineConfig` helper gives tsc exit 0 and binary exit 1: it
  // type-checks, ships, and only then refuses to boot. Keeping values out makes that
  // import unreachable BY CONSTRUCTION — it fails type-check in the editor for the
  // ordinary reason that no such export exists.
  //
  // The floors matter as much as the predicate: "no value exports" is satisfied
  // perfectly by an EMPTY declaration, which also makes tsc exit 0 on any config
  // at all. CLI-PACKAGING-TYPES-002/003/005 pin all of it end-to-end.
  {
    ...driftGate('Config Types Declaration Drift'),
    run: () => runConfigTypesDeclarationDrift(),
  },
  // The consumer-side half of the check above. That one asserts the shipped payload
  // declares no VALUES; this asserts nobody IMPORTS one — or imports a name the
  // payload does not carry.
  //
  // Both halves are needed because the bare `sovrium` specifier resolves to two
  // different files. Outside this repo it is the `sovrium.d.ts` that `sovrium types`
  // writes; inside it is `src/index.ts`, via the tsconfig `paths` alias. `src/index.ts`
  // is the internal entry point, so it also exports four runtime values (`start`,
  // `build`, `prebuildSearchIndex`, `createAdmin`) that the declaration cannot and must
  // not carry. Nothing in the type system notices the difference.
  //
  // A name only the wider surface exports is green here and TS2305 for every author
  // outside this repo.
  //
  // ESLint cannot do this job. `no-restricted-imports` with `allowTypeImports` is the
  // obvious one-liner, but the config trees it would check sit in the GLOBAL
  // ignores of `eslint/base.config.ts`, so no rule reaches the files that need checking.
  {
    ...driftGate('Sovrium Specifier Surface Drift'),
    run: () => runSovriumSpecifierSurfaceDrift(),
  },
  // The console is preset pages, not TypeScript builders: a builder beside the
  // config would end the property that makes the console restylable by editing
  // `src/admin/config/design.ts` and hot-reloading `bun run app:admin`.
  //
  // The other half of the property, "the config does not reach back into the
  // engine", is held by the `admin-config` element type in
  // `eslint/boundaries.config.ts`, TYPE-ONLY and per-file.
  //
  // It parses rather than greps, and that is not fastidiousness. The Tailwind candidate
  // corpus in `generated-css-assets.generated.ts` HARVESTS IDENTIFIERS out of the tree it
  // scans, COMMENTS INCLUDED, so a retired name keeps a literal entry in a committed `src/`
  // file for as long as any comment still names it — however correctly. A text scan would
  // report findings for symbols that do not exist as code, on a count that moves when
  // someone edits an unrelated comment, and any threshold above zero is one a real
  // resurrection fits under.
  { ...driftGate('Admin Config Only'), run: runAdminConfigOnly },
  // Adjacent to Admin Config Only on purpose, and DOWNSTREAM of it: this check
  // IMPORTS `src/admin/app.ts` and walks the page tree it returns, which is
  // only possible while that config's single outside reference stays a type-only
  // `sovrium` import. The check above is what keeps this one runnable.
  //
  // What it gates is the design-system console's own dogfooding claim. The
  // section documents the component kit and is BUILT from the kit, and
  // `kitType()` is that sentence made mechanical: `data-design-kit-type` stamps, each
  // asserting that the element under it is an instance of a catalogued type.
  //
  // Nothing else in the repo reads those names. `kitType` is
  // `(type: string) => …` and `SCENE_TYPES` is `readonly string[]`, so a
  // catalogue change that renames a type leaves every stamp naming the old one
  // while typecheck and eslint see only a string. Of the three spec consumers,
  // `-003` reads mere PRESENCE (as its anti-vacuity control) and only `-118`
  // reads a name — `card`, mounted, at E2E cost.
  //
  // It IMPORTS rather than parses, which is the difference between working and
  // reporting the literal `type` as a component name: the heaviest stamp site
  // passes `kitType(type)` a VARIABLE from `SCENE_TYPES` inside a `.map()`, the
  // chassis stamps four more types onto every railed page from `sections.ts`,
  // and the type page mints most of the stamps through helpers. The imported tree
  // holds the resolved names, with no exception list to keep in step.
  //
  // A stale stamp serves no 404 the way a stale link does, so nothing but this
  // check reports one.
  { ...driftGate('Kit Stamp Drift'), run: () => runKitStampDrift() },
  // Beside Kit Stamp Drift because it too IMPORTS the console app. It holds the
  // audit-log page's label maps against the catalogue and enums in `src/domain`:
  // an engine change adding an action never touches `src/admin`, so the missing
  // label would otherwise surface only as a red E2E.
  {
    ...driftGate('Audit Log Label Drift'),
    run: () => runAuditLogLabels(),
  },
  // Adjacent to Kit Stamp Drift on purpose: both IMPORT an aggregated tree the
  // binary ships and walk what it evaluates to, because the thing checked is a
  // return value rather than a literal. Here it is the library catalogue —
  // `sovrium library add` copies each entry's `build()` output into an
  // operator's config, and an entry is a promise made by Sovrium, so a broken
  // one is worse than a missing one. The standalone census line, `walked N
  // entries`, is compared by `CLI-LIBRARY-CATALOGUE-004` with the count
  // `sovrium library list --format json` prints: a walk over nothing passes.
  {
    ...driftGate('Library Entry Validity'),
    run: () => runLibraryEntryValidity(),
  },
  // Beside Library Entry Validity: the entries' twin. The generated operation
  // sets (`src/library/generated/*.json.gz`) are machine output from pinned
  // vendor specifications, so the assertion that matters is regeneration —
  // byte-equal from the pinned bytes, whose sha256 is checked too — plus the
  // functional-facts-only rule, held by a structural allow-list
  // rather than a list of banned keys.
  {
    ...driftGate('Library Operations'),
    run: () => runLibraryOperations(),
  },
  // Beside the library, the other catalogue the binary ships to users' agents
  // (ADR-035 A2). A skill is prose an agent ACTS on, so a dead manual address
  // or an unpublished tool name is a command that fails on the user's machine;
  // every such claim is resolved against the real renderer and the real suffix
  // lists. ENFORCING, no ignore list.
  {
    ...driftGate('Skills Reference Drift'),
    run: () => runSkillsReferences(),
  },
  // Adjacent to Config Types Declaration Drift on purpose: same payload, one
  // axis over. That check asks whether the declaration is SHAPED right; this
  // asks whether its `CodeContext` still agrees with the other two hand-written
  // copies — src/index.ts (the `sovrium` alias target the emitter also reads) and,
  // critically, CODE_CONTEXT_PRELUDE in the typescript-validator, the BOOT GATE.
  //
  // Three copies, and until this check nothing enforced agreement between any
  // two of them. The stakes rose with `sovrium types`: the emitter's output went
  // from "what npm consumers get" to what EVERY TypeScript author gets.
  //
  // The failure mode is asymmetric. If the boot gate keeps a property the others
  // dropped, an operator body reading it PASSES startup validation and throws
  // TypeError at request time — the drift silently disables the very guarantee
  // the startup gate exists to provide. APP-AUTOMATION-ACTION-CODE-TS-004 does
  // not catch it: it asserts a MISSING property is rejected, never an EXTRA one.
  {
    ...driftGate('CodeContext Mirror Parity'),
    run: () => runCodeContextMirrorParity(),
  },
  // Adjacent to Sandbox Globals Drift on purpose: both bind a DECLARED operator
  // surface to the surface actually implemented, across a layer boundary the
  // type system cannot span. The failure modes differ in loudness, and this one
  // is the quieter and therefore worse: an unregistered helper produces no boot
  // error and no runtime error — `TemplateStringSchema` is a bare
  // `Schema.String`, and the template engine swallows helper failures and
  // returns the raw string. The operator just gets a wrong value in production.
  //
  // ENFORCING. It proves REGISTRATION, not behaviour; the arity/correctness half lives in
  // src/infrastructure/templates/handlebars-helpers*.test.ts.
  // See docs/architecture/patterns/template-helper-surface.md.
  {
    ...driftGate('Template Helper Drift'),
    run: () => runTemplateHelpersDrift(),
  },
  // No arbitrary Tailwind VARIANT (`[&_li]:px-3`, `data-[state=open]:x`) in the
  // shipped templates: a template is the first config a stranger copies, and a
  // selector keyed on the engine's markup breaks silently when that markup
  // moves. Arbitrary VALUES (`text-[13px]`) stay legal.
  //
  // ENFORCING: the templates were migrated onto the layout and part props and
  // hold at zero, so any new offender fails the run.
  {
    ...driftGate('Template Arbitrary-Class Drift'),
    run: () => runTemplateArbitraryClasses({ enforce: true }),
  },
  // The database family (dual-dialect DDL and configuration SQL), in its own module.
  ...DATABASE_DRIFT_CHECKS,
  // Every string an anonymous request body carries has a maximum length.
  {
    ...driftGate('Anonymous Request Bounds'),
    run: runAnonymousRequestBounds,
  },
  { ...driftGate('Docs Link Drift'), run: () => runDocsLinksDrift() },
  // The public front door. README.md is the repository's first page,
  // and every claim in it that a file can answer is held against that file:
  // template slugs (src/templates/catalog.json), `bun run` scripts (package.json),
  // the Bun / TypeScript pins, suite counts (SPEC-PROGRESS.md — lower bounds
  // recommended, because an exact figure fails the day the suite grows), the
  // "source-available" wording, and no promised visual/AI config editor.
  { ...driftGate('README Drift'), run: () => runReadmeDrift() },
  // Same family as the three Docs *Drift* checks below (published prose vs the
  // code it describes), one dimension over: the VERSION a doc claims, against
  // package.json. Measured before it existed: 4 of 18 single-package headers
  // and 2 CLAUDE.md Core Stack rows had drifted, silently.
  {
    ...driftGate('Doc Version Header Drift'),
    run: () => runDocVersionDriftAsync(),
  },
  {
    ...driftGate('Docs CLI Command Drift'),
    run: () => runDocsCliCommandsDrift(),
  },
  // An article's description is its exported <meta name="description">.
  {
    ...driftGate('Doc Description Length'),
    run: () => runDocDescriptionLength(),
  },
  { ...driftGate('Spaced Em Dash Drift'), run: runSpacedEmDash },
  // Adjacent to Docs CLI Command Drift on purpose: same failure mode (published
  // prose describing a capability the code no longer has), one dimension over —
  // config-as-code values instead of CLI invocations.
  {
    ...driftGate('Docs Schema Vocabulary Drift'),
    run: () => runDocsSchemaVocabularyDrift(),
  },
  // Adjacent to Docs Schema Vocabulary Drift on purpose, and its complement.
  // That check regex-scans `type:` VALUES in every fence, position-agnostically,
  // and prints its own limit on every run: "only `type:` discriminants
  // validated, not option/property names". This one closes that half — it hands
  // each placeable fence to `decodeAppConfigObject`, the same pipeline
  // `sovrium validate` runs, so a published PROPERTY NAME the schema rejects
  // fails the build: a `tag:` on a `text` component, which declares `element`, is
  // invisible to the vocabulary check. Neither subsumes the other: the
  // vocabulary check still covers `ts` fences and every fence this one cannot
  // confidently place.
  {
    ...driftGate('Docs Config Fence Drift'),
    run: () => runDocsConfigFenceDrift(),
  },
  // The same family, two more axes: fit to publish, and readable (the sibling's header).
  ...DOCS_PROSE_DRIFT_CHECKS,
  ...HARNESS_DRIFT_CHECKS,
  // The src/ censuses: row-level doors, no-auth branches, NODE_ENV, db proxy, forget pairs.
  ...SRC_CENSUS_DRIFT_CHECKS,
  { ...driftGate('Image Format Drift'), run: runImageFormatDrift },
  // ADR-022 A9: every mounted `GET /api/admin/*` is one admin read registry entry
  // (so one MCP tool) or a declared action. Reads the route table of a real boot.
  { ...driftGate('Admin MCP Parity'), run: runAdminMcpParityDrift },
  // A false-green detector rather than a docs-drift one: it fails when a spec
  // configures a permission key that no evaluator reads, i.e. a passing test
  // whose subject is inert. See the header of the check for why that is
  // definitionally vacuous.
  {
    ...driftGate('Permission Evaluator Drift'),
    run: () => runPermissionEvaluatorDrift(),
  },
  // Adjacent to Permission Evaluator Drift on purpose: same false-green family,
  // one surface over. It fails when a page-component type and its renderer
  // disagree about whether the other exists — in EITHER direction — because a
  // schema type with no renderer silently degrades to a bare <div>, and a
  // renderer no schema literal can name is code nothing can call.
  {
    ...driftGate('Component Renderer Drift'),
    run: () => runComponentRendererDrift(),
  },
  // Adjacent to Component Renderer Drift on purpose: the same catalogue, the
  // next question down. That one asks whether a schema `type:` can be DRAWN at
  // all; this asks whether the console can still say what that type ACCEPTS.
  // The recursive option walk backing every Configuration table reads the
  // Effect AST by `_tag` (`Objects` / `Arrays`, not `TypeLiteral` / `TupleType`)
  // and a walk against the wrong tags does not throw — it descends nowhere and
  // publishes one flat level, measured at 314 rows against a working 1,865. So
  // an Effect bump can empty every Configuration page in the console while the
  // route still answers 200 with an array. Floors the catalogue-wide total, the
  // five largest types BY NAME (an aggregate floor cannot see one branch dying
  // while another holds), and per-category coverage; prints its own census so a
  // silent pass is distinguishable from a walk over nothing.
  {
    ...driftGate('Schema Option Census'),
    run: () => runSchemaOptionCensus(),
  },
  // Adjacent to Schema Option Census on purpose: the same AST, the other
  // question. That check asks whether the walk still REACHES every option; this
  // asks whether each option it reaches says what it is for. ADR-035 puts the
  // narrowest tier of the manual on the schema node, so that deleting the node
  // deletes its documentation — a guarantee worth nothing while a node can land
  // with no prose and nothing anywhere asks.
  //
  // ENFORCING: an undescribed option fails the build with no ignore list and no
  // baseline. Three classes are report-only beside it — `described-via-check`,
  // the emitter-dropped descriptions, and `defaultNote`/`howTo` written but
  // reachable on no node.
  //
  // It walks the AST rather than `app.json` because the AST is what
  // `sovrium docs` reads. On check ordering: a description carried by a node's
  // own `checks` counts as the node's (ADR-035), because `Schema.Finite` and
  // `Schema.Int` ARE checks and an `annotate` after one has nowhere else to
  // land. The census prints them as `described-via-check` — the one shape where
  // the AST and the published `app.json` can still disagree.
  {
    ...driftGate('Doc Annotation Census'),
    run: () => runDocAnnotationCensus(),
  },
  // Its sibling, one tier out. The census above asks whether an OPTION says
  // what it is for; this asks whether a FEATURE has an article at all — the
  // middle row of ADR-035's placement rule, where a paragraph true of a schema
  // property directory, a component category or a CLI verb belongs.
  //
  // The declared half ENFORCES from the day it lands, in BOTH directions: a
  // listed directory without a `*.docs.md` fails, and so does a fragment in a
  // directory the list does not name. The second half is what makes the list a
  // map rather than a floor — without it prose can be written anywhere and the
  // tree stops being derivable from the declaration.
  //
  // The full census is far larger than what is written today, so it is
  // report-only with a RATCHET against a committed baseline: the covered count
  // may never go DOWN. Enforcing-at-total is the flip this gate is written to
  // receive, and it is one line.
  { ...driftGate('Doc File Presence'), run: () => runDocCoverage() },
  // Adjacent to Component Renderer Drift on purpose: the SAME false-green family,
  // one layer further down. Component Renderer Drift pairs a schema `type:` with a
  // renderer; this pairs the `data-island` marker that renderer EMITS with the
  // ISLANDS registry that must mount it. A renderer can be correctly registered
  // and still emit a marker for an island that does not exist — the SSR skeleton
  // renders, the page looks plausible, and the interactive component never
  // appears. That gap is named verbatim in Component Renderer Drift's own
  // SCOPE_NOTES; this check closes it.
  { ...driftGate('Island Drift'), run: () => runIslandDrift() },
  // Adjacent to Island Drift on purpose, and the third question about the same
  // seam. Island Drift asks whether an emitted marker HAS an island; Island
  // Payload Budget asks what the wiring costs; this asks whether the DATA
  // arrives — whether a schema-declared, authorable component field survives
  // `<type>Fields -> buildTypeSpecificElementProps -> renderer ->
  // data-island-props`. Nothing links those hops, and a field lost between them
  // is present on the server, absent in the browser, and silent in between (no
  // type error, no lint error, no unit failure).
  //
  // REPORT-ONLY, and deliberately so: the read side is not fully extractable
  // (the `props` bag is an open Schema.Record, and the registry passes it whole
  // into 18 helpers plus 3 dynamic-key sites), so gating would be a
  // false-positive factory and a check people learn to skip is worse than none.
  // It prints its findings AND the size of its own blind spot, and returns
  // `ok: true`.
  {
    ...driftGate('Island Props Forwarding'),
    run: () => runIslandPropsForwardingDrift(),
  },
  // Adjacent to Island Drift on purpose: the same subject (the island bundle), a
  // different failure mode. Island Drift asks whether an emitted marker has a
  // registry entry — a WIRING question. This asks what the wiring COSTS: whether
  // a component that should load on demand instead sits in the payload every
  // visitor downloads. One plain value import of a heavy field roughly DOUBLES
  // the eager closure while formatter, eslint AND typecheck all pass clean, so
  // no other gate in this pipeline observes it. The byte figures live in the
  // check's own header. Builds to a temp dir, never `dist/`, so it cannot
  // perturb the mutating Generated Assets Drift below.
  {
    ...driftGate('Island Payload Budget'),
    run: () => runIslandPayloadBudget(),
  },
  // Takes two surfaces off the list Island Payload Budget explicitly declines to weigh: the OTHER
  // universal payload (the `client-bundle.js` loader, its `client-chunks/`, and
  // `client-scripts/`), and the FULL island chunk corpus — megabytes, of which the eager closure
  // above is a small fraction. Both checks print their own live figures in their scope lines, so
  // neither is restated here. The corpus is embedded whole into the standalone binary, so its
  // growth is binary growth for every self-hoster whether or not the lazy chunk is ever fetched.
  //
  // Its sharp assertion is a cross-chunk DUPLICATION ratio per heavy library —
  // the thing a corpus byte ceiling cannot see, since a second 440 KB copy of
  // CodeMirror fits inside its headroom. The builder ships a
  // `codemirrorDedupePlugin` for it, and this is what guards that plugin.
  //
  // Deliberately budgets BYTES and not TIME: most of `sovrium validate` is Bun
  // startup, and an in-process decode number spreads widely even on an idle
  // machine, so a ceiling loose enough not to flake would only fire after E2E
  // timeouts already had.
  {
    ...driftGate('Performance Budget Drift'),
    run: () => runPerformanceBudgetDrift(),
  },
  // Every published config still validates, or is refused naming its replacement (ADR-039).
  { ...driftGate('Config Compatibility'), run: runConfigCompatibility },
  // The false-green family again, and the LAST question about a spec that the
  // other checks cannot ask. `Permission Evaluator Drift` catches a test whose
  // SUBJECT is inert; `sovrium/no-vacuous-assertion` catches an ASSERTION that
  // cannot fail. This catches the shape in between: a test that changes state
  // and then observes nothing that could have changed, so its only evidence is
  // the mutation's own 2xx. That is decidable only across a whole test body,
  // which is why it is here and not in ESLint.
  //
  // REPORT-ONLY (the `Island Props Forwarding` / `Docs Property Demo Drift`
  // precedent), and deliberately so: a real fraction of the population is
  // legitimate — an automation action whose run output IS its effect has no
  // external oracle to check — and a gate that fails on those acquires a
  // permanent skip flag, which measures nothing. Findings return `ok: true`;
  // four population floors and two canary fixtures still fail hard, so the
  // check cannot go quietly green by having stopped detecting anything.
  //
  // The two Effect gates below hold
  // `docs/architecture/patterns/effect-conventions.md`. They live here rather
  // than in ESLint for the reason every check in this file does: they are counts
  // over a WHOLE TREE, and no single file is wrong on its own. How many fiber
  // runtimes exist, whether the two merged automation layer lists have become
  // one, and how much of the use-case surface opens a span are questions a
  // per-file rule cannot even phrase.
  //
  // `Effect Runtime Drift` PARSES rather than greps, and that is measurable
  // rather than stylistic: prose about scoping outnumbers scoping several times
  // over, because each scoped resource explains its shape in a docblock and
  // several other sites explain why they cannot use it. A grep version
  // would clear its own floor on comments alone, for ever. The check prints both
  // figures — text occurrences and AST calls — on every run, so neither is
  // restated here. Same family as `Admin Config Only` next door, where the
  // Tailwind candidate corpus harvests identifiers out of comments.
  {
    ...driftGate('Effect Runtime Drift'),
    run: () => runEffectRuntimeDrift(),
  },
  // ENFORCING on coverage: every Effect-returning use-case export opens a span.
  // The walk floor, the CORPUS floor (a detector that stops recognising a
  // declaration idiom reports a plausible smaller number rather than throwing),
  // the coverage ratchet and the canary fixtures all fail hard too.
  {
    ...driftGate('Effect Span Census'),
    run: () => runEffectSpanCensus(),
  },
  { ...driftGate('Spec Oracle Drift'), run: runSpecOracleDrift },
  // Adjacent to Spec Oracle Drift on purpose: both ask what a spec file is really
  // doing versus what it appears to be doing. That one compares a test's actions
  // against its assertions; this one compares the file's PROSE against its markers
  // (a comment saying "these are `test.fixme()`" in a file that never calls it).
  // ENFORCING against a baseline drained to empty; the long form and the history are
  // its paragraph in `docs/architecture/quality-gates.md`.
  {
    ...driftGate('Stale RED Claim Drift'),
    run: () => runStaleRedClaimsDrift(),
  },
  // One number per ruling and per test: parallel lanes each take "the next id"
  // off their own copy, and a merge of two such additions raises no conflict.
  ...ID_DRIFT_CHECKS,
  // Adjacent to Stale RED Claim Drift on purpose: same family — a spec file's
  // own prose asserting something the file already answers, kept true by hand.
  // That one binds a sentence to a marker; this one refuses the declaration
  // outright, because a `Spec Count:` header copies a number derivable from the
  // file it sits in and nothing reads the copy. It asserts an ABSENCE, so unlike
  // every other check in this registry it has no number of its own to drift.
  {
    ...driftGate('Spec Count Header Drift'),
    run: () => runSpecCountHeaderDrift(),
  },
  // The second member of the family, and the same treatment for the same
  // reason. A `Domain:` header copies the `@domain:*` TAG that sits in the same
  // file's test tag arrays — the tag `check-progress.ts` requires on every
  // `@spec` and `@regression` and fails a build without. The header has no
  // reader, and the layer it would name is recoverable from the path. Asserts
  // an ABSENCE, so like its sibling it has no value of its own to drift.
  {
    ...driftGate('Domain Header Drift'),
    run: () => runDomainHeaderDrift(),
  },
  // The third member of the spec-header family, and deliberately the OPPOSITE
  // treatment to the one above it. `Spec Count:` is a copy of a value derivable
  // from the same file, so it is refused; `Source:` is a REFERENCE to a
  // different artifact — not derivable, recorded nowhere else, and the only
  // route from a failing test to the code under test — so it is repaired
  // instead. Copies get deleted, references get link-checked; do not collapse
  // the two by analogy.
  //
  // It exists because this rot is invisible when it happens: moving a module
  // orphans every header naming its old path while the specs still pass,
  // typecheck says nothing (a comment has no types) and eslint says nothing.
  // The dead pointers of `scripts/baselines/spec-source-baseline.json` are a
  // shrink-only list: a new one fails.
  {
    ...driftGate('Spec Source Header Drift'),
    run: () => runSpecSourceHeaderDrift(),
  },
  // Every shipped `src/` file either selects a spec through the Smart E2E rule
  // table or is declared CORE (whole-suite scope). ENFORCING with no ignore
  // list: a file no rule names selects NOTHING, silently, so a local Smart E2E
  // over it would report green after running zero specs. A new `src/` directory
  // fails here until it is
  // mapped or declared. Classification is `classifyFile` in
  // `scripts/lib/e2e-selection.ts`, the function both selection callers use.
  {
    ...driftGate('Spec Mapping Coverage'),
    run: () => runSpecMappingCoverage(),
  },
  // The three layout gates, adjacent because they read ONE data module
  // (`eslint/layout.ts`) and therefore cannot disagree with each other or with
  // the ESLint configs that read it too. They exist because placement is the
  // one property nothing else in this pipeline can see: a file in the wrong
  // directory is not a type error, not an illegal import, and not a lint
  // violation — it is a shape, and a shape needs a walk.
  //
  // Their floors and canaries throw on every run, so a walk that stopped
  // walking fails the build.
  // ENFORCING: `eslint-plugin-boundaries` is silent about its own reach in BOTH
  // directions — a file matching no element is skipped entirely, and an element
  // matching no file is an allow rule over an empty set — so neither shows up as
  // a lint finding.
  {
    ...driftGate('Boundary Pattern Liveness'),
    run: () => runBoundaryLiveness(),
  },
  // The same silence one config over: an ESLint `files:` entry that matches
  // nothing raises nothing, so an exact-path override outlives the file it
  // named. ENFORCING on literal paths and on `max-lines` raises a file no
  // longer needs; dead wildcards are reported, since on a restrictive rule a
  // wildcard is a guard armed for the first file of its kind.
  {
    ...driftGate('ESLint Files Liveness'),
    run: () => runEslintFilesLiveness(),
  },
  { ...driftGate('Layout Drift'), run: () => runLayoutDrift() },
  // Adjacent to Layout Drift on purpose, and the only gate here whose output is
  // a NUMBER rather than a verdict. It imports the pure detectors of its two
  // neighbours instead of re-deriving anything, because a scorecard that
  // counted its own way would eventually disagree with the gate it scores —
  // invisibly, since both would be green.
  {
    ...driftGate('Layout Scorecard'),
    run: () => runLayoutScorecard(),
  },
  // The fourth of the family, and the only one whose subject is a DOCUMENT.
  // The other three read the tree and report on it; this one reads the two
  // places that claim to describe the tree and asserts they still do, byte for
  // byte. It is a gate rather than a convention because a stale map is not a
  // type error, not a broken link, and not a lint finding.
  {
    ...driftGate('File Structure Doc Drift'),
    run: () => runFileStructureDocDrift(),
  },
  // ENFORCES. A path backticked in prose is invisible to `Docs Link Drift`,
  // which sees markdown LINKS only, and a document is a map an agent navigates
  // by. Baselined on the `eslint-suppressions.json` precedent: the frozen
  // breakages stand, a new one fails, and a frozen entry that starts RESOLVING
  // fails too — a stale entry is a standing licence for the same path to break
  // again unnoticed.
  {
    ...driftGate('Path Reference Drift'),
    run: () => runPathReferenceDrift({}),
  },
  // A count-per-file RATCHET on the internal references written into `src/`
  // comments — spec and story ids, wave/round/batch labels, dated history
  // notes. A new reader cannot follow any of them. The comment-diet sweep
  // drains them; this keeps a file from gaining one back while it does. A fall
  // is never a failure, so an edit that drops a reference is never punished.
  {
    ...driftGate('Comment Internal-Id Drift'),
    run: () => runCommentInternalIds(),
  },
  // Every temp directory made under the system temp root is named `sovrium-…`,
  // the prefix the CI runners' pre-flight and post-run sweeps collect by. A
  // test killed before its cleanup otherwise leaves a directory no sweep finds.
  {
    ...driftGate('Temp Directory Prefix Drift'),
    run: () => runTmpPrefixDrift(),
  },
  // The release's scope check at merge time, not at the cut: an invented
  // `- **scope**:` fails the merge that brought it.
  {
    ...driftGate('Public Changelog Scope Drift'),
    run: () => runPublicChangelogScopeDrift(),
  },
  // The size ceilings of `.claude/rules/layout.md` rule 12, in PHYSICAL lines,
  // against a per-file baseline that only shrinks: a baselined file may not
  // grow, a new file may not be born over its ceiling, and `--update-baseline`
  // refuses to raise an entry. The standalone run prints the total overage last.
  { ...driftGate('File Size Ceilings'), run: () => runFileSizeCeilings() },
  // The CSS attribution census (`lib/drift/css-checks.ts`), beside the gate holding its input.
  ...CSS_DRIFT_CHECKS,
  {
    ...driftGate('Generated Assets Drift'),
    mutating: true,
    run: () => runGeneratedAssetsDrift(),
  },
]

/** Result of running a single drift check. */
export interface DriftCheckResult {
  readonly name: string
  readonly ok: boolean
  readonly report: string
  readonly durationMs: number
}

export interface DriftRunOptions {
  /** Set of `--skip-*` flags to honor (matched against each check's `skipFlag`). */
  readonly skip: ReadonlySet<string>
  /** When true, skip the entire gate and return no results. */
  readonly skipAll: boolean
  /**
   * Stream each gate's verdict into the journal as it settles. Off by default
   * so the tests that inject fake checks assert on returned VALUES without
   * writing to the runner's terminal.
   */
  readonly journal?: boolean
  /**
   * The load the per-check deadlines stretch by, at start and at expiry. Defaults
   * to live readings; tests pass `loadReading(fixed)` so a deadline assertion does
   * not depend on how busy the machine running it is.
   */
  readonly load?: LoadReading
}

/** One line naming every deadline in force, printed before the run. */
export const deadlineCensus = (
  checks: readonly DriftCheck[] = CHECKS,
  load: MachineLoad = IDLE_LOAD
): string => renderDeadlineCensus(checks, load)

/**
 * Maximum drift checks in flight at once.
 *
 * Was `Promise.all` over all forty-two, i.e. unbounded. Several of these checks
 * spawn a build or parse the whole `src/` tree, so an unbounded fan-out has
 * every heavy one competing for the same cores at the same moment — which is
 * also why the durations measured under it are inflated relative to what each
 * check costs on its own.
 */
const DRIFT_CONCURRENCY = 8

/**
 * Turn one registered check into a {@link Step}.
 *
 * The `Effect.promise` is deliberate and its thunk is TOTAL: the `try/catch`
 * inside converts a thrown check into the same failed `DriftOutcome` the old
 * `runOne` produced, with the same report wording. Keeping the conversion HERE
 * rather than in the failure channel preserves `runAllDrift`'s contract —
 * it never rejects, and a check that throws is a reported finding rather than
 * an orchestrator crash.
 */
const toStep = (check: DriftCheck, load: LoadReading): Step<DriftOutcome, never, never> => ({
  name: check.name,
  skipFlag: check.skipFlag,
  mutating: check.mutating,
  ...deadlineFor(check, load),
  // The thunk catches everything the check can throw and returns a DriftOutcome
  // on every path, so this promise cannot reject.
  // effect-promise: total -- the thunk catches every throw and returns a DriftOutcome
  run: Effect.promise(async () => {
    try {
      return await check.run()
    } catch (error) {
      const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
      return { ok: false, report: `${check.name} threw while running:\n  ${detail}` }
    }
  }),
})

const toResult = (outcome: StepOutcome<DriftOutcome>): DriftCheckResult => {
  const { name, durationMs } = outcome
  if (outcome.value !== undefined) {
    return { name, ok: outcome.value.ok, report: outcome.value.report, durationMs }
  }
  const { failure } = outcome
  if (failure?.kind === 'timeout') {
    return {
      name,
      ok: false,
      durationMs,
      report:
        `${name} did not finish within ${formatDuration(failure.timeoutMs)} and was cut off.\n` +
        '  Nothing was regenerated, and this check reported nothing — it is UNKNOWN, not clean.\n' +
        `  Run it on its own to see where it stalls, then either fix the stall or raise its\n` +
        '  entry in CHECK_TIMEOUT_OVERRIDES (scripts/lib/drift/deadlines.ts) with the measurement.',
    }
  }
  return {
    name,
    ok: false,
    durationMs,
    report: `${name} threw while running:\n  ${failure?.detail ?? 'no detail available'}`,
  }
}

/**
 * Run all (non-skipped) drift checks: pure-read at bounded concurrency, then
 * the single mutating check strictly alone. Returns every result (skipped gate
 * → `[]`).
 *
 * Each check now runs under its OWN deadline, so a stall fails by NAME instead
 * of hanging the gate.
 *
 * `checks` defaults to the real registry; tests inject fakes to exercise the
 * skip routing / concurrency / aggregation logic without running heavy checks.
 */
export const runAllDrift = async (
  options: DriftRunOptions,
  checks: readonly DriftCheck[] = CHECKS
): Promise<readonly DriftCheckResult[]> => {
  if (options.skipAll) return []

  const load = options.load ?? loadReading()
  const steps = checks.map((check) => toStep(check, load))
  const outcomes = await Effect.runPromise(
    runSteps(steps, {
      skip: options.skip,
      // A skipped drift check contributes NOTHING to the report: this gate
      // reports what ran, and a synthetic pass would be a claim it did not earn.
      onSkipped: () => undefined,
      // Streaming each verdict as it SETTLES, rather than from a closing
      // summary, is the whole point of the journal grammar (T39-T42). These
      // gates run concurrently, so a result belongs to the moment it lands: the
      // clock says when, the tag says which, and a forty-gate run stops being a
      // silent three-minute pause followed by a wall.
      //
      // Only the VERDICT streams. A failing gate's full `report` — which
      // carries the remediation command `lib/drift-types.ts` makes mandatory —
      // is still rendered once, at the end, by `printReport`; interleaving
      // forty multi-line reports as they land would be unreadable.
      journal: options.journal === true,
      concurrency: DRIFT_CONCURRENCY,
      onValue: (outcome, durationMs) =>
        outcome.ok
          ? { ok: true, text: `Passed in ${formatDuration(durationMs)}` }
          : { ok: false, text: `Found drift in ${formatDuration(durationMs)}.` },
    })
  )

  return outcomes.map(toResult)
}

// ─── CLI ──────────────────────────────────────────────────────────────────────

/**
 * Every granular skip flag this orchestrator understands, DERIVED from the
 * registry. Each entry's name and flag come from `lib/drift/registry-names.ts`
 * (`driftGate`), which `check-quality.ts` reads instead of this file so that
 * forwarding a flag does not import every drift module; the test holds the two
 * lists equal and every entry bound exactly once ({@link REGISTERED_CHECK_NAMES}).
 */
export const KNOWN_SKIP_FLAGS: readonly string[] = CHECKS.map((c) => c.skipFlag).filter(
  (f): f is string => f !== undefined
)
export const REGISTERED_CHECK_NAMES: readonly string[] = CHECKS.map((c) => c.name)

/**
 * Print the aggregated report. The per-check ✓/✗ summary goes to STDOUT; the
 * full report of each FAILED check goes to STDERR (so `check-quality.ts`, which
 * surfaces a failed gate's stderr, shows the exact remediation commands).
 */
const printReport = (results: readonly DriftCheckResult[]): void => {
  const totalMs = results.reduce((sum, r) => sum + r.durationMs, 0)
  const failed = results.filter((r) => !r.ok)

  // GREEN closes with a banner; RED closes with a statement. T8's glyph set is
  // closed at `✓ ⚠ →` and carries no failure mark — severity is the word
  // `Error:` and the stderr stream (T3) — so a run with failures cannot be
  // rendered as a grouped-`✓` block at all. The per-gate verdicts already went
  // past as stamped journal lines while the run was happening; the close names
  // the shape of the run, not its transcript.
  //
  // `totalMs` is a SUM of concurrent durations, not wall-clock, which is why it
  // is labelled as compute rather than as elapsed time.
  if (failed.length === 0) {
    toolBanner('drift', [
      [
        { glyph: 'ok', text: `No drift across ${results.length} check(s)` },
        { glyph: 'ok', text: `${formatDuration(totalMs)} of check time` },
      ],
    ])
    return
  }

  printFailure({
    headline: `${failed.length} of ${results.length} drift check(s) found drift — nothing was regenerated.`,
    detail: failed.map((r) => `${r.name} (${formatDuration(r.durationMs)})`),
    guidance: 'Each report below names the command that fixes it.',
  })

  // The reports go to stderr as ONE document per failed gate, verbatim, under
  // the gate's name and where its contract is written. They are ours, already
  // composed as blocks with their own indentation — the shape T44 calls
  // "correct where it was designed to be read"; stamped journal entries would
  // strip the structure that makes a forty-gate failure readable.
  for (const r of failed) {
    printStderr(`\n${r.name}\n${gateContractLine(r.name)}\n\n${r.report.trimEnd()}`)
  }
}

if (import.meta.main) {
  const argv = new Set(process.argv.slice(2))
  const skipAll = argv.has('--skip-drift')
  const skip = new Set(KNOWN_SKIP_FLAGS.filter((flag) => argv.has(flag)))

  // Silence the per-gate scope censuses: forty-six of them interleaving with
  // the verdict journal is unreadable, and `check-quality.ts` buffers this
  // child anyway, so on a green run every one would be computed and discarded.
  // A standalone gate still prints its own.
  suppressScopeNotes()

  void (async () => {
    // A gate that can fail on a budget has to say what the budget IS, or the
    // first timeout reads as a mystery rather than as a policy.
    const load = loadReading()
    if (!skipAll) {
      printJournal('drift', deadlineCensus(CHECKS, load.atStart))
    }

    // `journal: true` only here: the CLI shim is the one caller with a terminal
    // to write to. The injected-fake tests call `runAllDrift` directly and stay
    // silent.
    const results = await runAllDrift({ skip, skipAll, journal: true, load })

    if (skipAll) {
      printJournal('drift', 'Global Drift Check skipped — --skip-drift.')
      process.exit(0)
    }

    printReport(results)
    process.exit(results.some((r) => !r.ok) ? 1 : 0)
  })()
}
