/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AuthAddToGroupActionSchema } from './add-to-group'
import { AuthAssignRoleActionSchema } from './assign-role'
import { AuthActionSchema } from './auth-action'
import { AuthBanUserActionSchema } from './ban-user'
import { AuthCloseOrganizationActionSchema } from './close-organization'
import { AuthCreateUserActionSchema } from './create-user'
import { AuthDeleteOAuthClientActionSchema } from './delete-oauth-client'
import { AuthEraseOrganizationActionSchema } from './erase-organization'
import { AuthGrantAccessActionSchema } from './grant-access'
import { AuthInviteUserActionSchema } from './invite-user'
import { AuthListGranteesActionSchema } from './list-grantees'
import { AuthListOrganizationsActionSchema } from './list-organizations'
import { AuthRegisterOAuthClientActionSchema } from './register-oauth-client'
import { AuthRemoveFromGroupActionSchema } from './remove-from-group'
import { AuthRevokeAccessActionSchema } from './revoke-access'
import { AuthRotateOAuthClientSecretActionSchema } from './rotate-oauth-client-secret'
import { AuthUnbanUserActionSchema } from './unban-user'

describe('AuthActionSchema', () => {
  test('should union exactly the declared auth operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = AuthActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(16)
    expect(arms[0]).toBe(AuthCreateUserActionSchema.ast)
    expect(arms[1]).toBe(AuthAssignRoleActionSchema.ast)
    expect(arms[2]).toBe(AuthBanUserActionSchema.ast)
    expect(arms[3]).toBe(AuthUnbanUserActionSchema.ast)
    expect(arms[4]).toBe(AuthAddToGroupActionSchema.ast)
    expect(arms[5]).toBe(AuthRemoveFromGroupActionSchema.ast)
    expect(arms[6]).toBe(AuthRegisterOAuthClientActionSchema.ast)
    expect(arms[7]).toBe(AuthRotateOAuthClientSecretActionSchema.ast)
    expect(arms[8]).toBe(AuthDeleteOAuthClientActionSchema.ast)
    expect(arms[9]).toBe(AuthGrantAccessActionSchema.ast)
    expect(arms[10]).toBe(AuthRevokeAccessActionSchema.ast)
    expect(arms[11]).toBe(AuthListGranteesActionSchema.ast)
    expect(arms[12]).toBe(AuthInviteUserActionSchema.ast)
    expect(arms[13]).toBe(AuthListOrganizationsActionSchema.ast)
    expect(arms[14]).toBe(AuthCloseOrganizationActionSchema.ast)
    expect(arms[15]).toBe(AuthEraseOrganizationActionSchema.ast)
  })
})
