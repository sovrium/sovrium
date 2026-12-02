/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The attributes a page's inline runtimes leave on the node they wired, so a
 * second run of the same script binds nothing twice. Each runtime reads its own
 * name from here, and the tabs island reads the whole list: it redraws the tab
 * open on arrival from a copy of the server markup taken AFTER those scripts
 * ran, so the copy carries every mark while the listeners stayed on the nodes it
 * replaced. A mark added to a runtime but missing from this list leaves that
 * control dead in the first tab panel.
 */
export const FORM_RUNTIME_MARK = 'data-form-runtime'
/** Set on a form's config script once the form runtime has read it, so it is read once. */
export const FORM_CONFIG_READ_MARK = 'data-form-config-read'
/**
 * The controls the form runtime wires one by one inside a form it binds. They
 * are cleared with the form's own mark: a form bound afresh in a tab panel
 * re-wires only the controls that carry no mark.
 */
export const FORM_FILE_INPUT_MARK = 'data-form-file-bound'
export const FORM_AUDIO_RECORDER_MARK = 'data-audio-bound'
export const FORM_PLACE_BUTTON_MARK = 'data-place-bound'
export const FORM_REPEAT_GROUP_MARK = 'data-repeat-bound'
export const FORM_TIMER_MARK = 'data-timer-bound'
export const FAVORITES_READY_MARK = 'data-favorites-ready'
export const REORDERABLE_READY_MARK = 'data-reorderable-ready'
export const COMMENTS_FORM_READY_MARK = 'data-comments-form-ready'
export const TOC_SPY_READY_MARK = 'data-toc-spy-ready'
export const COPY_READY_MARK = 'data-copy-ready'
export const PLACED_TOAST_READY_MARK = 'data-placed-toast-ready'
export const SIDEBAR_SHELL_READY_MARK = 'data-sidebar-shell-ready'

export const RUNTIME_READY_MARKS: readonly string[] = [
  FORM_RUNTIME_MARK,
  FORM_CONFIG_READ_MARK,
  FORM_FILE_INPUT_MARK,
  FORM_AUDIO_RECORDER_MARK,
  FORM_PLACE_BUTTON_MARK,
  FORM_REPEAT_GROUP_MARK,
  FORM_TIMER_MARK,
  FAVORITES_READY_MARK,
  REORDERABLE_READY_MARK,
  COMMENTS_FORM_READY_MARK,
  TOC_SPY_READY_MARK,
  COPY_READY_MARK,
  PLACED_TOAST_READY_MARK,
  SIDEBAR_SHELL_READY_MARK,
]
