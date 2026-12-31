/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { validateEncryptedFields } from './app-encrypted-field-validation'
import { validateFormQuizReleases } from './app-form-quiz-release-validation'
import { validateFormQuizTokens } from './app-form-quiz-token-validation'
import { validateFormResults } from './app-form-results-validation'
import { validateGatedFormPlacements } from './app-gated-form-placement-validation'
import { validateOrganizationAutomations } from './app-organization-automation-validation'
import { validateOrganizationBlocks } from './app-organization-block-validation'
import { validateOrganizationCode } from './app-organization-code-validation'
import { validateOrganizationLanding } from './app-organization-landing-validation'
import { validateOrganizationReferences } from './app-organization-reference-validation'
import { validateOrganizationTables } from './app-organization-table-validation'
import { validateReadModelBindings } from './app-read-model-binding-validation'
import { validateReadModels } from './app-read-model-validation'
import { validateAssetReferences } from './asset-reference-validation'
import { collectDefaultRoleRefusals } from './auth/default-role-validation'
import { validateApprovalRecordLocks } from './automations/actions/approval/approval-record-lock-validation'
import { validateApprovalTimeouts } from './automations/actions/approval/approval-timeout-validation'
import { validateComputerNotifySteps } from './automations/actions/computer/computer-notify-validation'
import { validateComputerPlaceTemplates } from './automations/actions/computer/computer-trigger-path-validation'
import { validateDelayLimits } from './automations/actions/delay/delay-limits-validation'
import { validateRecordAggregates } from './automations/actions/record/aggregate-validation'
import { validateSshCommandSteps } from './automations/actions/ssh/ssh-command-validation'
import { validateTransferSteps } from './automations/actions/transfer/transfer-trigger-path-validation'
import { validateStepPrograms } from './automations/program-props-validation'
import { validateRecordEventLoops } from './automations/record-loop-validation'
import { collectTemplateCycleRefusals } from './automations/template-cycle-validation'
import { entriesOfType } from './automations/trigger-entries-service'
import { collectUndeclaredDesignColorRefusals } from './design/design-color-reference-validation'
import { validatePreviewOptionPaths } from './design/preview-option-validation'
import { validateDocumentOutputBuckets } from './document-output-validation'
import { validateFormAccessGates } from './forms/form-access-gate-validation'
import { validateFormQuizzes } from './forms/form-quiz-validation'
import { validateGrantActions } from './grant-action-validation'
import { collectRenamedEngineKeyRefusals } from './languages/engine-key-prefix-validation'
import { validateFormMessageOverrides } from './languages/form-message-override-validation'
import { collectLinkDestinationOriginRefusals } from './links/link-destination-origin-validation'
import { validateComponentFieldReferences } from './pages/components/component-field-references'
import { validateComponentSemantics } from './pages/components/component-types/component-semantic-validation'
import { validateComponentXorRules } from './pages/components/component-types/component-xor-rules'
import { validateCalendarAllDayFields } from './pages/components/component-types/data/calendar/calendar-all-day-field-validation'
import { validateCalendarColorFields } from './pages/components/component-types/data/calendar/calendar-color-field-validation'
import { validateCardSlotComponents } from './pages/components/component-types/data/card-slot-validation'
import { validateAggregateSeries } from './pages/components/component-types/data/chart/aggregate-series-validation'
import { validateListBodyFields } from './pages/components/component-types/data/list/list-body-validation'
import { validateSpreadsheetBindings } from './pages/components/component-types/data/spreadsheet/spreadsheet-binding-validation'
import { collectEmptyBulkConfirmRefusals } from './pages/components/component-types/data/table/bulk-confirm-validation'
import {
  validateDataTableFieldReferences,
  validateRowColorFields,
} from './pages/components/component-types/data/table/schema'
import { validateDrawerRelatedReferences } from './pages/components/component-types/overlays/drawer-related-validation'
import { validateRelativeDateFilters } from './pages/components/relative-date-filter'
import { validateDataSourcePollIntervals } from './pages/data-source-refresh-validation'
import { validateDataSourceViewReferences } from './pages/data-source-view-validation'
import { validateGraphTablesSources } from './pages/graph-tables-source-validation'
import { collectMarkupPlacementRefusals } from './pages/markup-placement-validation'
import { validatePageAiActions } from './pages/page-ai-action-validation'
import { validatePageCalendarFeeds } from './pages/page-calendar-feed-validation'
import { validatePageEmailExports } from './pages/page-email-export-validation'
import { validatePagePrints } from './pages/page-print-validation'
import { sharedComponentPrintViolations } from './pages/read-state-gate-validation'
import { validateRecordSearchBoxes } from './pages/search-records-validation'
import { validateTableNameReferences } from './pages/table-name-references'
import { validateDataVisibilityGates } from './pages/visibility-data-validation'
import { collectWriteOnlyControlRefusals } from './pages/write-only-control-condition-validation'
import { validateComputedFieldForeignKeys } from './tables/computed-field-foreign-key-validation'
import { collectEngineDateWriterRefusals } from './tables/engine-date-name-validation'
import { collectEngineNameRefusals } from './tables/engine-relation-name-validation'
import { validateOutsideTableRoads } from './tables/source-road-validation'
import { validateOutsideTableSources } from './tables/source-validation'
import { collectUniqueIndexNameRefusals } from './tables/unique-index-name-validation'
import { collectViewRelativeDateRefusals } from './tables/views/view-relative-date-validation'
import type { App } from './app'

