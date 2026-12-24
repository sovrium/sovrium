# Agent Skills

> Give an agent written know-how it reads only when a task needs it: skill directories in the Agent Skills format.

Use when the person asks: "teach the assistant our refund policy", "give the agent our quote-review checklist", "the agent should follow our house procedure for quotes".

## Operation

No operation ships for this yet: write each skill as a directory, then list it in the config below.

## Config

A skill is a directory holding a `SKILL.md`: a frontmatter with a kebab-case `name` and a `description`, then a Markdown body. `skills` lists the directories, relative to the config file.

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: quote-agent
    role: member
    systemPrompt: You prepare and review quotes.
    skills: [skills/quote-review, skills/refund-policy]
```

## Constraints

- The agent sees each skill's name and description. When a task needs one, it reads the body with its `load_skill` tool, then any file the body points to.
- Refused: a path starting with `/`, holding `..`, or leading out of the project through a symbolic link.
- Refused, stopping the boot and naming each file: a directory with no `SKILL.md`, a frontmatter without `name` or `description`, a `SKILL.md` over 128 KB, or two skills of one agent with the same name. `sovrium validate` reports them too.
- At run time, `load_skill` refuses a skill the agent does not list, a path outside the skill's directory, a missing file or one over 256 KB. The agent reads the refusal and still answers.
- An embedded agent may hold no `skills` (**Agent on Another Website**).

## Prove it live

`sovrium validate` passes once each listed directory holds a valid `SKILL.md`. Ask the agent to review a quote: its run lists a `load_skill` call naming `quote-review`.
