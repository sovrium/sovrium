/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single definition of the `sovrium` ESLint plugin.
 *
 * WHY THIS FILE EXISTS — flat config forbids redefining a plugin
 * -------------------------------------------------------------
 * A flat-config object may declare `plugins: { sovrium: … }`, but if TWO
 * applicable config objects both declare the same plugin NAME, ESLint aborts
 * the entire run:
 *
 *     ConfigError: Config (unnamed): Key "plugins": Cannot redefine plugin "sovrium".
 *
 * Note the failure mode: not "the second one wins", not a warning — a hard
 * error that lints ZERO files. So it cannot be discovered by a rule quietly not
 * firing; it takes the whole command down. But it only triggers once the two
 * configs' `files` globs OVERLAP on some linted path, so
 * two configs can each register the plugin for as long as they lint different
 * files, and break the day a third rule covers both.
 *
 * The answer is structural rather than a matter of care: every custom rule is
 * registered HERE, the plugin is attached to the config array exactly once (see
 * `eslint/sovrium-plugin.config.ts`), and per-scope configs carry only `rules`.
 * Adding a rule then cannot introduce the collision.
 *
 * TO ADD A RULE: implement it in `eslint/rules/<name>.ts`, add one line to the
 * map below, and enable it from whichever scoped config owns its `files` glob.
 * Do NOT add a `plugins` key to that config.
 *
 * A rule registered here but enabled by NO config is a PROPOSAL: it runs only
 * in the `bun run lint:proposals` census, whose rows
 * (`eslint/rule-proposals.ts`) name what enables it.
 */

import buttonRecipeAnatomy from './button-recipe-anatomy'
import islandReadForwardsSignal from './island-read-forwards-signal'
import islandWriteThroughRuntime from './island-write-through-runtime'
import egressThroughGuardedFetch from './egress-through-guarded-fetch'
import jsxKeyBeforeSpread from './jsx-key-before-spread'
import noColouredStderrSink from './no-coloured-stderr-sink'
import noAmbientEnv from './no-ambient-env'
import noAuthorisedQueryAssertion from './no-authorised-query-assertion'
import noBareErrorEnvelope from './no-bare-error-envelope'
import noBareUriDecode from './no-bare-uri-decode'
import noDeclarationsInBarrel from './no-declarations-in-barrel'
import noDesktopImport from './no-desktop-import'
import noDialectSpecificSql from './no-dialect-specific-sql'
import noDomainClock from './no-domain-clock'
import noDirectRecordRepositoryWrite from './no-direct-record-repository-write'
import noDocumentReload from './no-document-reload'
import noDoubleAssertion from './no-double-assertion'
import noDynamicRegexp from './no-dynamic-regexp'
import noEffectPromiseOverRejectable from './no-effect-promise-over-rejectable'
import noEffectRunInApplication from './no-effect-run-in-application'
import noEffectSwallowWithoutLog from './no-effect-swallow-without-log'
import noEmailRegex from './no-email-regex'
import noErrorClassificationByProse from './no-error-classification-by-prose'
import noHandCacheWrite from './no-hand-cache-write'
import noHandRolledDriverClassification from './no-hand-rolled-driver-classification'
import noInlineDialectBranch from './no-inline-dialect-branch'
import noInlinePermissionLadder from './no-inline-permission-ladder'
import noIslandIconSetImport from './no-island-icon-set-import'
import noIslandNamedGlobalRead from './no-island-named-global-read'
import noIslandProcessEnv from './no-island-process-env'
import noIslandReadFetch from './no-island-read-fetch'
import noLocalHtmlEscaper from './no-local-html-escaper'
import noLoopbackReadInRender from './no-loopback-read-in-render'
import noMockModuleForAppModules from './no-mock-module-for-app-modules'
import noPartialEscape from './no-partial-escape'
import noRawArgvRead from './no-raw-argv-read'
import noRawDbTransaction from './no-raw-db-transaction'
import noTransactionOnReadPath from './no-transaction-on-read-path'
import noRawRecordWriteImport from './no-raw-record-write-import'
import noRawRequestBody from './no-raw-request-body'
import noRecordCastInRender from './no-record-cast-in-render'
import noRepositoryInRoute from './no-repository-in-route'
import noRawNulByte from './no-raw-nul-byte'
import noResponseBodyInListener from './no-response-body-in-listener'
import noSharedDbInTransaction from './no-shared-db-in-transaction'
import noTryFinallyAcrossYield from './no-try-finally-across-yield'
import noUnboundedHttpClient from './no-unbounded-http-client'
import noUnboundedPromiseFanout from './no-unbounded-promise-fanout'
import noUnguardedNavigation from './no-unguarded-navigation'
import noUnguardedUrlAttribute from './no-unguarded-url-attribute'
import noUnsanctionedSocketClient from './no-unsanctioned-socket-client'
import noUnshapedJsonResponse from './no-unshaped-json-response'
import noVacuousAssertion from './no-vacuous-assertion'
import noVendorImport from './no-vendor-import'
import noWildcardTestListener from './no-wildcard-test-listener'
import plannedQueryOnly from './planned-query-only'
import preferKernelParse from './prefer-kernel-parse'
import requireEgressTimeout from './require-egress-timeout'
import requireSanitizedHtml from './require-sanitized-html'
import useCaseExportNaming from './use-case-export-naming'
import type { ESLint } from 'eslint'

