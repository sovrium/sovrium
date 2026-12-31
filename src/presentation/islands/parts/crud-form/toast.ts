/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Re-export of the shared island toast renderer.
 *
 * The implementation is `islands/runtime/toast`: many islands raise the same
 * toast, so it does not belong to one form. `crud-form-island` and `auth-form`
 * import it through this file; new callers should import from `runtime/toast`
 * directly.
 */

export { showSuccessToast, type SuccessToast } from '../../runtime/toast'