/**
 * THE registry of the cross-field rules the per-property decode cannot express,
 * run once by the config-decode pipeline after `AppSchema` accepts a config.
 *
 * ONE HOME. These rules were a hand-written spread inside the decode pipeline,
 * beside two other homes (the `Schema.check` filters on `AppSchema`, and the
 * CLI's own post-decode sweeps). A rule here is data: an id, and a function of
 * the decoded config and the config as written. Order is the array's order and
 * is part of the contract — the first message a refused config prints, and the
 * `sovrium validate` specs that assert it, depend on it.
 *
 * WHAT IS NOT HERE, AND WHY.
 *  - The `AppSchema` filters: they run INSIDE the decode, so a config they
 *    refuse never reaches this list. Their bodies are named siblings of
 *    `app.ts` (`app-*-validation.ts`).
 *  - The CLI's post-decode sweeps (`runPostDecodeChecks` in `validate-post-decode-checks.ts`): they
 *    read the filesystem and run the TypeScript checker, so they are not pure
 *    and cannot be domain rules. Each also documents why boot does not run it.
 *
 * DECODED OR AS WRITTEN. Each entry reads one or the other, never both:
 *  - `decoded` where the rule needs the config's TYPED shape and nothing the
 *    decode may have filled in changes its verdict: computed-field foreign
 *    keys, document output buckets, grant actions.
 *  - `raw` everywhere else. The page and component rules walk the page tree
 *    STRUCTURALLY (`kernel/config-parsing/config-node-walk.ts`), which a typed
 *    walk over the ninety-branch component union cannot do without failing
 *    open on a branch nobody listed, and they name paths in the document as the
 *    author wrote it. The automation and asset rules are written schema-import-
 *    free on purpose (each says so at its head), so they read the document too.
 *
 * Pure: every rule returns its messages, empty when the config is clean.
 */

/** One cross-field rule: its stable id, and the messages it refuses a config with. */
export interface AppSemanticCheck {
  readonly id: string
  readonly run: (decoded: App, raw: unknown) => readonly string[]
}

