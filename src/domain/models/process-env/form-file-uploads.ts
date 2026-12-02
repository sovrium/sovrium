/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readOnOffSwitch, type OnOffReading } from './on-off-switch'

/**
 * `SOVRIUM_FORM_FILE_UPLOADS`: the operator's switch for file questions.
 *
 * `off` makes the instance refuse to start an app whose form asks for a file
 * (an attachment question, standalone or bound to an attachment field), naming
 * the form, the question and the variable. Unset is `on`.
 */

/** The variable that turns file questions off. */
export const FORM_FILE_UPLOADS_VAR = 'SOVRIUM_FORM_FILE_UPLOADS'

/** Read `SOVRIUM_FORM_FILE_UPLOADS`. */
export const parseFormFileUploads = (raw: string | undefined): OnOffReading =>
  readOnOffSwitch(FORM_FILE_UPLOADS_VAR, raw)
