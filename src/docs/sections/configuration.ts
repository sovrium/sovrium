/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import configValidationBody from '@/cli/commands/config-validation.docs.md' with { type: 'file' }
import configurationTypescriptBody from '@/cli/commands/configuration-typescript.docs.md' with { type: 'file' }
import jsonSchemaEditorsBody from '@/cli/commands/json-schema-editors.docs.md' with { type: 'file' }
import configurationFilesBody from '@/domain/kernel/config-parsing/configuration-files.docs.md' with { type: 'file' }
import jsonSchemaBody from '@/domain/models/app/json-schema.docs.md' with { type: 'file' }
import sharedFoldersBody from '@/domain/models/app/shared-folders/shared-folders.docs.md' with { type: 'file' }
import configurationRefsBody from '@/infrastructure/config/configuration-refs.docs.md' with { type: 'file' }
import { envVarsArticles } from './configuration-env-vars'
import { defineArticle, defineSection } from './define'

export const configuration = defineSection({
  slug: 'configuration',
  title: 'Configuration',
  order: 1200,
  tab: 'platform',
  articles: [
    defineArticle({
      slug: 'configuration-files',
      title: 'Config Files: YAML and JSON',
      description:
        'Writing the configuration object as a YAML or JSON file: how the format is decided, and the order in which a command looks for it.',
      keywords: [
        'sovrium',
        'app.yaml',
        'app.json',
        'config file',
        'format detection',
        'APP_SCHEMA',
        'APP_SCHEMA_FILE',
      ],
      order: 1200,
      sidebarLabel: 'Config Files',
      body: configurationFilesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'configuration-typescript',
      title: 'TypeScript Configs',
      description:
        'The same configuration object as a TypeScript module, checked in your editor as you type, with no npm and no install step.',
      keywords: [
        'sovrium',
        'app.ts',
        'sovrium types',
        'AppConfig',
        'satisfies',
        'import type',
        'tsconfig',
      ],
      order: 1204,
      sidebarLabel: 'TypeScript Configs',
      body: configurationTypescriptBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'configuration-refs',
      title: 'Multi-File Configs with $ref',
      description:
        'Splitting a YAML or JSON config across as many files as you like, with no change to the resulting object and no loss of cross-section checking.',
      keywords: [
        'sovrium',
        '$ref',
        'multi-file config',
        'config partials',
        'path resolution',
        'config directory',
      ],
      order: 1208,
      sidebarLabel: 'Multi-File Configs',
      body: configurationRefsBody,
      documents: [],
      stories: ['US-CLI-MULTI-FILE-CONFIG'],
    }),
    defineArticle({
      slug: 'configuration-shared-folders',
      title: 'Shared Folders',
      description:
        'Letting several apps of one repository read one brand kit and one set of shared config files, by listing the folders outside the app it may read.',
      keywords: [
        'sovrium',
        'sharedFolders',
        'monorepo',
        'brand kit',
        'shared config',
        'shared public files',
      ],
      order: 1209,
      sidebarLabel: 'Shared Folders',
      body: sharedFoldersBody,
      documents: [],
      stories: ['US-CLI-SHARED-CONFIG-FOLDERS-001'],
    }),
    ...envVarsArticles,
    defineArticle({
      slug: 'json-schema',
      title: 'JSON Schema',
      description:
        'The config schema published as a standard JSON Schema document: where it comes from, how to generate it, and which URL to point a pipeline at.',
      keywords: [
        'sovrium',
        'JSON Schema',
        'Draft 2020-12',
        'sovrium schema',
        'schema URL',
        'pinned version',
      ],
      order: 1220,
      sidebarLabel: 'JSON Schema',
      body: jsonSchemaBody,
      documents: [],
      stories: ['US-APP-SCHEMA-JSON-SCHEMA-GENERATION'],
    }),
    defineArticle({
      slug: 'json-schema-editors',
      title: 'Editor Setup',
      description:
        'Wiring the JSON Schema into VS Code or a JetBrains IDE for autocomplete and inline errors, and what that structural check cannot catch.',
      keywords: [
        'sovrium',
        'editor setup',
        'VS Code',
        'JetBrains',
        'yaml-language-server',
        'yaml.schemas',
        'autocomplete',
      ],
      order: 1224,
      sidebarLabel: 'Editor Setup',
      body: jsonSchemaEditorsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'config-validation',
      title: 'Validating a Config',
      description:
        'The decode that runs without a database, port or environment: what a failure prints, its exit codes, and how a pipeline stops on it.',
      keywords: [
        'sovrium validate',
        'validation',
        'unknown property',
        'unknown field type',
        'exit code',
        'validateConfig',
      ],
      order: 1228,
      sidebarLabel: 'Validating a Config',
      body: configValidationBody,
      documents: [],
      stories: ['US-CLI-CONFIG-CONTRACT'],
    }),
  ],
})
