/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// SYSTEM · Glossary — the words and rules the running app's `glossary` declares:
// the vocabulary its owner's AI writes in, listed for an operator to read.
//
// Read-only on the same invariant as the decision register: reading the running
// configuration is observability, changing it is authoring, so the page offers no
// control that adds, edits or deletes a word. `GET /api/admin/glossary` is the
// only address the register has, in the order the configuration states it.

import dashboardGlossary from './dashboard-glossary.page.json'
import type { Page as PageConfig } from '@/domain/models/app'

export const glossaryPage = dashboardGlossary as PageConfig
