/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The component-type rules the schema cannot hold, gathered behind ONE entry
 * so the decode boundary (`decodeAppConfigObject` → `runSemanticChecks`) calls
 * one function for all of them: what a restricted container may hold, what a
 * `label` may name, how a list nests, what an image `attachment` must carry, what a
 * `questionnaire` submits through, which field a choice control's
 * `optionsFrom` may name, which form a grid's answer columns come from, that a grid starts with a
 * column drawn, that a table-bound form draws a text control over text, and
 * that a range slider runs low to high and publishes both ends.
 * Each rule keeps its own module and its own test;
 * this file only orders them. Pure: no I/O.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  inlineSvgLiteralViolations,
  inlineSvgSourceViolations,
} from '../../component-rule-validation'
import { validateComponentChildren } from './component-children-validation'
import { validateAttachmentMedia } from './content/attachment-validation'
import { validateTableFormControls } from './data/form/table-control-validation'
import { validateQuestionnaires } from './data/questionnaire-validation'
import { validateColumnVisibility } from './data/table/column-visibility-validation'
import { validateFormColumnSources } from './data/table/columns-from-form-validation'
import { validateDayCalendarDefaults } from './form-controls/day-calendar-validation'
import { validateLabelTargets } from './form-controls/label-for-validation'
import { validateSelectOptionsFrom } from './form-controls/select-options-from-validation'
import { validateRangeSliders } from './form-controls/slider-validation'
import { validateIconButtons } from './interactive/button-size-validation'
import { validateListNesting } from './layout/list-nesting-validation'

/**
 * Every component-type rule the config breaks, as finished messages.
 *
 * @param config - The parsed config object, before or after decoding.
 */
export const validateComponentSemantics = (config: unknown): readonly string[] => [
  ...validateComponentChildren(config),
  ...validateListNesting(config),
  ...validateLabelTargets(config),
  ...validateAttachmentMedia(config),
  ...validateQuestionnaires(config),
  ...validateFormColumnSources(config),
  ...validateColumnVisibility(config),
  ...validateDayCalendarDefaults(config),
  ...validateRangeSliders(config),
  ...validateIconButtons(config),
  ...validateSelectOptionsFrom(config),
  ...validateTableFormControls(config),
  ...inlineSvgLiteralViolations(config),
  // A page's own nodes are checked with its bindings; a template's are read here.
  ...inlineSvgSourceViolations(
    objectNodes(isRecord(config) ? config['components'] : []),
    'components'
  ),
]
