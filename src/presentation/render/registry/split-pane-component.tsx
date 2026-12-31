/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `resizable` SSR renderer: the static split and its island marker (`split-pane-view.tsx`). */

import { SplitPane } from './split-pane-view'
import type { ComponentRenderer } from './component-dispatch-config'

/**
 * Render the static split structure, plus the hidden `data-island="resizable"`
 * marker that takes it over once hydrated.
 */
export const splitPaneComponent: ComponentRenderer = (config) => <SplitPane {...config} />
