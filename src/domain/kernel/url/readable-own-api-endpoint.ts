/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { keepsEndpointPath } from './endpoint-value'
import { isOwnApiReadAddress } from './own-api-read-address'

/**
 * The server reader's rule, applied before a page element's endpoint is
 * requested on the render path: `address` is one of this app's read endpoints
 * (`isOwnApiReadAddress`) and, when the reader knows the endpoint as the page
 * declares it, keeps that template's path (`keepsEndpointPath`). An address
 * that fails is not requested; the element reads nothing.
 *
 * Its own module so the islands, which ship `isOwnApiReadAddress` and
 * `fillEndpoint` apart, never ship the two together.
 */
export const isReadableOwnApiEndpoint = (address: string, template?: string): boolean =>
  isOwnApiReadAddress(address) && (template === undefined || keepsEndpointPath(template, address))
