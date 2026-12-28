/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { handleAiClassify, handleAiExtract, handleAiGenerate } from './ai'
import { handleAiAgent } from './ai-agent'
import { handleAiTranscribe } from './ai-transcribe'
import { handleAiTranslate } from './ai-translate'
import { handleAnalyticsTrack } from './analytics'
import { handleAppSeed } from './app-seed'
import { handleApprovalRequest } from './approval'
import {
  handleAuthAssignRole,
  handleAuthBanUser,
  handleAuthCreateUser,
  handleAuthUnbanUser,
} from './auth'
import {
  handleAuthGrantAccess,
  handleAuthListGrantees,
  handleAuthRevokeAccess,
} from './auth-grants'
import { handleAuthAddToGroup, handleAuthRemoveFromGroup } from './auth-groups'
import { handleAuthInviteUser } from './auth-invite-user'
import {
  handleAuthDeleteOAuthClient,
  handleAuthRegisterOAuthClient,
  handleAuthRotateOAuthClientSecret,
} from './auth-oauth-client'
import { ORGANIZATION_HANDLERS } from './auth-organizations'
import { handleAutomationCall, handleAutomationReturn } from './automation'
import { handleBrowserAgent } from './browser/agent'
import { handleBrowserRun } from './browser/browser'
import { handleCalendarExportIcs } from './calendar-export-ics'
import { handleCalendarImportIcs } from './calendar-import-ics'
import { handleCodeRun } from './code'
import { handleCommentCreate } from './comment'
import {
  handleCommentDelete,
  handleCommentList,
  handleCommentModerate,
  handleCommentUpdate,
} from './comment-thread'
import { COMPUTER_HANDLERS } from './computer/computer-handlers'
import { handleConnectionCall } from './connection/connection'
import { handleCryptoHash, handleCryptoHmac, handleCryptoSign, handleCryptoVerify } from './crypto'
import {
  handleDataAggregate,
  handleDataCompare,
  handleDataDeduplicate,
  handleDataLimit,
  handleDataLookup,
  handleDataMerge,
  handleDataSet,
  handleDataSort,
  handleDataSplit,
} from './data'
import { handleDataLineItems, handleDataParseCsv, handleDataSplitOut } from './data-lists'
import { handleDataBuildXml, handleDataParseXml } from './data-xml'
import {
  handleDateAdd,
  handleDateDiff,
  handleDateEndOf,
  handleDateFormat,
  handleDateNow,
  handleDateParse,
  handleDateStartOf,
  handleDateSubtract,
} from './date'
import { handleDelayQueue, handleDelayWait, handleDelayWebhook } from './delay'
import { handleDigestCollect, handleDigestRelease } from './digest'
import { handleDocumentConvert } from './document/convert'
import { handleDocumentGenerateDocx } from './document/docx'
import { handleDocumentGenerateImage } from './document/image'
import { handleDocumentGeneratePdf } from './document/pdf'
import { handleEmailSend } from './email'
import { EMAIL_LIST_HANDLERS } from './email-deliverability'
import {
  handleFileCompress,
  handleFileExtractText,
  handleFileTransformImage,
} from './file/advanced'
import { handleFileExtractAudio } from './file/extract-audio'
import {
  handleFileDownload,
  handleFileGenerateCsv,
  handleFileParseCsv,
  handleFileUpload,
} from './file/file'
import {
  handleFileCopy,
  handleFileDelete,
  handleFileGetMetadata,
  handleFileMove,
  handleFileSignUrl,
} from './file/ops'
import { handleDocumentGenerateXlsx, handleFileParseXlsx } from './file/xlsx'
import { handleFilterContinue } from './filter'
import { handleFlowCommit, handleFlowGoto, handleFlowStop } from './flow'
import { gatedFileOperator } from './gated-file-operator'
import {
  handleHttpDelete,
  handleHttpGet,
  handleHttpPatch,
  handleHttpPost,
  handleHttpPut,
  handleHttpRequest,
} from './http'
import { handleHttpReadFeed } from './http-read-feed'
import { handleHttpReadPage } from './http-read-page'
import { handleHttpSearch } from './http-search'
import {
  handleInstanceBackup,
  handleInstanceHealth,
  handleInstanceLogs,
  handleInstanceRemove,
  handleInstanceRestart,
  handleInstanceRestore,
  handleInstanceRollback,
  handleInstanceStart,
  handleInstanceStatus,
  handleInstanceStop,
} from './instance'
import { handleInstanceApply } from './instance-apply'
import { handleInstanceEngineInstall, handleInstanceEnginePrune } from './instance-engine'
import { handleInstanceHostResources } from './instance-host-resources'
import { handleInstanceSeed } from './instance-seed'
import { handleInstanceUsage } from './instance-usage'
import { handleLinkCreate, handleLinkDelete, handleLinkUpdate } from './link'
import { handleLoopEach } from './loop'
import { handleLoopRepeat } from './loop-repeat'
import { handleNotificationCreate } from './notification'
import { handleNotificationSms } from './notification-sms'
import { handlePathBranch } from './path'
import { handlePdfFillForm } from './pdf/fill-form'
import { handlePdfFromImages } from './pdf/from-images'
import { handlePdfInspect } from './pdf/inspect'
import { handlePdfStamp, handlePdfWatermark } from './pdf/marks'
import { handlePdfMerge } from './pdf/merge'
import { handlePdfPages } from './pdf/pages'
import { handlePdfSplit } from './pdf/split'
import { handleRecordAggregate } from './record/aggregate'
import {
  handleRecordBatchCreate,
  handleRecordBatchUpdate,
  handleRecordBatchUpsert,
} from './record/batch'
import { handleRecordBatchDelete } from './record/batch-delete'
import { refusingOutsideTables, servingOwnTablesOnly } from './record/outside-table-refusal'
import { handleRecordList, handleRecordRead } from './record/read'
import { handleRecordCreate, handleRecordDelete, handleRecordUpdate } from './record/record'
import { readingRecords, writingFoundRecords, writingRecords } from './record/record-operator'
import { handleRecordUpsert } from './record/upsert'
import { actionKey } from './shared'
import { handleSignatureCancel, handleSignatureSend } from './signature'
import { handleSovriumValidateBundle, handleSovriumValidateConfig } from './sovrium'
import { handleSshCommand } from './ssh/ssh-command'
import { gatedFileList } from './starter-file-list'
import {
  handleStateDelete,
  handleStateGet,
  handleStateIncrement,
  handleStateList,
  handleStateSet,
} from './state'
import { handleStateFilterNew } from './state-filter-new'
import {
  handleTransferDelete,
  handleTransferDownload,
  handleTransferList,
  handleTransferRename,
  handleTransferUpload,
} from './transfer/transfer'
import { notingUnplacedReads } from './unplaced-reads'
import { handleWebhookResponse, handleWebhookSend } from './webhook'
import type { ActionHandler, ActionKey } from './shared'