export const sovriumPlugin: ESLint.Plugin = {
  rules: {
    'button-recipe-anatomy': buttonRecipeAnatomy,
    'egress-through-guarded-fetch': egressThroughGuardedFetch,
    'island-read-forwards-signal': islandReadForwardsSignal,
    'island-write-through-runtime': islandWriteThroughRuntime,
    'jsx-key-before-spread': jsxKeyBeforeSpread,
    'no-ambient-env': noAmbientEnv,
    'no-authorised-query-assertion': noAuthorisedQueryAssertion,
    'no-bare-error-envelope': noBareErrorEnvelope,
    'no-bare-uri-decode': noBareUriDecode,
    'no-coloured-stderr-sink': noColouredStderrSink,
    'no-declarations-in-barrel': noDeclarationsInBarrel,
    'no-desktop-import': noDesktopImport,
    'no-dialect-specific-sql': noDialectSpecificSql,
    'no-direct-record-repository-write': noDirectRecordRepositoryWrite,
    'no-document-reload': noDocumentReload,
    'no-domain-clock': noDomainClock,
    'no-double-assertion': noDoubleAssertion,
    'no-dynamic-regexp': noDynamicRegexp,
    'no-effect-promise-over-rejectable': noEffectPromiseOverRejectable,
    'no-effect-run-in-application': noEffectRunInApplication,
    'no-effect-swallow-without-log': noEffectSwallowWithoutLog,
    'no-email-regex': noEmailRegex,
    'no-error-classification-by-prose': noErrorClassificationByProse,
    'no-hand-cache-write': noHandCacheWrite,
    'no-hand-rolled-driver-classification': noHandRolledDriverClassification,
    'no-inline-dialect-branch': noInlineDialectBranch,
    'no-inline-permission-ladder': noInlinePermissionLadder,
    'no-island-icon-set-import': noIslandIconSetImport,
    'no-island-named-global-read': noIslandNamedGlobalRead,
    'no-island-process-env': noIslandProcessEnv,
    'no-island-read-fetch': noIslandReadFetch,
    'no-local-html-escaper': noLocalHtmlEscaper,
    'no-loopback-read-in-render': noLoopbackReadInRender,
    'no-mock-module-for-app-modules': noMockModuleForAppModules,
    'no-partial-escape': noPartialEscape,
    'no-raw-argv-read': noRawArgvRead,
    'no-raw-db-transaction': noRawDbTransaction,
    'no-transaction-on-read-path': noTransactionOnReadPath,
    'no-raw-nul-byte': noRawNulByte,
    'no-raw-record-write-import': noRawRecordWriteImport,
    'no-raw-request-body': noRawRequestBody,
    'no-record-cast-in-render': noRecordCastInRender,
    'no-repository-in-route': noRepositoryInRoute,
    'no-response-body-in-listener': noResponseBodyInListener,
    'no-shared-db-in-transaction': noSharedDbInTransaction,
    'no-try-finally-across-yield': noTryFinallyAcrossYield,
    'no-unbounded-http-client': noUnboundedHttpClient,
    'no-unbounded-promise-fanout': noUnboundedPromiseFanout,
    'no-unguarded-navigation': noUnguardedNavigation,
    'no-unguarded-url-attribute': noUnguardedUrlAttribute,
    'no-unsanctioned-socket-client': noUnsanctionedSocketClient,
    'no-unshaped-json-response': noUnshapedJsonResponse,
    'no-vacuous-assertion': noVacuousAssertion,
    'no-vendor-import': noVendorImport,
    'no-wildcard-test-listener': noWildcardTestListener,
    'planned-query-only': plannedQueryOnly,
    'prefer-kernel-parse': preferKernelParse,
    'require-egress-timeout': requireEgressTimeout,
    'require-sanitized-html': requireSanitizedHtml,
    'use-case-export-naming': useCaseExportNaming,
  },
}