/** Every cross-field rule, in the order its messages are reported. */
export const APP_SEMANTIC_CHECKS: readonly AppSemanticCheck[] = [
  {
    id: 'computedFieldForeignKeys',
    run: (decoded) => validateComputedFieldForeignKeys(decoded),
  },
  { id: 'dataTableFieldReferences', run: (_, raw) => validateDataTableFieldReferences(raw) },
  // The table NAME, wherever it is bound. Ordered before the field sweep
  // because it is the verdict that sweep DEFERS to: a component whose table
  // does not resolve is skipped there. See `table-name-references.ts`.
  { id: 'tableNameReferences', run: (_, raw) => validateTableNameReferences(raw) },
  // `dataSource.view` and a system read's `pollIntervalMs` where they cannot apply; graph/matrix table sources.
  { id: 'dataSourceViewReferences', run: (_, raw) => validateDataSourceViewReferences(raw) },
  { id: 'dataSourcePollIntervals', run: (_, raw) => validateDataSourcePollIntervals(raw) },
  { id: 'graphTablesSources', run: (_, raw) => validateGraphTablesSources(raw) },
  // A records search box names the tables it searches, each declared and indexed.
  { id: 'recordSearchBoxes', run: (_, raw) => validateRecordSearchBoxes(raw) },
  { id: 'componentFieldReferences', run: (_, raw) => validateComponentFieldReferences(raw) },
  // A `visibility.data` gate's table and filter fields (`visibility-data-validation.ts`).
  { id: 'dataVisibilityGates', run: (_, raw) => validateDataVisibilityGates(raw) },
  // A page's AI buttons: their agent, its tools, sign-in, the view and fields (`page-ai-action-validation.ts`).
  { id: 'pageAiActions', run: (_, raw) => validatePageAiActions(raw) },
  // A page's email export button never names a view written as a query.
  { id: 'pageEmailExports', run: (_, raw) => validatePageEmailExports(raw) },
  // A page's print button never names a view written as a query either.
  { id: 'pagePrints', run: (_, raw) => validatePagePrints(raw) },
  // A shared component's print row nothing would draw (`read-state-gate-validation.ts`).
  { id: 'componentPrintRows', run: (_, raw) => sharedComponentPrintViolations(raw) },
  // A subscribe button names a table with a feed, and only a button runs one.
  { id: 'pageCalendarFeeds', run: (_, raw) => validatePageCalendarFeeds(raw) },
  { id: 'rowColorFields', run: (_, raw) => validateRowColorFields(raw) },
  // A list's body names a field its table declares (`list-body-validation.ts`).
  { id: 'listBodyFields', run: (_, raw) => validateListBodyFields(raw) },
  // A spreadsheet names a sheet field of a declared table (`spreadsheet-binding-validation.ts`).
  { id: 'spreadsheetBindings', run: (_, raw) => validateSpreadsheetBindings(raw) },
  // A calendar's colour names one option, never a multi-select (its module).
  { id: 'calendarColorFields', run: (_, raw) => validateCalendarColorFields(raw) },
  // A calendar's all-day flag is a checkbox (its module).
  { id: 'calendarAllDayFields', run: (_, raw) => validateCalendarAllDayFields(raw) },
  // A drawer's `related` sections need `tables[]`, which no drawer schema node sees.
  { id: 'drawerRelatedReferences', run: (_, raw) => validateDrawerRelatedReferences(raw) },
  // Card slots hold record components; the other component-type rules gathered.
  { id: 'cardSlotComponents', run: (_, raw) => validateCardSlotComponents(raw) },
  { id: 'componentSemantics', run: (_, raw) => validateComponentSemantics(raw) },
  // One `series` styles an aggregated chart.
  { id: 'aggregateSeries', run: (_, raw) => validateAggregateSeries(raw) },
  // A relative-date value is a grammar token.
  { id: 'relativeDateFilters', run: (_, raw) => validateRelativeDateFilters(raw) },
  // A record automation re-firing its own trigger.
  { id: 'recordEventLoops', run: (_, raw) => validateRecordEventLoops(raw) },
  // An approval `timeout` must decide its outcome.
  { id: 'approvalTimeouts', run: (_, raw) => validateApprovalTimeouts(raw) },
  // A locking request's table and record (`approval-record-lock-validation.ts`).
  { id: 'approvalRecordLocks', run: (_, raw) => validateApprovalRecordLocks(raw) },
  // A transfer step's connection, and its paths under a public trigger (`transfer-trigger-path-validation.ts`).
  { id: 'transferSteps', run: (_, raw) => validateTransferSteps(raw) },
  // An ssh step's connection, and the secrets and public data it may not pass (`ssh-command-validation.ts`).
  { id: 'sshCommandSteps', run: (_, raw) => validateSshCommandSteps(raw) },
  // A value of the run in a nested code source, or in an ssh command (`program-props-validation.ts`).
  { id: 'stepPrograms', run: (_, raw) => validateStepPrograms(raw) },
  // A notification title written longer than it may be shown (`computer-notify-validation.ts`).
  { id: 'computerNotifySteps', run: (_, raw) => validateComputerNotifySteps(raw) },
  // A computer step's places under a public trigger (`computer-trigger-path-validation.ts`).
  { id: 'computerPlaceTemplates', run: (_, raw) => validateComputerPlaceTemplates(raw) },
  // Over-long delays (`delay-limits-validation.ts`).
  { id: 'delayLimits', run: (_, raw) => validateDelayLimits(raw) },
  // A figure over a missing or non-number field.
  { id: 'recordAggregates', run: (_, raw) => validateRecordAggregates(raw) },
  // `{ asset }` paths; `attachTo` into its field's bucket.
  { id: 'assetReferences', run: (_, raw) => validateAssetReferences(raw) },
  { id: 'documentOutputBuckets', run: (decoded) => validateDocumentOutputBuckets(decoded) },
  // A literal grant table or role the app does not declare.
  { id: 'grantActions', run: (decoded) => validateGrantActions(decoded) },
  // Mutually-exclusive component keys. Here rather than in the schema because
  // `buildComponentUnion` has no per-branch refinement hook, so a rule relating
  // an INJECTED key (`children`) to a declared one cannot be written there.
  { id: 'componentXorRules', run: (_, raw) => validateComponentXorRules(raw) },
  // A preview's option PATH, against the options its subject type publishes.
  // Here rather than inside `AppSchema` because the option universe comes from a
  // domain service that introspects the component schemas, and a schema module
  // may not import machinery built over it. See `preview-option-validation.ts`.
  { id: 'previewOptionPaths', run: (_, raw) => validatePreviewOptionPaths(raw) },
  // `encrypted` on a write-only field (ADR-060): what would compare its
  // ciphertext, and the ids its envelope is bound to, which only `raw` shows.
  { id: 'encryptedFields', run: (decoded, raw) => validateEncryptedFields(decoded, raw) },
  // A `sovrium.form.` override naming no engine message, or a placeholder its message does not take.
  // A form's country gate and role expiry (`access.countries`, `access.expires`).
  { id: 'formAccessGates', run: (decoded) => validateFormAccessGates(decoded) },
  // A form with a country rule placed in a page, which is cached for everyone.
  { id: 'gatedFormPlacements', run: (decoded) => validateGatedFormPlacements(decoded) },
  // What a form's `results` summary may publish.
  { id: 'formResults', run: (decoded) => validateFormResults(decoded) },
  // A quiz's answer key, columns, release, practice and locked mode.
  { id: 'formQuizzes', run: (decoded) => validateFormQuizzes(decoded) },
  // A quiz token printed or tested before the review, or printed by a translation on a form without a quiz.
  { id: 'formQuizTokens', run: (decoded) => validateFormQuizTokens(decoded) },
  // A released quiz's result page shows only columns everyone the form admits may read.
  { id: 'formQuizReleases', run: (decoded) => validateFormQuizReleases(decoded) },
  { id: 'formMessageOverrides', run: (decoded) => validateFormMessageOverrides(decoded.languages) },
  // A table whose rows live in an outside database: its connection, field types, links and grants.
  {
    id: 'outsideTableSources',
    run: (decoded) =>
      validateOutsideTableSources(decoded, [
        ...entriesOfType(decoded.automations ?? [], 'record').map(({ automation, trigger }) => ({
          automation,
          table: trigger.table,
        })),
        ...entriesOfType(decoded.automations ?? [], 'comment').map(({ automation, trigger }) => ({
          automation,
          table: trigger.table,
          on: 'comments' as const,
        })),
      ]),
  },
  // A road to an outside table this version does not serve: a step, a form, AI tools, a page component.
  { id: 'outsideTableRoads', run: (decoded) => validateOutsideTableRoads(decoded) },
  // A read model's tables, fields, links, params, figures and columns (`app-read-model-validation.ts`).
  { id: 'readModels', run: (decoded) => validateReadModels(decoded) },
  // A component bound to a read model: its name, params, columns, and nothing that writes.
  { id: 'readModelBindings', run: (decoded) => validateReadModelBindings(decoded) },
  // A unique rule's index name another rule or one of the engine's own indexes holds.
  { id: 'uniqueIndexNames', run: (_, raw) => collectUniqueIndexNameRefusals(raw) },
  // A table, link table or view stored under a name the engine keeps, on every engine.
  { id: 'engineRelationNames', run: (_, raw) => collectEngineNameRefusals(raw) },
  // A control's `visibleWhen` / `disabledWhen` on a write-only field's own value.
  { id: 'writeOnlyControlConditions', run: (_, raw) => collectWriteOnlyControlRefusals(raw) },
  // Action templates reaching each other through `$ref`.
  { id: 'templateCycles', run: (_, raw) => collectTemplateCycleRefusals(raw) },
  // A filled value placed in author HTML where it is read as code or a name.
  { id: 'markupPlacements', run: (_, raw) => collectMarkupPlacementRefusals(raw) },
  // A short-link destination written as a path that a browser sends to another site.
  { id: 'linkDestinationOrigins', run: (_, raw) => collectLinkDestinationOriginRefusals(raw) },
  // A view, count, rollup or lookup filter value that looks like a relative date and is not one.
  { id: 'viewRelativeDates', run: (_, raw) => collectViewRelativeDateRefusals(raw) },
  // An engine interface text override under a key's former name, which is no longer read.
  { id: 'renamedEngineKeys', run: (_, raw) => collectRenamedEngineKeyRefusals(raw) },
  // A default role that administers the app: every new account would administer it.
  { id: 'administeringDefaultRole', run: (_, raw) => collectDefaultRoleRefusals(raw) },
  // A `$design.colors.<name>` a page or a template reads and the design does not declare.
  { id: 'designColorReferences', run: (_, raw) => collectUndeclaredDesignColorRefusals(raw) },
  // A bulk action whose `confirm` holds no question.
  { id: 'emptyBulkConfirms', run: (_, raw) => collectEmptyBulkConfirmRefusals(raw) },
  // A form question, an appointment or date dependencies writing a record's own dates.
  { id: 'engineDateWriters', run: (_, raw) => collectEngineDateWriterRefusals(raw) },
  // An app serving organisations: its role lists, its tables, its automations, its author code,
  // the blocks its pages place, and where a sign-in lands.
  { id: 'organizationReferences', run: (decoded) => validateOrganizationReferences(decoded) },
  { id: 'organizationTables', run: (decoded) => validateOrganizationTables(decoded) },
  { id: 'organizationAutomations', run: (decoded) => validateOrganizationAutomations(decoded) },
  { id: 'organizationCode', run: (decoded) => validateOrganizationCode(decoded) },
  { id: 'organizationBlocks', run: (decoded) => validateOrganizationBlocks(decoded) },
  { id: 'organizationLanding', run: (decoded) => validateOrganizationLanding(decoded) },
]

/** Every message the registry refuses a config with, in registry order. Pure. */
export const runAppSemanticChecks = (decoded: App, raw: unknown): readonly string[] =>
  APP_SEMANTIC_CHECKS.flatMap((check) => check.run(decoded, raw))
