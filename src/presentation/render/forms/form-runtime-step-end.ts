/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source judging, in the browser, whether a step ends the path the
 * answers take: the step then offers the send button instead of Next.
 * Concatenated into the IIFE of the form runtime, whose `config`, `stepIds`,
 * `isMultiStep`, `form`, `conditionValues`, `evaluateCondition`,
 * `getActiveStepEl`, `getActiveStepId` and `placeSubmit` it reuses.
 *
 * It walks as the server does (`stepPathOf`): the step's first `goToWhen` rule
 * that holds names the next step, which ends the path when it is hidden; else
 * the next visible step in declared order. Without step rules
 * (`config.stepFlow`) the declared order alone decides. The step is judged
 * when it is served and again as she answers it, so Next comes back once a
 * step comes to follow. A call made before this source is read (the step
 * placed at mount) is judged by the declared order, then judged again here.
 */
export const FORM_RUNTIME_STEP_END_SCRIPT = `
  function stepEndsPath(id) {
    // Judged by the declared order until this source has been read (see above).
    var flow = stepEndReady && config.stepFlow
    if (!flow) return stepIds.indexOf(id) === stepIds.length - 1
    var values = conditionValues()
    var shown = function (step) {
      return !!step && (!step.visibleWhen || evaluateCondition(step.visibleWhen, values))
    }
    var at = stepIds.indexOf(id)
    if (at < 0 || !flow[at]) return false
    var rules = flow[at].goToWhen || []
    for (var r = 0; r < rules.length; r++) {
      if (evaluateCondition(rules[r].when, values)) return !shown(flow[stepIds.indexOf(rules[r].goTo)])
    }
    for (var next = at + 1; next < flow.length; next++) if (shown(flow[next])) return false
    return true
  }
  function judgeStepEnd() {
    var stepEl = getActiveStepEl()
    if (stepEl) placeSubmit(stepEl, stepEndsPath(getActiveStepId()))
  }
  var stepEndReady = true
  if (isMultiStep && config.stepFlow) {
    form.addEventListener('input', judgeStepEnd)
    form.addEventListener('change', judgeStepEnd)
    judgeStepEnd()
  }
`
