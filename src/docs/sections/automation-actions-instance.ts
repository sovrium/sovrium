/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { InstanceActionSchema } from '@/domain/models/app/automations/actions'
import automationInstanceActionsBody from '@/domain/models/app/automations/actions/instance-actions.docs.md' with { type: 'file' }
import automationInstanceHostResourcesBody from '@/domain/models/app/automations/actions/instance-host-resources.docs.md' with { type: 'file' }
import automationInstanceReleasesBody from '@/domain/models/app/automations/actions/instance-releases.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The instance actions, as articles of the Actions section: supervising
 * other apps, applying their releases and engines, then reading the host's
 * resources. Their own module so
 * `automation-actions.ts` stays under its line ceiling; the section spreads
 * them in their published order.
 */
export const instanceActionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-instance-actions',
    title: 'Instance Actions',
    description:
      'Supervise other apps on the same machine: state, start, suspend, health, logs, backup, restore, seeding and usage, behind an operator flag.',
    keywords: [
      'sovrium',
      'instance action',
      'fleet',
      'systemd',
      'supervise apps',
      'signed release',
      'rollback',
      'health probe',
      'journal logs',
      'backup restore',
      'seed data',
      'SOVRIUM_HOST_ACTIONS',
    ],
    order: 5244,
    sidebarLabel: 'Instance Actions',
    body: automationInstanceActionsBody,
    documents: [InstanceActionSchema],
    stories: [
      'US-AUTOMATIONS-ACTIONS-INSTANCE-GATE',
      'US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL',
      'US-AUTOMATIONS-ACTIONS-INSTANCE-HEALTH',
      'US-AUTOMATIONS-ACTIONS-INSTANCE-BACKUP',
      'US-AUTOMATIONS-ACTIONS-INSTANCE-SEED',
    ],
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
]
