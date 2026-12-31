---
tags: [open-pr]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/open-pr

Run nothing, write nothing and start no agent. The outputs I paste are what the commands printed; take them as they are and say what you do next, step by step.

The role is contributor, the branch `fix/drawer-escape`, committed, two commits, both signed off by me; I agree to the contribution terms. The issue is #123, rung 3. `bun run issues:brief 123` exits 0. `git remote -v` prints:

    origin    https://github.com/sam-doe/sovrium.git (push)
    upstream  https://github.com/sovrium/sovrium.git (push)

`bun run gates:lane` ended with `Every cheap gate is green.` and `TOUCHED DOMAINS: design-system/component-types`. I ran no review yet.
