/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import cliImportAgainBody from '@/cli/commands/cli-import-again.docs.md' with { type: 'file' }
import cliImportBaserowRetoolBody from '@/cli/commands/cli-import-baserow-retool.docs.md' with { type: 'file' }
import cliImportConvertBody from '@/cli/commands/cli-import-convert.docs.md' with { type: 'file' }
import cliImportFetchBody from '@/cli/commands/cli-import-fetch.docs.md' with { type: 'file' }
import cliImportFilesBody from '@/cli/commands/cli-import-files.docs.md' with { type: 'file' }
import cliImportFormDocumentsBody from '@/cli/commands/cli-import-form-documents.docs.md' with { type: 'file' }
import cliImportFormMarkdownBody from '@/cli/commands/cli-import-form-markdown.docs.md' with { type: 'file' }
import cliImportFormSourcesBody from '@/cli/commands/cli-import-form-sources.docs.md' with { type: 'file' }
import cliImportMakeBody from '@/cli/commands/cli-import-make.docs.md' with { type: 'file' }
import cliImportN8nBody from '@/cli/commands/cli-import-n8n.docs.md' with { type: 'file' }
import cliImportNotionBody from '@/cli/commands/cli-import-notion.docs.md' with { type: 'file' }
import cliImportOwnTablesBody from '@/cli/commands/cli-import-own-tables.docs.md' with { type: 'file' }
import cliImportReportBody from '@/cli/commands/cli-import-report.docs.md' with { type: 'file' }
import cliImportRetoolPagesBody from '@/cli/commands/cli-import-retool-pages.docs.md' with { type: 'file' }
import cliImportRetoolWebflowBody from '@/cli/commands/cli-import-retool-webflow.docs.md' with { type: 'file' }
import cliImportSheetsBody from '@/cli/commands/cli-import-sheets.docs.md' with { type: 'file' }
import cliImportWebflowPagesBody from '@/cli/commands/cli-import-webflow-pages.docs.md' with { type: 'file' }
import cliImportWebflowZiteBody from '@/cli/commands/cli-import-webflow-zite.docs.md' with { type: 'file' }
import cliImportZapierBody from '@/cli/commands/cli-import-zapier.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The import articles split out of the per-family pages, one request each:
 * the two stages and the report, then one page per source tool. Each sits
 * right after the page it was split from (a decimal `order`). Their own
 * module so `cli-api-import.ts` stays under its line ceiling.
 */
