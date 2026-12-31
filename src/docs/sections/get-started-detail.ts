/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import installationVerifyBody from '@/docs/get-started/installation-verify.md' with { type: 'file' }
import installationWindowsBody from '@/docs/get-started/installation-windows.md' with { type: 'file' }
import managedHostBody from '@/docs/get-started/managed-host.md' with { type: 'file' }
import quickStartOptionsBody from '@/docs/get-started/quick-start-options.md' with { type: 'file' }
import rootSectionsBody from '@/docs/get-started/root-sections.md' with { type: 'file' }
import troubleshootingConfigBody from '@/docs/get-started/troubleshooting-config.md' with { type: 'file' }
import troubleshootingDesktopDownloadBody from '@/docs/get-started/troubleshooting-desktop-download.md' with { type: 'file' }
import troubleshootingMcpBody from '@/docs/get-started/troubleshooting-mcp.md' with { type: 'file' }
import troubleshootingSourceBody from '@/docs/get-started/troubleshooting-source.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Get Started articles split out of the installation, quick start,
 * concepts and troubleshooting articles, one request each. `get-started.ts`
 * spreads this array into its own list.
 */
export const getStartedDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'installation-windows',
    title: 'Install on Windows',
    description:
      'Install Sovrium on Windows with the PowerShell script, Scoop or the release zip, and the script options for a pinned version, a folder or an offline machine.',
    keywords: [
      'sovrium',
      'Windows',
      'PowerShell',
      'install.ps1',
      'Scoop',
      'PC',
      'offline install',
      '-FromDirectory',
      '-NoModifyPath',
    ],
    order: 1011,
    sidebarLabel: 'Install on Windows',
    body: installationWindowsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'installation-verify',
    title: 'Verify a Sovrium Download',
    description:
      'How the install script checks what it downloads, the options that relax those checks, and how to prove who built a release archive.',
    keywords: [
      'sovrium',
      'checksum',
      'signature',
      'sha256',
      '--allow-unsigned',
      '--insecure-skip-checksum',
      'attestation',
      'provenance',
      'SBOM',
    ],
    order: 1012,
    sidebarLabel: 'Verify a Download',
    body: installationVerifyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'managed-host',
    title: 'Run on a Managed Host',
    description:
      'Run Sovrium on a container platform or your own server with Docker: the two variables every host needs, the data volume, and why a host must keep one secret.',
    keywords: [
      'sovrium',
      'hosting',
      'docker',
      'cloud',
      'Render',
      'Railway',
      'Fly.io',
      'scalingo',
      'VPS',
      'BASE_URL',
      'SOVRIUM_ENCRYPTION_KEY',
      'AUTH_SECRET',
      'SOVRIUM_DATA_DIR',
    ],
    order: 1013,
    sidebarLabel: 'Run on a Managed Host',
    body: managedHostBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'quick-start-options',
    title: 'Start a Project in TypeScript or From a Template',
    description:
      'Begin from a bundled template or a typed app.ts instead of the blank app.yaml, and move a project from sovrium dev to sovrium start.',
    keywords: [
      'sovrium',
      'sovrium init',
      'template',
      'sovrium templates',
      '--typescript',
      'app.ts',
      'sovrium start',
      'production',
      'first administrator',
    ],
    order: 1021,
    sidebarLabel: 'TypeScript or a Template',
    body: quickStartOptionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'root-sections',
    title: 'The Root Sections',
    description:
      'Every top-level key of a Sovrium config, what it declares, and the article that documents it.',
    keywords: [
      'sovrium',
      'root properties',
      'app schema',
      'tables',
      'pages',
      'forms',
      'automations',
      'auth',
      'design',
      'top-level keys',
    ],
    order: 1031,
    sidebarLabel: 'The Root Sections',
    body: rootSectionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'troubleshooting-config',
    title: 'Troubleshooting: Config Refusals',
    description:
      'Why Sovrium refuses to read a config: the validation report and its paths, a file it cannot find, and a file it cannot parse.',
    keywords: [
      'sovrium',
      'troubleshooting',
      'validation failed',
      'refused this configuration',
      'Unknown property',
      'Missing key',
      'file not found',
      'No configuration provided',
      'failed to parse',
    ],
    order: 1041,
    sidebarLabel: 'Troubleshooting: Config',
    body: troubleshootingConfigBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'troubleshooting-mcp',
    title: 'Troubleshooting: MCP Refusals',
    description:
      'The three refusals that stop a start with MCP turned on: a retired static token, a retired auth strategy, and an app with no sign-in.',
    keywords: [
      'sovrium',
      'troubleshooting',
      'MCP',
      'MCP_TOKEN_ADMIN',
      'MCP_AUTH_STRATEGY',
      'MCP static tokens removed',
      'MCP_ENABLED requires app.auth',
      'x-api-key',
      'API key',
    ],
    order: 1045,
    sidebarLabel: 'Troubleshooting: MCP',
    body: troubleshootingMcpBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'troubleshooting-desktop-download',
    title: "Troubleshooting: the App's Download Warnings",
    description:
      "Check a downloaded Sovrium App installer's signature, then get past the macOS, Windows or Linux warning it raises.",
    keywords: [
      'sovrium',
      'troubleshooting',
      'Gatekeeper',
      'developer cannot be verified',
      'SmartScreen',
      'Windows protected your PC',
      'AppImage',
      'libfuse2',
      'signature',
    ],
    order: 1047,
    sidebarLabel: 'Troubleshooting: Download',
    body: troubleshootingDesktopDownloadBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'troubleshooting-source',
    title: 'Troubleshooting: Read the Source',
    description:
      'Read the source of the installed Sovrium version, safely, to find the likely cause of a problem the manual does not explain, then report it.',
    keywords: [
      'sovrium',
      'troubleshooting',
      'source code',
      'likely cause',
      'read the source',
      'installed version',
      'archive',
      'is it a bug',
    ],
    order: 1049,
    sidebarLabel: 'Troubleshooting: Source',
    body: troubleshootingSourceBody,
    documents: [],
    stories: [],
  }),
]