/**
 * Default registry of action handlers. Adding a new action type means
 * registering its handler here, NOT branching on `type/operator` inside the run loop. Each module owns
 * the operators within its concern; the registry dispatches by key, never by action semantics.
 */
const handlersByKey: ReadonlyMap<ActionKey, ActionHandler> = new Map<ActionKey, ActionHandler>([
  ['browser/run', handleBrowserRun],
  ['browser/agent', handleBrowserAgent],
  ...COMPUTER_HANDLERS, // computer/notify, computer/keepAwake: the machine the engine runs on
  ['calendar/importIcs', refusingOutsideTables(handleCalendarImportIcs)],
  ['calendar/exportIcs', handleCalendarExportIcs],
  ['code/runTypescript', handleCodeRun],
  ['connection/call', handleConnectionCall],
  ['crypto/hash', handleCryptoHash],
  ['crypto/hmac', handleCryptoHmac],
  ['crypto/sign', handleCryptoSign],
  ['crypto/verify', handleCryptoVerify],
  ['data/set', handleDataSet],
  ['data/aggregate', handleDataAggregate],
  ['data/sort', handleDataSort],
  ['data/limit', handleDataLimit],
  ['data/deduplicate', handleDataDeduplicate],
  ['data/merge', handleDataMerge],
  ['data/split', handleDataSplit],
  ['data/compare', handleDataCompare],
  ['data/lookup', handleDataLookup],
  ['data/parseXml', handleDataParseXml],
  ['data/buildXml', handleDataBuildXml],
  ['data/parseCsv', handleDataParseCsv],
  ['data/splitOut', handleDataSplitOut],
  ['data/lineItems', handleDataLineItems],
  ['date/format', handleDateFormat],
  ['date/parse', handleDateParse],
  ['date/add', handleDateAdd],
  ['date/subtract', handleDateSubtract],
  ['date/diff', handleDateDiff],
  ['date/startOf', handleDateStartOf],
  ['date/endOf', handleDateEndOf],
  ['date/now', handleDateNow],
  ['ai/generate', handleAiGenerate],
  ['ai/classify', handleAiClassify],
  ['ai/extract', handleAiExtract],
  ['ai/agent', handleAiAgent],
  ['ai/transcribe', handleAiTranscribe],
  ['ai/translate', refusingOutsideTables(handleAiTranslate)],
  ['analytics/track', handleAnalyticsTrack],
  ['approval/request', refusingOutsideTables(handleApprovalRequest)],
  ['link/create', servingOwnTablesOnly(handleLinkCreate)],
  ['link/update', servingOwnTablesOnly(handleLinkUpdate)],
  ['link/delete', servingOwnTablesOnly(handleLinkDelete)],
  ['auth/assignRole', handleAuthAssignRole],
  ['auth/banUser', handleAuthBanUser],
  ['auth/createUser', handleAuthCreateUser],
  ['auth/inviteUser', handleAuthInviteUser],
  ['auth/unbanUser', handleAuthUnbanUser],
  ['auth/addToGroup', handleAuthAddToGroup],
  ['auth/removeFromGroup', handleAuthRemoveFromGroup],
  ['auth/registerOAuthClient', handleAuthRegisterOAuthClient],
  ['auth/rotateOAuthClientSecret', handleAuthRotateOAuthClientSecret],
  ['auth/deleteOAuthClient', handleAuthDeleteOAuthClient],
  ['auth/grantAccess', refusingOutsideTables(handleAuthGrantAccess)],
  ['auth/revokeAccess', refusingOutsideTables(handleAuthRevokeAccess)],
  ['auth/listGrantees', refusingOutsideTables(handleAuthListGrantees)],
  ...ORGANIZATION_HANDLERS, // auth/listOrganizations, closeOrganization, eraseOrganization
  ['filter/continue', handleFilterContinue],
  ['comment/create', servingOwnTablesOnly(handleCommentCreate)],
  ['comment/list', servingOwnTablesOnly(handleCommentList)],
  ['comment/delete', servingOwnTablesOnly(handleCommentDelete)],
  ['comment/update', servingOwnTablesOnly(handleCommentUpdate)],
  ['comment/moderate', servingOwnTablesOnly(handleCommentModerate)],
  ['notification/create', refusingOutsideTables(handleNotificationCreate)],
  ['notification/sms', handleNotificationSms],
  ['record/create', writingRecords(handleRecordCreate)],
  ['record/read', readingRecords(handleRecordRead)],
  ['record/list', readingRecords(handleRecordList)],
  ['record/update', writingFoundRecords(handleRecordUpdate)],
  ['record/delete', writingFoundRecords(handleRecordDelete)],
  ['record/upsert', writingRecords(handleRecordUpsert)],
  ['record/batchCreate', writingRecords(handleRecordBatchCreate)],
  ['record/batchUpdate', writingFoundRecords(handleRecordBatchUpdate)],
  ['record/batchDelete', writingFoundRecords(handleRecordBatchDelete)],
  ['record/batchUpsert', writingRecords(handleRecordBatchUpsert)],
  ['record/aggregate', readingRecords(handleRecordAggregate)],
  ['file/upload', gatedFileOperator('upload', handleFileUpload)],
  ['file/download', gatedFileOperator('download', handleFileDownload)],
  ['file/parseCsv', gatedFileOperator('parseCsv', handleFileParseCsv)],
  ['file/generateCsv', gatedFileOperator('generateCsv', handleFileGenerateCsv)],
  ['file/parseXlsx', gatedFileOperator('parseXlsx', handleFileParseXlsx)],
  ['file/list', gatedFileList],
  ['file/getMetadata', gatedFileOperator('getMetadata', handleFileGetMetadata)],
  ['file/move', gatedFileOperator('move', handleFileMove)],
  ['file/copy', gatedFileOperator('copy', handleFileCopy)],
  ['file/delete', gatedFileOperator('delete', handleFileDelete)],
  ['file/signUrl', gatedFileOperator('signUrl', handleFileSignUrl)],
  ['file/compress', gatedFileOperator('compress', handleFileCompress)],
  ['file/extractText', gatedFileOperator('extractText', handleFileExtractText)],
  ['file/transformImage', gatedFileOperator('transformImage', handleFileTransformImage)],
  ['file/extractAudio', gatedFileOperator('extractAudio', handleFileExtractAudio)],
  ['document/generatePdf', handleDocumentGeneratePdf],
  ['document/generateImage', handleDocumentGenerateImage],
  ['document/generateDocx', handleDocumentGenerateDocx],
  ['document/generateXlsx', handleDocumentGenerateXlsx],
  ['document/convert', handleDocumentConvert],
  ['pdf/merge', handlePdfMerge],
  ['pdf/split', handlePdfSplit],
  ['pdf/pages', handlePdfPages],
  ['pdf/watermark', handlePdfWatermark],
  ['pdf/stamp', handlePdfStamp],
  ['pdf/fillForm', handlePdfFillForm],
  ['pdf/inspect', handlePdfInspect],
  ['pdf/fromImages', handlePdfFromImages],
  // The signing flow: send starts a signing request on the record, cancel
  // withdraws its open one; both write the status through the run's channel.
  ['signature/send', handleSignatureSend],
  ['signature/cancel', handleSignatureCancel],
  ['http/request', handleHttpRequest],
  ['http/get', handleHttpGet],
  ['http/post', handleHttpPost],
  ['http/put', handleHttpPut],
  ['http/patch', handleHttpPatch],
  ['http/delete', handleHttpDelete],
  ['http/search', handleHttpSearch],
  ['http/readPage', handleHttpReadPage],
  ['http/readFeed', handleHttpReadFeed],
  ['transfer/upload', handleTransferUpload],
  ['transfer/download', handleTransferDownload],
  ['transfer/list', handleTransferList],
  ['transfer/rename', handleTransferRename],
  ['transfer/delete', handleTransferDelete],
  ['ssh/command', handleSshCommand],
  // `instance/*` — other Sovrium apps of this host; each needs SOVRIUM_HOST_ACTIONS on.
  ['instance/status', handleInstanceStatus],
  ['instance/start', handleInstanceStart],
  ['instance/stop', handleInstanceStop],
  ['instance/restart', handleInstanceRestart],
  ['instance/apply', handleInstanceApply],
  ['instance/rollback', handleInstanceRollback],
  ['instance/remove', handleInstanceRemove],
  ['instance/health', handleInstanceHealth],
  ['instance/logs', handleInstanceLogs],
  ['instance/backup', handleInstanceBackup],
  ['instance/restore', handleInstanceRestore],
  ['instance/seed', handleInstanceSeed],
  ['instance/usage', handleInstanceUsage],
  ['instance/hostResources', handleInstanceHostResources],
  ['app/seed', refusingOutsideTables(handleAppSeed)],
  ['instance/engineInstall', handleInstanceEngineInstall],
  ['instance/enginePrune', handleInstanceEnginePrune],
  ['flow/stop', handleFlowStop],
  ['flow/goto', handleFlowGoto],
  ['flow/commit', handleFlowCommit],
  ['sovrium/validateConfig', handleSovriumValidateConfig],
  ['sovrium/validateBundle', handleSovriumValidateBundle],
  ['email/send', handleEmailSend],
  ...EMAIL_LIST_HANDLERS, // email/suppress, email/unsuppress, email/stats
  ['webhook/send', handleWebhookSend],
  ['webhook/response', handleWebhookResponse],
  ['state/set', handleStateSet],
  ['state/get', handleStateGet],
  ['state/list', handleStateList],
  ['state/delete', handleStateDelete],
  ['state/increment', handleStateIncrement],
  ['state/filterNew', handleStateFilterNew],
  ['digest/collect', handleDigestCollect],
  ['digest/release', handleDigestRelease],
  ['delay/wait', handleDelayWait],
  ['delay/webhook', handleDelayWebhook],
  ['delay/queue', handleDelayQueue],
  ['loop/each', handleLoopEach],
  ['loop/repeat', handleLoopRepeat],
  ['path/branch', handlePathBranch],
  ['automation/call', handleAutomationCall],
  ['automation/return', handleAutomationReturn],
])

