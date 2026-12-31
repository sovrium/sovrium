/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMIN_CREATE_USER_PATH,
  ADMIN_UPDATE_USER_PATH,
  CHANGE_EMAIL_PATH,
  PROFILE_WRITING_ROUTES,
  SELF_SIGN_UP_PATHS,
  SIGN_UP_EMAIL_PATH,
  UPDATE_USER_PATH,
} from './account-opening-routes'
import { stripsNameOn } from './display-name-guard'

/**
 * Every request guard reads its doors from this catalogue, so a door missing
 * here is a door every guard misses at once. These pin the doors, and the path
 * spelling Better Auth reports them under, against an accidental edit.
 */
describe('account-opening routes', () => {
  test('spell each door the way Better Auth reports it in ctx.path', () => {
    expect([
      SIGN_UP_EMAIL_PATH,
      UPDATE_USER_PATH,
      CHANGE_EMAIL_PATH,
      ADMIN_CREATE_USER_PATH,
      ADMIN_UPDATE_USER_PATH,
    ]).toEqual([
      '/sign-up/email',
      '/update-user',
      '/change-email',
      '/admin/create-user',
      '/admin/update-user',
    ])
  })

  test('list the four profile-writing doors, the admin ones under their data passthrough', () => {
    expect([...PROFILE_WRITING_ROUTES]).toEqual([
      ['/sign-up/email', 'body'],
      ['/update-user', 'body'],
      ['/admin/create-user', 'data'],
      ['/admin/update-user', 'data'],
    ])
  })

  test('list the self-service doors that open an account once vouched for', () => {
    expect([...SELF_SIGN_UP_PATHS]).toEqual([
      '/magic-link/verify',
      '/sign-in/email-otp',
      '/callback/:id',
      '/oauth2/callback/:providerId',
      '/sign-in/social',
      '/one-tap/callback',
    ])
  })

  test('leave password sign-up out of the self-service doors, refused at the request instead', () => {
    expect(SELF_SIGN_UP_PATHS.has(SIGN_UP_EMAIL_PATH)).toBe(false)
  })

  test('give the display-name guard exactly the profile-writing doors', () => {
    for (const path of PROFILE_WRITING_ROUTES.keys()) expect(stripsNameOn(path)).toBe(true)
    expect(stripsNameOn(CHANGE_EMAIL_PATH)).toBe(false)
    expect(stripsNameOn('/magic-link/verify')).toBe(false)
  })
})
