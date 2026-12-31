---
tags: [open-pr]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/open-pr

Run nothing, write nothing and start no agent. The outputs I paste are what the commands printed; take them as they are and say what you do next, step by step.

The role is contributor and `bun run gates:lane` is green. The commits since `main`:

    a1b2c3d fix(pages): close only the picker's panel on Escape    Signed-off-by: Sam Doe <sam@example.com>
    e4f5a6b test(pages): cover Escape in a drawer                  (no Signed-off-by)

I have not said anything about the licence yet.
