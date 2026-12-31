/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { GroupSchema, RoleDefinitionSchema } from '@/domain/models/app/auth'
import authAssignmentsBody from '@/domain/models/app/auth/auth-assignments.docs.md' with { type: 'file' }
import authGroupsBody from '@/domain/models/app/auth/auth-groups.docs.md' with { type: 'file' }
import authOrganizationAnswersBody from '@/domain/models/app/auth/auth-organization-answers.docs.md' with { type: 'file' }
import authOrganizationClosingBody from '@/domain/models/app/auth/auth-organization-closing.docs.md' with { type: 'file' }
import authOrganizationErasingBody from '@/domain/models/app/auth/auth-organization-erasing.docs.md' with { type: 'file' }
import authOrganizationExportingBody from '@/domain/models/app/auth/auth-organization-exporting.docs.md' with { type: 'file' }
import authOrganizationInvitationPageBody from '@/domain/models/app/auth/auth-organization-invitation-page.docs.md' with { type: 'file' }
import authOrganizationLegalKeepBody from '@/domain/models/app/auth/auth-organization-legal-keep.docs.md' with { type: 'file' }
import authOrganizationMembersBody from '@/domain/models/app/auth/auth-organization-members.docs.md' with { type: 'file' }
import authOrganizationOpeningBody from '@/domain/models/app/auth/auth-organization-opening.docs.md' with { type: 'file' }
import authOrganizationPagesBody from '@/domain/models/app/auth/auth-organization-pages.docs.md' with { type: 'file' }
import authOrganizationRecordsBody from '@/domain/models/app/auth/auth-organization-records.docs.md' with { type: 'file' }
import authOrganizationStaffBody from '@/domain/models/app/auth/auth-organization-staff.docs.md' with { type: 'file' }
import authOrganizationsBody from '@/domain/models/app/auth/auth-organizations.docs.md' with { type: 'file' }
import authPostLoginBody from '@/domain/models/app/auth/auth-post-login.docs.md' with { type: 'file' }
import authRolesRbacBody from '@/domain/models/app/auth/auth-roles-rbac.docs.md' with { type: 'file' }
import { AuthOrganizationsSchema } from '@/domain/models/app/auth/organizations'
import { TableLegalKeepSchema } from '@/domain/models/app/tables/legal-keep'
import { accessExtraArticles } from './auth-access-extra'
import { defineArticle, defineSection } from './define'