/** The registry the run loop dispatches from. */
export const defaultActionHandlers = notingUnplacedReads(handlersByKey)

/**
 * Explain why an action's key found no handler.
 *
 * `ref` is the one declarable type with no handler BY DESIGN: every `$ref` is
 * rewritten to its target template by `expandRefActions` before the run loop
 * dispatches anything, so the registry never sees the key. An action arriving
 * here as `ref` therefore means the referenced template is not declared in
 * `app.actions[]` — say THAT, rather than "no handler for ref", which sends the
 * reader hunting for a handler that must not exist. Mirrors the
 * `NEVER_DISPATCHED` allowlist in `registry-schema-coverage.test.ts`.
 */
const missingHandlerMessage = (action: Readonly<Record<string, unknown>>): string => {
  const type = String(action['type'] ?? '')
  if (type === 'ref') {
    return `action template '${String(action['$ref'] ?? '')}' is not defined in app.actions[]`
  }
  return `no handler registered for action '${actionKey(type, action['operator'] as string | undefined)}'`
}

/**
 * Fallback handler used when no entry is registered for the action's key.
 *
 * It is not a no-op that reports SUCCESS. That would keep the dispatch shape
 * additive — a new action type landing without a handler would not regress
 * unrelated tests — but what it buys is silence: an action type can ship
 * declarable, documented and schema-valid with no handler, and every run of it
 * reports success while doing nothing, the only signal being the absence of
 * rows in the database.
 *
 * So an unregistered key is a step FAILURE. The blast radius is provably
 * zero for schema-valid configs: `registry-schema-coverage.test.ts` asserts
 * that every declarable action has a handler, so nothing a config author can
 * write reaches this path. It remains reachable from the code-action sandbox's
 * native invoker, which bypasses schema validation — and that path already
 * rejected unregistered keys loudly (`run/action-invokers.ts`), so this simply
 * ends an asymmetry rather than introducing a new failure mode.
 */
export const missingActionHandler: ActionHandler = (action, _app, _automation) =>
  Effect.succeed({ status: 'failure', error: missingHandlerMessage(action) } as const).pipe(
    Effect.withSpan('automations.missing-action-handler')
  )
