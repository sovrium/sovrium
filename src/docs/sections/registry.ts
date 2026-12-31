/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  admin,
  adminAnalyticsDesign,
  auth,
  authAccounts,
  authOauthProvider,
  authTwoFactorSso,
  automationConnectionTypes,
  automations,
} from './account-groups'
import { agents, ai } from './agents'
import { section as appSchema } from './app-schema'
import { authAccess } from './auth-access'
import { automationActions } from './automation-actions'
import {
  automationInboundEmail,
  automationIntegrationsData,
  automationIntegrationsServices,
  automationStepsFlow,
  automationStepsSystems,
  automationTemplates,
} from './automation-groups'
import { automationIntegrations } from './automation-integrations'
import { automationTriggers } from './automation-triggers'
import { section as cliApi } from './cli-api'
import { cliMigration } from './cli-api-import'
import { cliShip } from './cli-api-operate'
import { cliMaintenance, cliMigrationTools, cliProjects, cliToolsMore } from './cli-groups'
import { cliTools } from './cli-reference'
import { componentsMore } from './components-primitives'
import {
  configEnvData,
  configEnvServer,
  configEnvServices,
  configurationMore,
} from './config-groups'
import { configuration } from './configuration'
import { section as formControls } from './form-controls'
import { formFields, forms } from './forms'
import { formDelivery, formLogic } from './forms-behaviour'
import { section as getStarted } from './get-started'
import { section as guidesBuild } from './guides-build'
import { section as guidesDeploy } from './guides-deploy'
import { section as guidesIntegrations } from './guides-integrations'
import { section as guidesOps } from './guides-ops'
import { upgrade048, upgradeEarlier, upgradeFrom051, upgradeFrom052 } from './guides-ops-groups'
import { mcp } from './mcp'
import { mcpServerAccess, mcpServerTools } from './mcp-groups'
import { section as operations } from './operations'
import { operationsPerformancePrivacy, operationsSecurityLimits } from './operations-groups'
import {
  components,
  componentsFeedbackButtons,
  componentsNavigationOverlays,
  componentsPresentation,
  componentsSidebar,
  dataComponents,
  dataComponentsForms,
  dataComponentsVisual,
  designTools,
  pages,
  pagesSourcesBehaviour,
  theming,
} from './pages-groups'
import { section as pagesSeo } from './pages-seo'
import { platformApis } from './platform-apis'
import { section as search } from './search'
import { signatures } from './signatures'
import { buckets, fileAccess, images } from './storage'
import { files } from './storage-files'
import {
  fields,
  fieldsAdvanced,
  records,
  recordsExportsAi,
  recordsHistoryRealtime,
  recordsQueries,
  tableAccess,
  tableRulesAndLifecycle,
  tables,
} from './tables-groups'
import { tablesPostgres } from './tables-postgres'
import { useCasesAccess, useCasesData } from './use-cases'
import { useCasesPages } from './use-cases-pages'
import { useCasesAutomations, useCasesForms } from './use-cases-workflows'
import type { DocSection } from './define'

/**
 * Every registered documentation section, in reading order.
 *
 * A section appears here once its fragments exist. The remaining sections of
 * the corpus arrive with theirs; a manifest naming an article whose fragment
 * is not on disk would be a promise the `docs` verb cannot keep, so the list
 * grows rather than being declared empty in advance.
 */
export const SECTIONS: readonly DocSection[] = [
  cliApi,
  cliProjects,
  cliMaintenance,
  cliShip,
  cliMigration,
  cliMigrationTools,
  cliTools,
  cliToolsMore,
  fields,
  components,
  componentsPresentation,
  componentsMore,
  dataComponents,
  formControls,
  getStarted,
  operations,
  operationsPerformancePrivacy,
  operationsSecurityLimits,
  useCasesData,
  useCasesPages,
  useCasesAccess,
  useCasesAutomations,
  useCasesForms,
  guidesBuild,
  guidesDeploy,
  guidesIntegrations,
  guidesOps,
  upgradeFrom052,
  upgradeFrom051,
  upgrade048,
  upgradeEarlier,
  pages,
  pagesSeo,
  theming,
  tables,
  tablesPostgres,
  forms,
  formFields,
  formLogic,
  formDelivery,
  automations,
  automationTriggers,
  automationActions,
  automationIntegrations,
  automationTemplates,
  automationInboundEmail,
  automationStepsFlow,
  automationStepsSystems,
  automationIntegrationsData,
  automationIntegrationsServices,
  signatures,
  ai,
  agents,
  mcp,
  mcpServerTools,
  mcpServerAccess,
  auth,
  authAccess,
  authAccounts,
  buckets,
  files,
  fileAccess,
  images,
  appSchema,
  admin,
  configuration,
  configurationMore,
  configEnvServer,
  configEnvData,
  configEnvServices,
  records,
  search,
  platformApis,
  componentsSidebar,
  componentsNavigationOverlays,
  componentsFeedbackButtons,
  dataComponentsVisual,
  dataComponentsForms,
  designTools,
  pagesSourcesBehaviour,
  tableAccess,
  tableRulesAndLifecycle,
  fieldsAdvanced,
  recordsQueries,
  recordsHistoryRealtime,
  recordsExportsAi,
  authTwoFactorSso,
  authOauthProvider,
  adminAnalyticsDesign,
  automationConnectionTypes,
].toSorted((a, b) => a.order - b.order)
