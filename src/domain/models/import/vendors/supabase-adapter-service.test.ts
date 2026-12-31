/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { IMPORT_ATTACHMENT_INDEX } from '../snapshot-manifest'
import { RETOOL_SCHEMA_PATHS, retoolRowsPath } from './retool-database-adapter-service'
import {
  AUTH_USERS_SOURCE_TYPE,
  SUPABASE_PATHS,
  adaptSupabaseSnapshot,
} from './supabase-adapter-service'

const MAYA = '7b1c6a52-1f0e-4f43-9a51-2a3f6d0e8c11'
const GONE = '5a5a5a5a-0000-4000-8000-00000000a003'
const ASSET = `assets/${'a'.repeat(64)}.png`

const column = (name: string, position: number, dataType: string, udt: string) => ({
  table_schema: 'public',
  table_name: 'tasks',
  column_name: name,
  ordinal_position: position,
  is_nullable: 'NO',
  data_type: dataType,
  udt_name: udt,
})

const constraint = (name: string, type: string) => ({
  constraint_schema: 'public',
  constraint_name: name,
  table_schema: 'public',
  table_name: 'tasks',
  constraint_type: type,
})

const key = (name: string, columnName: string) => ({
  constraint_schema: 'public',
  constraint_name: name,
  table_schema: 'public',
  table_name: 'tasks',
  column_name: columnName,
  ordinal_position: 1,
})

/** A snapshot of one `tasks` table, its users, its policies and one bucket. */
const SNAPSHOT: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  [
    RETOOL_SCHEMA_PATHS.columns,
    [
      column('id', 1, 'uuid', 'uuid'),
      column('title', 2, 'text', 'text'),
      column('status', 3, 'USER-DEFINED', 'task_status'),
      column('owner_id', 4, 'uuid', 'uuid'),
    ],
  ],
  [
    RETOOL_SCHEMA_PATHS.tableConstraints,
    [constraint('tasks_pkey', 'PRIMARY KEY'), constraint('tasks_owner_id_fkey', 'FOREIGN KEY')],
  ],
  [
    RETOOL_SCHEMA_PATHS.keyColumnUsage,
    [key('tasks_pkey', 'id'), key('tasks_owner_id_fkey', 'owner_id')],
  ],
  [
    RETOOL_SCHEMA_PATHS.constraintColumnUsage,
    [
      {
        constraint_schema: 'public',
        constraint_name: 'tasks_owner_id_fkey',
        table_schema: 'auth',
        table_name: 'users',
        column_name: 'id',
      },
    ],
  ],
  [
    SUPABASE_PATHS.enums,
    [
      { name: 'task_status', label: 'done', position: 3 },
      { name: 'task_status', label: 'todo', position: 1 },
      { name: 'task_status', label: 'doing', position: 2 },
    ],
  ],
  [SUPABASE_PATHS.authReferences, [{ table: 'tasks', column: 'owner_id' }]],
  [
    retoolRowsPath(0, 1),
    {
      rows: [
        { id: 't1', title: 'Draft the hero copy', status: 'doing', owner_id: MAYA },
        { id: 't2', title: 'Old task', status: 'done', owner_id: GONE },
      ],
    },
  ],
  [SUPABASE_PATHS.rls, [{ table: 'tasks', enabled: true }]],
  [
    SUPABASE_PATHS.policies,
    [
      {
        tablename: 'tasks',
        policyname: 'Owners read',
        permissive: 'PERMISSIVE',
        roles: ['authenticated'],
        cmd: 'SELECT',
        qual: '(( SELECT auth.uid() AS uid) = owner_id)',
        with_check: null,
      },
      {
        tablename: 'tasks',
        policyname: 'Never deleted',
        permissive: 'RESTRICTIVE',
        roles: '{authenticated,anon}',
        cmd: 'DELETE',
        qual: 'false',
        with_check: null,
      },
    ],
  ],
  [
    SUPABASE_PATHS.authUsers,
    [
      {
        id: MAYA,
        email: 'maya@tasks.example',
        raw_user_meta_data: { full_name: 'Maya Chen', name: 'maya' },
        email_confirmed_at: '2026-03-02T09:00:00Z',
        invited_at: null,
        is_anonymous: false,
        deleted_at: null,
      },
      {
        id: 'n',
        email: 'nora@tasks.example',
        raw_user_meta_data: {},
        email_confirmed_at: null,
        invited_at: '2026-04-01T12:00:00Z',
        is_anonymous: false,
        deleted_at: null,
      },
      { id: 'a', email: null, is_anonymous: true, deleted_at: null },
      { id: 'p', email: null, phone: '+33639985678', is_anonymous: false, deleted_at: null },
      {
        id: GONE,
        email: 'gone@tasks.example',
        email_confirmed_at: '2026-02-01T00:00:00Z',
        is_anonymous: false,
        deleted_at: '2026-06-01T00:00:00Z',
      },
    ],
  ],
  [
    SUPABASE_PATHS.buckets,
    [
      {
        id: 'avatars',
        name: 'avatars',
        public: true,
        file_size_limit: 2_097_152,
        allowed_mime_types: ['image/png'],
      },
    ],
  ],
  [
    SUPABASE_PATHS.objects,
    [
      {
        bucket_id: 'avatars',
        name: 'maya/face.png',
        metadata: { size: 38, mimetype: 'image/png' },
      },
      { bucket_id: 'avatars', name: 'leo/face.png', metadata: null },
    ],
  ],
  [SUPABASE_PATHS.storagePolicies, [{ policyname: 'Avatar owners upload' }]],
  [
    IMPORT_ATTACHMENT_INDEX,
    [{ source: 'avatars/maya/face.png', filename: 'face.png', asset: ASSET }],
  ],
])

