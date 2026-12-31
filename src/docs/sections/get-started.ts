/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import conceptsBody from '@/docs/get-started/concepts.md' with { type: 'file' }
import desktopAppLinksBody from '@/docs/get-started/desktop-app-links.md' with { type: 'file' }
import desktopAppSettingsBody from '@/docs/get-started/desktop-app-settings.md' with { type: 'file' }
import desktopAppBody from '@/docs/get-started/desktop-app.md' with { type: 'file' }
import installationBody from '@/docs/get-started/installation.md' with { type: 'file' }
import introductionBody from '@/docs/get-started/introduction.md' with { type: 'file' }
import quickStartBody from '@/docs/get-started/quick-start.md' with { type: 'file' }
import troubleshootingDesktopBody from '@/docs/get-started/troubleshooting-desktop.md' with { type: 'file' }
import troubleshootingRuntimeBody from '@/docs/get-started/troubleshooting-runtime.md' with { type: 'file' }
import troubleshootingBody from '@/docs/get-started/troubleshooting.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { getStartedDetailArticles } from './get-started-detail'

/**
 * Get started — the section manifest.
 *
 * Why these are plain `.md` and carry no directive:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `get-started`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'get-started',
  title: 'Get Started',
  order: 1000,
  tab: 'learn',
  articles: [
    defineArticle({
      slug: 'introduction',
      title: 'Welcome to Sovrium',
      description:
        'What Sovrium is, why it exists, and how one configuration file becomes a running web application.',
      keywords: [
        'sovrium',
        'documentation',
        'getting started',
        'configuration-driven',
        'self-hosted',
        'application platform',
      ],
      order: 1000,
      sidebarLabel: 'Welcome to Sovrium',
      body: introductionBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'installation',
      title: 'Installation',
      description:
        'Install Sovrium on your machine or run it on a managed host, then create your first configuration file.',
      keywords: [
        'sovrium',
        'installation',
        'setup',
        'binary',
        'macOS',
        'Linux',
        'Windows',
        'Homebrew',
        'docker',
        'cloud',
        'database',
        'PostgreSQL',
        'getting started',
        'laptop',
        'computer',
        'Mac',
        'PC',
        'my machine',
        'install it',
      ],
      order: 1010,
      sidebarLabel: 'Installation',
      body: installationBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'desktop-app',
      title: 'The Sovrium App',
      description:
        'The desktop app: make an app by describing your business to an AI, on this computer or with your own account, and watch it change beside the chat.',
      keywords: [
        'sovrium',
        'desktop app',
        'download',
        'macOS',
        'Windows',
        'Linux',
        'AppImage',
        'project folder',
      ],
      order: 1015,
      sidebarLabel: 'The Sovrium App',
      body: desktopAppBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'desktop-app-settings',
      title: 'The Sovrium App: Settings',
      description:
        "The desktop app's settings: the app's name, the AI it uses, the language, where the app lives, and updates.",
      keywords: ['sovrium', 'desktop app', 'settings', 'app settings', 'language', 'updates'],
      order: 1016,
      sidebarLabel: 'Settings',
      body: desktopAppSettingsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'desktop-app-links',
      title: 'The Sovrium App: Open From a Link',
      description:
        'Open a ready-made app, a published configuration or a starter app in the desktop app from one sovrium:// link, after the person agrees.',
      keywords: ['sovrium', 'desktop app', 'link', 'sovrium://', 'template', 'bundle', 'open'],
      order: 1017,
      sidebarLabel: 'Open from a link',
      body: desktopAppLinksBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'quick-start',
      title: 'Quick Start',
      description:
        'Scaffold a project with one command, run it on your machine, and watch the page reload when you edit its config.',
      keywords: [
        'sovrium',
        'quick start',
        'tutorial',
        'sovrium init',
        'scaffold',
        'first app',
        'sovrium dev',
        'hot reload',
        'YAML',
        'TypeScript',
        'templates',
      ],
      order: 1020,
      sidebarLabel: 'Quick Start',
      body: quickStartBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'concepts',
      title: 'Core Concepts',
      description:
        'The anatomy of a Sovrium app: the configuration object, its root sections, and the philosophy that turns one file into a full-stack application.',
      keywords: [
        'sovrium',
        'concepts',
        'app schema',
        'configuration-driven',
        'anatomy',
        'root properties',
        'tables',
        'pages',
        'forms',
        'automations',
        'auth',
        'layer model',
      ],
      order: 1030,
      sidebarLabel: 'Core Concepts',
      body: conceptsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'troubleshooting',
      title: 'Troubleshooting: Startup & Config',
      description:
        'Why Sovrium will not start: command not found, port in use, a stale lock, a bad DATABASE_URL or an unwritable data directory.',
      keywords: [
        'sovrium',
        'troubleshooting',
        'not recognised',
        'not recognized',
        'CommandNotFoundException',
        'Windows',
        'Scoop',
        'PATH',
        'port in use',
        'server already running',
        'DATABASE_URL',
        'SOVRIUM_ENCRYPTION_KEY',
        'encryption key',
        'data directory',
      ],
      order: 1040,
      sidebarLabel: 'Troubleshooting: Startup',
      body: troubleshootingBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'troubleshooting-runtime',
      title: 'Troubleshooting: Auth, Email & MCP',
      description:
        'Warnings once Sovrium runs: signing keys and credentials it cannot read, and email or AI disabled while the config needs them.',
      keywords: [
        'sovrium',
        'troubleshooting',
        'AUTH_SECRET',
        'SOVRIUM_ENCRYPTION_KEY',
        'JWT signing keys',
        'stored connection tokens',
        'must reconnect',
        'SMTP not configured',
        'email disabled',
        'AI disabled',
        'AI_PROVIDER not set',
      ],
      order: 1044,
      sidebarLabel: 'Troubleshooting: Runtime',
      body: troubleshootingRuntimeBody,
      documents: [],
      stories: [
        'US-CLI-SERVER-LOGGING-JOURNAL',
        'US-CLI-SERVER-LOGGING-RUNTIME',
        'US-CLI-SERVER-LOGGING-WARNINGS',
      ],
    }),
    defineArticle({
      slug: 'troubleshooting-desktop',
      title: 'Troubleshooting: the Sovrium App',
      description:
        'A window that opens on nothing, a project that never starts, a change that does not appear, and an app whose two halves disagree about the version.',
      keywords: [
        'sovrium',
        'troubleshooting',
        'WebKitGTK',
        'What Sovrium said',
        'change did not appear',
        'blank window',
        'open in browser',
        'version mismatch',
      ],
      order: 1048,
      sidebarLabel: 'Troubleshooting: the App',
      body: troubleshootingDesktopBody,
      documents: [],
      stories: [],
    }),
    ...getStartedDetailArticles,
  ],
})