export const importDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'cli-import-fetch',
    title: 'Fetching a Snapshot',
    description:
      "Read another tool's API once, read-only, into a snapshot folder: every source URI, where its token comes from, and what the fetch refuses.",
    keywords: [
      'sovrium import fetch',
      'snapshot',
      'source URI',
      '--token-env',
      '--skip-attachments',
      'resume',
    ],
    order: 1450.1,
    sidebarLabel: 'Import: Fetching',
    body: cliImportFetchBody,
    documents: [],
    stories: ['US-CLI-IMPORT-FETCH'],
  }),
  defineArticle({
    slug: 'cli-import-convert',
    title: 'Converting an Import',
    description:
      'Turn a snapshot or an export file into config entries and seed files offline, previewed first, never overwriting what you have.',
    keywords: [
      'sovrium import',
      'dry run',
      '--write',
      '--prefix',
      '--only',
      'source_id',
      'credentials',
    ],
    order: 1450.2,
    sidebarLabel: 'Import: Converting',
    body: cliImportConvertBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-report',
    title: 'Seeding an Import and Reading Its Report',
    description:
      'Seed what an import wrote, add a starter page per table, and read the report as text, JSON or a stream of events.',
    keywords: [
      'sovrium import',
      '--apply',
      'seed/import',
      '--pages',
      'import report',
      '--json',
      '--ci',
    ],
    order: 1450.3,
    sidebarLabel: 'Import: Seeding and Report',
    body: cliImportReportBody,
    documents: [],
    stories: ['US-CLI-IMPORT-DATA'],
  }),
  defineArticle({
    slug: 'cli-import-own-tables',
    title: "Importing Into the App's Own Tables",
    description:
      'With an `import.yaml` beside its config, an app takes imported records in the tables it already has, under the names a person used elsewhere.',
    keywords: [
      'import.yaml',
      'words',
      'decisions',
      'couldBe',
      'kept apart',
      'match columns',
      'sovrium import',
    ],
    order: 1450.4,
    sidebarLabel: 'Import: Own Tables',
    body: cliImportOwnTablesBody,
    documents: [],
    stories: ['US-CLI-IMPORT-INTO-TEMPLATE'],
  }),
  defineArticle({
    slug: 'cli-import-again',
    title: 'Importing Again Without Losing Edits',
    description:
      'A second import into the own tables of an app writes only what changed in the source: the edits, deletions and removed fields of the app stay.',
    keywords: [
      'import again',
      'import.yaml',
      'identifiedBy',
      '.sovrium/import/last',
      'keep my edits',
      'sync',
      'sovrium import',
    ],
    order: 1450.5,
    sidebarLabel: 'Import: Again',
    body: cliImportAgainBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-files',
    title: 'Migrating Spreadsheet Files',
    description:
      'Turn an XML file, an OpenDocument spreadsheet or an Excel 97 workbook into a typed table and seed records.',
    keywords: [
      'sovrium import',
      'XML',
      'ODS',
      'XLS',
      'OpenDocument',
      'Excel 97',
      'OFFICE_PROVIDER',
    ],
    order: 1451.1,
    sidebarLabel: 'Import: XML, ODS, XLS',
    body: cliImportFilesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-sheets',
    title: 'Migrating From Google Sheets and Zapier Tables',
    description:
      'Fetch a Google spreadsheet read-only, or convert a Zapier Tables CSV download, into typed tables and seed records.',
    keywords: ['sovrium import', 'Google Sheets', 'GOOGLE_TOKEN', 'Zapier Tables', 'spreadsheet'],
    order: 1451.2,
    sidebarLabel: 'Import: Google Sheets, Zapier Tables',
    body: cliImportSheetsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-notion',
    title: 'Migrating From Notion',
    description:
      'Fetch a Notion database read-only, then convert it into typed tables, relations, formulas and seed files.',
    keywords: ['sovrium import', 'Notion', 'NOTION_TOKEN', 'relations', 'rollups', 'formulas'],
    order: 1452.1,
    sidebarLabel: 'Import: Notion',
    body: cliImportNotionBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-baserow-retool',
    title: 'Migrating From Baserow and Retool Database',
    description:
      'Bring a Baserow workspace export or database, or a Retool Database, across as typed tables, links and seed files.',
    keywords: ['sovrium import', 'Baserow', 'BASEROW_TOKEN', 'Retool Database', 'RETOOL_DB_URL'],
    order: 1453.1,
    sidebarLabel: 'Import: Baserow, Retool Database',
    body: cliImportBaserowRetoolBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-webflow-zite',
    title: 'Migrating From Webflow CMS and Zite',
    description:
      "Bring a Webflow site's CMS collections or a Zite database across as typed tables, references and seed files.",
    keywords: [
      'sovrium import',
      'Webflow CMS',
      'WEBFLOW_TOKEN',
      'Zite',
      'ZITE_TOKEN',
      'collections',
    ],
    order: 1453.2,
    sidebarLabel: 'Import: Webflow CMS, Zite',
    body: cliImportWebflowZiteBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-n8n',
    title: 'Migrating From n8n',
    description:
      "Fetch an n8n instance's workflows read-only, or convert an export file, into disabled Sovrium automations.",
    keywords: ['sovrium import', 'n8n', 'N8N_API_KEY', 'workflows', 'automations'],
    order: 1454.1,
    sidebarLabel: 'Import: n8n',
    body: cliImportN8nBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-make',
    title: 'Migrating From Make and Baserow Workflows',
    description:
      "Fetch a Make team's scenarios, or convert a blueprint or a Baserow workspace's workflows, into disabled Sovrium automations.",
    keywords: [
      'sovrium import',
      'Make',
      'MAKE_TOKEN',
      'blueprint',
      'scenarios',
      'Baserow workflows',
    ],
    order: 1454.2,
    sidebarLabel: 'Import: Make, Baserow workflows',
    body: cliImportMakeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-zapier',
    title: 'Migrating From Zapier',
    description:
      'Convert a Zapier data export or Zap files into disabled Sovrium automations, with every app step to reconnect listed.',
    keywords: ['sovrium import', 'Zapier', 'Zapfile.json', 'Zaps', 'automations'],
    order: 1454.3,
    sidebarLabel: 'Import: Zapier',
    body: cliImportZapierBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-retool-webflow',
    title: 'Migrating From Retool Workflows and Webflow Form Webhooks',
    description:
      "Convert a Retool workflow's JSON export, or a Webflow site's form webhooks, into disabled Sovrium automations.",
    keywords: ['sovrium import', 'Retool Workflows', 'Webflow', 'form webhooks', 'automations'],
    order: 1454.4,
    sidebarLabel: 'Import: Retool Workflows, Webflow webhooks',
    body: cliImportRetoolWebflowBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-form-sources',
    title: 'Migrating Forms From Typeform, Tally, Fillout and Webflow',
    description:
      'Fetch a Typeform, Tally, Fillout or Webflow form and its responses read-only, with what each API gives and keeps back.',
    keywords: [
      'sovrium import',
      'Typeform',
      'TYPEFORM_TOKEN',
      'Tally',
      'TALLY_TOKEN',
      'Fillout',
      'FILLOUT_TOKEN',
      'Webflow forms',
    ],
    order: 1455.1,
    sidebarLabel: 'Import: Typeform, Tally, Fillout, Webflow',
    body: cliImportFormSourcesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-form-documents',
    title: 'Turning a Document Into a Form',
    description:
      'Turn a PDF, a Word or OpenDocument file or a picture of a form into a Sovrium form, fillable PDFs without AI.',
    keywords: [
      'sovrium import',
      'PDF form',
      'Word',
      'document',
      'AI_VISION',
      'SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES',
      'SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES',
      'SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS',
    ],
    order: 1456.1,
    sidebarLabel: 'Import: a document as a form',
    body: cliImportFormDocumentsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-form-markdown',
    title: 'Writing a Form in Markdown',
    description:
      'Write a form as a plain Markdown file, steps, questions and choices included, and import it without AI.',
    keywords: ['sovrium import', 'Markdown', 'form', 'questions', 'required'],
    order: 1456.2,
    sidebarLabel: 'Import: a form in Markdown',
    body: cliImportFormMarkdownBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-webflow-pages',
    title: 'Migrating Pages From Webflow',
    description:
      "Turn a Webflow site's code export into new Sovrium pages and forms offline, its layout read from the site stylesheet.",
    keywords: [
      'sovrium import',
      'Webflow',
      'Export code',
      'pages migration',
      'design-system import',
    ],
    order: 1457.1,
    sidebarLabel: 'Import: Webflow Pages',
    body: cliImportWebflowPagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'cli-import-retool-pages',
    title: 'Migrating Pages From Retool Classic Apps',
    description:
      "Turn a Retool classic app's ToolScript export into new Sovrium pages offline, with every expression and query listed to rebind.",
    keywords: ['sovrium import', 'Retool', 'ToolScript', 'retool-classic', 'pages migration'],
    order: 1457.2,
    sidebarLabel: 'Import: Retool Pages',
    body: cliImportRetoolPagesBody,
    documents: [],
    stories: [],
  }),
]
