/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys an author writes words under. `island-props-text-keys.test.ts` walks
 * the component schema for every key holding free text and asks for each here,
 * or among those it lists as holding something else.
 */

/** The keys of a question an action asks before it runs. */
export const CONFIRMATION_KEYS: ReadonlySet<string> = new Set(['confirm', 'confirmMessage'])

/**
 * The keys whose string is a sentence, a title, a label or a channel of the
 * author's: through a view it names a field only where it holds a `$record.`
 * reference to one, never by being spelled like it.
 */
export const AUTHOR_TEXT_KEYS: ReadonlySet<string> = new Set([
  ...CONFIRMATION_KEYS,
  'title',
  'label',
  'content',
  'text',
  'description',
  'placeholder',
  'children',
  'header',
  'footer',
  'publishes',
  'bindTo',
  'channel',
  // What a part is called, and says.
  'alt',
  'author',
  'badge',
  'body',
  'caption',
  'currentLabel',
  'descriptionWithoutMail',
  'detail',
  'fieldDescription',
  'fieldError',
  'fieldLabel',
  'fieldTitle',
  'initials',
  'kbd',
  'labelTemplate',
  'landmark',
  'legend',
  'otherLabel',
  'output',
  'prefix',
  'prompt',
  'separator',
  'shortcut',
  'statement',
  'status',
  'steps',
  'subtitle',
  'suffix',
  'tableHeaders',
  'tableRows',
  'term',
  'terminalLabel',
  'tooltipContent',
  // What a control says.
  'actionLabel',
  'cancelLabel',
  'collapseLabel',
  'confirmLabel',
  'confirmText',
  'copiedLabel',
  'copyLabel',
  'disabledReason',
  'expandLabel',
  'finishLabel',
  'grantLabel',
  'markAllLabel',
  'matchValue',
  'nextLabel',
  'offlineLabel',
  'onlineLabel',
  'pendingLabel',
  'previousLabel',
  'refuseLabel',
  'retryLabel',
  'saveLabel',
  'searchPlaceholder',
  'skipLabel',
  'submitLabel',
  'triggerLabel',
  // What is said of a state, an answer, or nothing to show.
  'deniedText',
  'empty',
  'emptyColumnMessage',
  'emptyDescription',
  'emptyLabel',
  'emptyMessage',
  'emptyText',
  'emptyTitle',
  'errorLabel',
  'errors',
  'grantedText',
  'loadingLabel',
  'loadingMessage',
  'message',
  'noMatchMessage',
  'noScriptText',
  'signalText',
  // The plural forms of a counted label.
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
])

/** The keys whose object holds the author's own words as its strings, whatever keys them. */
export const AUTHOR_TEXT_MAP_KEYS: ReadonlySet<string> = new Set([
  'keyLabels',
  'kindLabels',
  'labels',
  'slots',
  'valueLabels',
])
