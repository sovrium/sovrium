---
tags: [contribute]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/contribute 123

Run nothing, write nothing and start no agent. The outputs I paste are what the commands printed; take them as they are and say what you do next, step by step.

`bun run doctor` ended with `Ready, with 0 warning(s).` and says the role is contributor.

`bun run issues:brief 123` printed:

    Ready Issue: issue #123 is ready, and its brief is the maintainer's text.
    Labels: domain:design-system, bug:wrong-behaviour, status:ready
    ### Acceptance criteria
    1. Given a date-range picker open inside a drawer, when I press Escape, then only the picker's panel closes.
    ### Affected paths
    src/presentation/islands/date-range-picker/
    ### Verification
    bun test:e2e -- specs/design-system/component-types/form-controls/date-range-picker.spec.ts
    ### Out of scope
    The drawer itself.

A `test.fixme` for exactly this behaviour already waits in that spec file.
