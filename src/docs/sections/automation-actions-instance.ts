/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { InstanceActionSchema } from '@/domain/models/app/automations/actions'
import automationInstanceActionsBody from '@/domain/models/app/automations/actions/instance-actions.docs.md' with { type: 'file' }
import automationInstanceBackupSeedBody from '@/domain/models/app/automations/actions/instance-backup-seed.docs.md' with { type: 'file' }
import automationInstanceHealthLogsBody from '@/domain/models/app/automations/actions/instance-health-logs.docs.md' with { type: 'file' }
import automationInstanceHostPrivacyBody from '@/domain/models/app/automations/actions/instance-host-privacy.docs.md' with { type: 'file' }
import automationInstanceHostResourcesBody from '@/domain/models/app/automations/actions/instance-host-resources.docs.md' with { type: 'file' }
import automationInstanceLifecycleBody from '@/domain/models/app/automations/actions/instance-lifecycle.docs.md' with { type: 'file' }
import automationInstanceReleasesBody from '@/domain/models/app/automations/actions/instance-releases.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The instance actions, as articles of the Actions section: the switch,
 * starting and stopping other apps, probing them and reading their logs,
 * backing them up and seeding them, applying their releases and engines,
 * then reading the host's resources. Their own module so
 * `automation-actions.ts` stays under its line ceiling; the section spreads
 * them in their published order.
 */
export const instanceActionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-instance-actions',
    title: 'Instance Actions',
    description:
      'Supervise other Sovrium apps on the same machine from an automation, behind an operator switch: the variables to set, and what is refused.',
    keywords: [
      'sovrium',
      'instance action',
      'fleet',
      'systemd',
      'supervise apps',
      'SOVRIUM_HOST_ACTIONS',
      'SOVRIUM_INSTANCES_DIR',
      'SOVRIUM_BUNDLE_PUBLIC_KEYS',
    ],
    order: 5244,
    sidebarLabel: 'Instance Actions',
    body: automationInstanceActionsBody,
    documents: [InstanceActionSchema],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-GATE'],
  }),
  defineArticle({
    slug: 'automation-instance-lifecycle',
    title: 'Start & Stop Apps',
    description:
      'Read the state of a supervised Sovrium app, start it, suspend it, restart it or remove it, from an automation on the same machine.',
    keywords: [
      'sovrium',
      'instance action',
      'start app',
      'stop app',
      'suspend app',
      'restart',
      'remove app',
      'purge',
      'systemctl',
    ],
    order: 5244.2,
    sidebarLabel: 'Start & Stop Apps',
    body: automationInstanceLifecycleBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL'],
  }),
  defineArticle({
    slug: 'automation-instance-health-logs',
    title: 'App Health & Logs',
    description:
      'Probe whether a supervised Sovrium app answers, and read the newest lines of its journals, from an automation on the same machine.',
    keywords: [
      'sovrium',
      'instance action',
      'health probe',
      'journal logs',
      'journalctl',
      'SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS',
    ],
    order: 5244.4,
    sidebarLabel: 'App Health & Logs',
    body: automationInstanceHealthLogsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-HEALTH'],
  }),
  defineArticle({
    slug: 'automation-instance-backup-seed',
    title: 'Backup, Restore & Seed',
    description:
      'Back up a supervised Sovrium app, restore it, load its seed data, or measure what it stores, from an automation on the same machine.',
    keywords: [
      'sovrium',
      'instance action',
      'backup restore',
      'seed data',
      'usage',
      'disk usage per app',
    ],
    order: 5244.6,
    sidebarLabel: 'Backup, Restore & Seed',
    body: automationInstanceBackupSeedBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-BACKUP', 'US-AUTOMATIONS-ACTIONS-INSTANCE-SEED'],
  }),
  defineArticle({
    slug: 'automation-instance-releases',
    title: 'Releases & Engines',
    description:
      'Apply a signed release of a supervised app, roll it back, and install or prune the Sovrium engines each release runs on.',
    keywords: [
      'sovrium',
      'instance action',
      'signed release',
      'rollback',
      'engineInstall',
      'enginePrune',
    ],
    order: 5245,
    sidebarLabel: 'Releases & Engines',
    body: automationInstanceReleasesBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-RELEASE', 'US-AUTOMATIONS-ACTIONS-INSTANCE-ENGINE'],
  }),
  defineArticle({
    slug: 'automation-instance-host-resources',
    title: 'Host Resources',
    description:
      'Read how full the disks under an app are and the memory and CPUs it may use, its own container or unit limits first, to report them to a control plane.',
    keywords: [
      'sovrium',
      'host resources',
      'disk space',
      'free space',
      'memory',
      'cpu',
      'cgroup',
      'fleet',
      'control plane',
      'SOVRIUM_HOST_ACTIONS',
    ],
    order: 5247,
    sidebarLabel: 'Host Resources',
    body: automationInstanceHostResourcesBody,
    documents: [],
    stories: ['US-AUTOMATIONS-ACTIONS-INSTANCE-HOST'],
  }),
  defineArticle({
    slug: 'automation-instance-host-privacy',
    title: 'Host Resources: Gaps & Privacy',
    description:
      'Why a host figure reads null, what the host reading leaves out, and who sees the figures it measures.',
    keywords: ['sovrium', 'host resources', 'unmeasured', 'null figure', 'privacy', 'load average'],
    order: 5247.5,
    sidebarLabel: 'Host Gaps & Privacy',
    body: automationInstanceHostPrivacyBody,
    documents: [],
    stories: [],
  }),
]