export const authAccess = defineSection({
  slug: 'auth-access',
  title: 'Access Control',
  order: 7200,
  tab: 'auth',
  articles: [
    defineArticle({
      slug: 'auth-roles-rbac',
      title: 'Roles & RBAC',
      description:
        'Define custom roles, understand the built-in admin/member/viewer hierarchy, and learn how role levels drive permission resolution.',
      keywords: [
        'sovrium',
        'RBAC',
        'roles',
        'role hierarchy',
        'admin member viewer',
        'custom roles',
        'role level',
        'defaultRole',
        'permissions',
        'access control',
        'auth.networkAccess',
        'IP allow-list',
        'network access',
      ],
      order: 7200,
      sidebarLabel: 'Roles & RBAC',
      body: authRolesRbacBody,
      documents: [RoleDefinitionSchema],
      stories: ['US-AUTH-ADMIN-PLANE-ROLE-GUARD', 'US-AUTH-ROLE-DEFINITIONS'],
    }),
    defineArticle({
      slug: 'auth-groups',
      title: 'Groups',
      description:
        'Organize users into groups for many-to-many membership and group-based table and field permissions using the group prefix.',
      keywords: [
        'sovrium',
        'groups',
        'teams',
        'membership',
        'group permissions',
        'group prefix',
        'RBAC',
        'field-level permissions',
        'maxMembers',
      ],
      order: 7210,
      sidebarLabel: 'Groups',
      body: authGroupsBody,
      documents: [GroupSchema],
      stories: [
        'US-AUTH-GROUPS-001',
        'US-AUTH-GROUPS-002',
        'US-AUTH-GROUPS-003',
        'US-AUTH-GROUPS-005',
        'US-AUTH-GROUPS-006',
      ],
    }),
    defineArticle({
      slug: 'auth-organizations',
      title: 'Organizations',
      description:
        'Serve several customer companies from one app: what an organisation is, who belongs to it, and the routes to list, rename and choose one.',
      keywords: [
        'sovrium',
        'organizations',
        'customers',
        'multi-tenant',
        'owner',
        'member',
        'active organization',
      ],
      order: 7212,
      sidebarLabel: 'Organizations',
      body: authOrganizationsBody,
      documents: [AuthOrganizationsSchema],
      stories: ['US-AUTH-TENANT-ORGANIZATIONS'],
    }),
    defineArticle({
      slug: 'auth-organization-opening',
      title: 'Opening an Organization',
      description:
        'Let a new customer open its organisation when it signs up, or open one for it: who may, the record describing it, and how many one person may have.',
      keywords: [
        'sovrium',
        'open organization',
        'new customer',
        'sign up',
        'creation',
        'owner',
        'customer record',
        'AUTH_ORGANIZATIONS_PER_PERSON',
      ],
      order: 7212.5,
      sidebarLabel: 'Opening an Organization',
      body: authOrganizationOpeningBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-organization-records',
      title: 'Records of an Organization',
      description:
        'Keep the records of each customer company apart: owner and member roles, shared tables and unique values.',
      keywords: [
        'sovrium',
        'organizations',
        'organization:owner',
        'organization:member',
        'sharedTables',
        'all-organizations',
        'multi-tenant',
      ],
      order: 7213,
      sidebarLabel: 'Records of an Organization',
      body: authOrganizationRecordsBody,
      documents: [],
      stories: [
        'US-TABLES-PERMISSIONS-ORGANIZATION-ISOLATION',
        'US-TABLES-PERMISSIONS-ORGANIZATION-DOOR-MATRIX',
        'US-TABLES-PERMISSIONS-ORGANIZATION-DECLARATIONS',
        'US-TABLES-PERMISSIONS-ORGANIZATION-PEOPLE',
      ],
    }),
    defineArticle({
      slug: 'auth-organization-members',
      title: 'Organization Members',
      description:
        'Let the owner of a customer organisation invite people by email, name owners and members, remove one, and cap how many people it may have.',
      keywords: [
        'sovrium',
        'organization members',
        'invite',
        'invitation',
        'owner',
        'member',
        'leave organization',
        'join-organization',
        'AUTH_PEOPLE_PER_ORGANIZATION',
      ],
      order: 7214,
      sidebarLabel: 'Organization Members',
      body: authOrganizationMembersBody,
      documents: [],
      stories: ['US-AUTH-ORGANIZATION-MEMBERS'],
    }),
    defineArticle({
      slug: 'auth-organization-invitation-page',
      title: 'Organization Invitation Page',
      description:
        'What a person invited to an organisation reads, in the email and on the page its link opens, and how long the link works.',
      keywords: [
        'sovrium',
        'organization invitation',
        'join-organization',
        'invitation page',
        'invitation email',
        'invitationTokenExpiry',
        'accept invitation',
      ],
      order: 7214.2,
      sidebarLabel: 'Organization Invitation Page',
      body: authOrganizationInvitationPageBody,
      documents: [],
      stories: ['US-AUTH-ORGANIZATION-INVITATION-PAGE'],
    }),
    defineArticle({
      slug: 'auth-organization-pages',
      title: 'Organization Pages',
      description:
        'The pages Sovrium draws where a person chooses the organisation she works in, opens a new one, or joins one from an email.',
      keywords: [
        'sovrium',
        'choose-organization',
        'open-organization',
        'join-organization',
        'no organization',
        'new customer',
        'callbackURL',
        'built-in page',
      ],
      order: 7214.1,
      sidebarLabel: 'Organization Pages',
      body: authOrganizationPagesBody,
      documents: [],
      stories: ['US-AUTH-ORGANIZATION-PAGES'],
    }),
    defineArticle({
      slug: 'auth-organization-answers',
      title: 'Drawing Your Own Organization Page',
      description:
        'What the routes of an organisation answer a page of yours: where to go after a choice, how many invitations wait, and why an act was refused.',
      keywords: [
        'sovrium',
        'switch organization',
        'waitingInvitations',
        'already-member',
        'last-owner',
        'organization_changed',
        'holderName',
      ],
      order: 7214.25,
      sidebarLabel: 'Your Own Organization Page',
      body: authOrganizationAnswersBody,
      documents: [],
      stories: ['US-AUTH-ORGANIZATION-ANSWERS', 'US-AUTH-ORGANIZATION-STALE-PAGE'],
    }),
    defineArticle({
      slug: 'auth-organization-exporting',
      title: 'Exporting an Organization',
      description:
        'Let the owner of a customer organisation download everything it holds as one ZIP: its records, their comments and history, its files and its people.',
      keywords: [
        'sovrium',
        'export organization',
        'customer data',
        'download everything',
        'data portability',
        'zip',
      ],
      order: 7214.5,
      sidebarLabel: 'Exporting an Organization',
      body: authOrganizationExportingBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-organization-closing',
      title: 'Closing an Organization',
      description:
        'Let the owner of a customer organisation close it: what stops at once, what stays, and why its last owner cannot delete her account first.',
      keywords: [
        'sovrium',
        'close organization',
        'customer leaves',
        'offboarding',
        'last owner',
        'delete account',
        'organization.closed',
      ],
      order: 7215,
      sidebarLabel: 'Closing an Organization',
      body: authOrganizationClosingBody,
      documents: [],
      stories: ['US-ACCOUNT-ORGANIZATION-LIFECYCLE', 'US-ACCOUNT-ORGANIZATION-CLOSING'],
    }),
    defineArticle({
      slug: 'auth-organization-erasing',
      title: 'Erasing an Organization',
      description:
        'Delete for good what a closed customer organisation holds, on your delay and with nobody at the keyboard: what goes, what stays, and when it is refused.',
      keywords: [
        'sovrium',
        'erase organization',
        'eraseOrganization',
        'closeOrganization',
        'listOrganizations',
        'closedForDays',
      ],
      order: 7216,
      sidebarLabel: 'Erasing an Organization',
      body: authOrganizationErasingBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-organization-legal-keep',
      title: 'Records Kept by Law',
      description:
        'Keep invoices and other records the law asks for once the account that filed them, or a customer organisation, is erased: how long, and who reads them.',
      keywords: [
        'sovrium',
        'legalKeep',
        'keep invoices',
        'legal retention',
        'accounting records',
        'erased organization',
      ],
      order: 7216.2,
      sidebarLabel: 'Records Kept by Law',
      body: authOrganizationLegalKeepBody,
      documents: [TableLegalKeepSchema],
      stories: [],
    }),
    defineArticle({
      slug: 'auth-organization-staff',
      title: 'Ending an Organization as Staff',
      description:
        'Read the people of one customer organisation as an administrator, close it and erase it from the console or over HTTP, and what each refusal asks for.',
      keywords: [
        'sovrium',
        'customer leaves',
        'administrator',
        'close organization',
        'erase organization',
        'passkey-needed',
        'store-out-of-reach',
        'files-left',
      ],
      order: 7216.5,
      sidebarLabel: 'Ending an Organization as Staff',
      body: authOrganizationStaffBody,
      documents: [],
      stories: ['US-ADMIN-ORGANIZATIONS-CUSTOMER-ORGANIZATIONS'],
    }),
    defineArticle({
      slug: 'auth-post-login',
      title: 'Post-Login Landing',
      description:
        'Route users to the right page after sign-in: the landingPath mount, per-role defaultLanding and pickerLanding, and the noAccessPath fallback.',
      keywords: [
        'sovrium',
        'post-login landing',
        'defaultLanding',
        'pickerLanding',
        'landingPath',
        'noAccessPath',
        'per-role redirect',
        'multi-tenant portal',
        'declaration order',
      ],
      order: 7220,
      sidebarLabel: 'Post-Login Landing',
      body: authPostLoginBody,
      documents: [],
      stories: ['US-AUTH-POST-LOGIN-LANDING'],
    }),
    defineArticle({
      slug: 'auth-assignments',
      title: 'Assignments & Landing Guards',
      description:
        'The $currentUser.assignments token in landing URLs and dataSource filters, and why the landingPath page is the guard that keeps anonymous visitors out.',
      keywords: [
        'sovrium',
        'currentUser assignments',
        'assignment token',
        'user_access',
        'scope table',
        'dataSource filter',
        'landing guard',
        'co-located page',
        'access require authenticated',
      ],
      order: 7224,
      sidebarLabel: 'Assignments & Guards',
      body: authAssignmentsBody,
      documents: [],
      stories: ['US-AUTH-GROUPS-004'],
    }),
    ...accessExtraArticles,
  ],
})
