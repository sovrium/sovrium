# Agent Skills

> **Feature Area**: AI - Agents - Skills

## US-AI-AGENTS-SKILLS: Give an Agent Skills It Loads on Demand

**As a** developer,
**I want to** give an agent skills — written know-how it reads only when a task needs it,
**so that** an agent can follow a long procedure (our refund policy, how we review a quote) without carrying every procedure in its system prompt on every turn.

### How It Works

A skill is a directory in the app holding a `SKILL.md`, the same format as the Agent Skills the Sovrium binary itself ships: YAML frontmatter with a `name` and a `description`, a Markdown body, and optional files under `references/`. An agent lists the skills it may use.

### Configuration

`agents[].skills` is an optional array of unique strings, each a relative path to a skill directory: no leading `/`, no `..` segment, no backslash. It is part of the configuration schema, read by the skill loader and checked at boot; the built-in `load_skill` tool that hands a skill to the model is part of the agent runtime.

```text
agents:
  - name: quote-agent
    role: member
    systemPrompt: 'You prepare and review quotes.'
    skills:
      - skills/quote-review
      - skills/refund-policy
```

Disclosure is progressive, so a skill costs almost nothing until it is used:

1. **Always**: every listed skill's name and description are in the agent's context, from the first turn.
2. **When the agent uses a skill**: the agent calls the built-in `load_skill` tool with the skill's name, and receives the body of its `SKILL.md`.
3. **When the body points to a reference**: the agent calls `load_skill` with the reference's path, and receives that file.

Paths are relative to the configuration file (or to the working directory when the configuration is passed inline), never absolute and never climbing out of the app's tree. A listed skill whose directory or `SKILL.md` is missing, or whose frontmatter has no `name` or `description`, stops the boot with a message naming the file. `sovrium validate` runs the same check, in the same words, so such a config fails before it is deployed rather than when it boots ([`sovrium validate`](../../cli/commands/validate.md), CLI-COMMANDS-VALIDATE-012).

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                  | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-SKILLS-001 | Every listed skill's name and description are in the agent's first request; no skill body is                               | ✅     |
| APP-AI-AGENT-SKILLS-002 | When the agent loads a skill, the skill's body reaches the model, and the agent answers from it                            | ✅     |
| APP-AI-AGENT-SKILLS-003 | A reference file reaches the model only when the agent loads it by the path the skill's body gives                         | ✅     |
| APP-AI-AGENT-SKILLS-004 | An agent can load only its own listed skills: a load naming another agent's skill, or a path outside the skill, is refused | ✅     |
| APP-AI-AGENT-SKILLS-005 | A listed skill whose SKILL.md is missing, or has no name or description, stops the boot with a message naming the file     | ✅     |

### E2E Spec File

- `specs/ai/agents/skills.spec.ts`

### Inspiration

- Anthropic's Agent Skills: a `SKILL.md` with name and description always in context, body and references read on demand.

### Implementation References

- **Agent schema**: `src/domain/models/app/agents/agent.ts`
- **The binary's own skills, same format**: `src/skills/`
