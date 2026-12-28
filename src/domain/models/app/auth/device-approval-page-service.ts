/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Auth } from './auth'

/**
 * The page where a person approves the sign-in of a program: the address the
 * command line prints and opens. An app that declares a page of its own at this
 * path keeps it, with the same parameter.
 */
export const DEVICE_APPROVAL_PAGE = '/device'

/** The parameter of the page's address holding the code the program shows. */
export const DEVICE_CODE_PARAM = 'user_code'

/** The address of the page, for the request `userCode` names or for none. */
export const deviceApprovalPath = (userCode: string | undefined): string =>
  userCode === undefined
    ? DEVICE_APPROVAL_PAGE
    : `${DEVICE_APPROVAL_PAGE}?${new URLSearchParams({ [DEVICE_CODE_PARAM]: userCode }).toString()}`

/**
 * Why an approval is refused for the organisation it names, as the routes say
 * it. Where she stands changed since the page was drawn, so the page is asked
 * again rather than the refusal read out.
 */
export const DEVICE_ORGANIZATION_REFUSALS = {
  'no-organizations': 'This app serves no organisations: leave organization out',
  'unnamed-organization': 'Name the organization it works in: you belong to several',
  'unknown-organization': 'Organization not found',
} as const

/**
 * The code as a person reads it, in two halves (`WDJB-MJHT`): on the page and in
 * her terminal alike, so that she compares like with like. Addresses and the API
 * keep it whole; a code typed with its dash is read all the same.
 */
export const deviceCodeInHalves = (userCode: string): string => {
  const half = Math.floor(userCode.length / 2)
  return `${userCode.slice(0, half)}-${userCode.slice(half)}`
}

/** The part of an app these readings need. */
interface DeviceApprovalAppLike {
  readonly auth?: Pick<Auth, 'deviceAuthorization' | 'apiKeys'> | undefined
  readonly pages?: ReadonlyArray<{ readonly path: unknown }> | undefined
}

/**
 * Whether the engine draws the page: programs sign their people in to the app,
 * and it declares no page of its own at the path.
 */
export const drawsDeviceApproval = ({ auth, pages }: DeviceApprovalAppLike): boolean =>
  auth?.deviceAuthorization === true &&
  auth.apiKeys === true &&
  pages?.some(({ path }) => path === DEVICE_APPROVAL_PAGE) !== true