describe('adaptSupabaseSnapshot', () => {
  const { base, storagePolicies } = adaptSupabaseSnapshot(SNAPSHOT)
  const [tasks] = base.tables

  test('names the base as Supabase', () => {
    expect(base).toMatchObject({ tool: 'supabase', sourceId: 'supabase', name: 'Supabase' })
  })

  test('a key to auth.users is an owner column, not a link', () => {
    const owner = tasks?.fields.find((field) => field.name === 'owner_id')
    expect(owner?.sourceType).toBe(AUTH_USERS_SOURCE_TYPE)
    expect(owner?.options?.['linkedTableId']).toBeUndefined()
  })

  test('an owner cell names the imported account by email, and is left empty for one not imported', () => {
    const [first, second] = tasks?.records ?? []
    expect(first?.values['owner_id']).toEqual({ kind: 'user', email: 'maya@tasks.example' })
    expect(second?.values['owner_id']).toBeUndefined()
  })

  test('an enum column keeps its labels in their declared order', () => {
    const status = tasks?.fields.find((field) => field.name === 'status')
    expect(status?.sourceType).toBe('enum')
    expect(status?.options?.['options']).toEqual([
      { name: 'todo' },
      { name: 'doing' },
      { name: 'done' },
    ])
  })

  test('keeps the row-level security and its policies verbatim, roles as a list', () => {
    expect(tasks?.rowSecurity?.enabled).toBe(true)
    expect(tasks?.rowSecurity?.policies).toEqual([
      {
        name: 'Owners read',
        permissive: true,
        roles: ['authenticated'],
        command: 'SELECT',
        using: '(( SELECT auth.uid() AS uid) = owner_id)',
      },
      {
        name: 'Never deleted',
        permissive: false,
        roles: ['authenticated', 'anon'],
        command: 'DELETE',
        using: 'false',
      },
    ])
  })

  test('users with an email become accounts, confirmed ones unclaimed and invited ones invited', () => {
    expect(base.users).toEqual([
      { email: 'maya@tasks.example', name: 'Maya Chen', state: 'unclaimed' },
      { email: 'nora@tasks.example', name: 'nora', state: 'invited' },
    ])
  })

  test('anonymous, phone-only and deleted users are counted by reason', () => {
    expect(base.skippedUsers).toEqual([
      { reason: 'anonymous', count: 1 },
      { reason: 'deleted', count: 1 },
      { reason: 'no-email', count: 1 },
    ])
  })

  test('buckets keep their settings, and each object where its bytes sit', () => {
    expect(base.buckets).toEqual([
      {
        sourceId: 'avatars',
        name: 'avatars',
        public: true,
        maxFileSize: 2_097_152,
        allowedMimeTypes: ['image/png'],
        objects: [
          { path: 'leo/face.png' },
          { path: 'maya/face.png', asset: ASSET, mimeType: 'image/png', size: 38 },
        ],
      },
    ])
    expect(storagePolicies).toEqual(['Avatar owners upload'])
  })

  test('a snapshot that read no bucket has no buckets', () => {
    const withoutBuckets = new Map(
      [...SNAPSHOT].filter(([path]) => !path.startsWith('raw/storage/'))
    )
    const read = adaptSupabaseSnapshot(withoutBuckets)
    expect(read.base.buckets).toBeUndefined()
    expect(read.storagePolicies).toBeUndefined()
  })
})
