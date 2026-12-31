/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import architectureShapesConfig from './eslint/architecture-shapes.config'
import authorizationConfig from './eslint/authorization.config'
import barrelsConfig from './eslint/barrels.config'
import baseConfig from './eslint/base.config'
import boundariesConfig from './eslint/boundaries.config'
import cliFlagsConfig from './eslint/cli-flags.config'
import cliOutputConfig from './eslint/cli-output.config'
import concurrencyConfig from './eslint/concurrency.config'
import desktopConfig from './eslint/desktop.config'
import dialectConfig from './eslint/dialect.config'
import disableDirectivesConfig from './eslint/disable-directives.config'
import drizzleConfig from './eslint/drizzle.config'
import ecoconceptionConfig from './eslint/ecoconception.config'
import effectInvariantsConfig from './eslint/effect-invariants.config'
import effectConfig from './eslint/effect.config'
import fileNamingConfig from './eslint/file-naming.config'
import functionalConfig from './eslint/functional.config'
import importConfig from './eslint/import.config'
import infrastructureConfig from './eslint/infrastructure.config'
import nulByteConfig from './eslint/nul-byte.config'
import pageReadsConfig from './eslint/page-reads.config'
import playwrightConfig from './eslint/playwright.config'
import reactConfig from './eslint/react.config'
import recordWritesConfig from './eslint/record-writes.config'
import scriptsConfig from './eslint/scripts.config'
import securityConfig from './eslint/security.config'
import sizeLimitsConfig from './eslint/size-limits.config'
import sovriumPluginConfig from './eslint/sovrium-plugin.config'
import testingConfig from './eslint/testing.config'
import totalDispatchConfig from './eslint/total-dispatch.config'
import typeAssertionsConfig from './eslint/type-assertions.config'
import typescriptConfig from './eslint/typescript.config'
import uiComponentsConfig from './eslint/ui-components.config'
import unicornConfig from './eslint/unicorn.config'
import vendorConfig from './eslint/vendor.config'
import writeRefreshConfig from './eslint/write-refresh.config'
import type { Linter } from 'eslint'

export default [
  ...baseConfig,
  ...typescriptConfig,
  ...reactConfig,
  ...functionalConfig,
  ...effectConfig,
  ...importConfig,
  ...unicornConfig,
  ...fileNamingConfig,
  ...boundariesConfig,
  ...concurrencyConfig,
  ...disableDirectivesConfig,
  ...sovriumPluginConfig,
  // Every `sovrium/*` config MUST come after sovriumPluginConfig, which attaches
  // the plugin exactly once (see eslint/rules/plugin.ts).
  ...effectInvariantsConfig,
  ...vendorConfig,
  ...desktopConfig,
  ...nulByteConfig,
  ...barrelsConfig,
  ...cliOutputConfig,
  ...cliFlagsConfig,
  ...dialectConfig,
  ...typeAssertionsConfig,
  ...drizzleConfig,
  ...sizeLimitsConfig,
  ...uiComponentsConfig,
  ...infrastructureConfig,
  ...totalDispatchConfig,
  ...authorizationConfig,
  ...recordWritesConfig,
  ...pageReadsConfig,
  ...writeRefreshConfig,
  ...architectureShapesConfig,
  ...securityConfig,
  ...ecoconceptionConfig,
  ...scriptsConfig,
  ...playwrightConfig,
  ...testingConfig, // Moved to end to ensure it has final override
] as Linter.Config[]
