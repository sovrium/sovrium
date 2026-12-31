/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasCommentPermissionForRoles,
  hasOperationPermission,
  hasReadCommentsPermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { declaresCommentReaders, readsComments } from './comment-readers-service'

const deals = {
  name: 'deals',
  permissions: {
    read: ['admin', 'member', 'viewer'],
    comment: ['admin', 'member'],
    readComments: ['admin', 'member', 'group:sales'],
  },
}
const notes = { name: 'notes', permissions: { read: ['admin', 'member', 'viewer'] } }
const app = { auth: {}, tables: [deals, notes] }

describe('declaresCommentReaders', () => {
  test('is true only for a table naming its comment readers', () => {
    expect(declaresCommentReaders(deals, app)).toBe(true)
    expect(declaresCommentReaders(notes, app)).toBe(false)
  })

  test('follows an inherited permissions block', () => {
    const child = { name: 'deal_lines', permissions: { inherit: 'deals' } }
    expect(declaresCommentReaders(child, { auth: {}, tables: [deals, child] })).toBe(true)
  })
})

describe('hasReadCommentsPermissionForRoles', () => {
  test('admits every reader of the record when the table declares none', () => {
    expect(hasReadCommentsPermissionForRoles(notes, ['viewer'], app)).toBe(true)
  })

  test('admits a named role and refuses a reader it leaves out', () => {
    expect(hasReadCommentsPermissionForRoles(deals, ['member'], app)).toBe(true)
    expect(hasReadCommentsPermissionForRoles(deals, ['viewer'], app)).toBe(false)
  })

  test('admits an admin, and a reader through a named group', () => {
    expect(hasReadCommentsPermissionForRoles(deals, ['admin'], app)).toBe(true)
    expect(hasReadCommentsPermissionForRoles(deals, ['viewer', 'group:sales'], app)).toBe(true)
  })

  test('refuses a table it does not know', () => {
    expect(hasReadCommentsPermissionForRoles(undefined, ['admin'], app)).toBe(false)
  })
})

describe('readsComments', () => {
  test('asks the table read grant first, then the comment readers', () => {
    expect(readsComments(deals, ['member'], app)).toBe(true)
    expect(readsComments(deals, ['viewer'], app)).toBe(false)
    expect(readsComments(notes, ['viewer'], app)).toBe(true)
    expect(readsComments(notes, ['outsider'], app)).toBe(false)
  })
})

describe('the comment grant is bounded by the comment readers', () => {
  const board = {
    name: 'board',
    permissions: { read: ['admin', 'member', 'viewer'], readComments: ['admin', 'member'] },
    comments: {},
  }
  const lines = { name: 'board_lines', permissions: { inherit: 'board' }, comments: {} }
  const scope = { auth: {}, tables: [board, lines] }

  test('an undeclared comment grant lets a reader outside readComments neither read nor post', () => {
    expect(readsComments(board, ['viewer'], scope)).toBe(false)
    expect(hasCommentPermissionForRoles(board, ['viewer'], scope)).toBe(false)
    expect(hasCommentPermissionForRoles(board, ['member'], scope)).toBe(true)
  })

  test('the same holds through inherit', () => {
    expect(readsComments(lines, ['viewer'], scope)).toBe(false)
    expect(hasCommentPermissionForRoles(lines, ['viewer'], scope)).toBe(false)
    expect(hasCommentPermissionForRoles(lines, ['member'], scope)).toBe(true)
  })

  test('a sharer outside readComments holds no comment operation, whatever comment names', () => {
    const named = { ...board, permissions: { ...board.permissions, comment: ['viewer'] } }
    const caller = { role: 'viewer', groups: [] }
    expect(hasOperationPermission('comment', named, caller, { auth: {}, tables: [named] })).toBe(
      false
    )
    expect(hasOperationPermission('comment', board, caller, scope)).toBe(false)
  })

  test('a table naming no comment readers keeps its released comment rule', () => {
    const open = { name: 'open', permissions: { read: ['member', 'viewer'] }, comments: {} }
    expect(hasCommentPermissionForRoles(open, ['viewer'], { auth: {}, tables: [open] })).toBe(true)
  })
})
