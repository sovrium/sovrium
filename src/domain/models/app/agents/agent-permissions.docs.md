# Agent Permissions

> Who may set an agent in motion and read it back: anyone signed in, everyone, chosen roles, or nobody but automations.

Use when the person asks: "only managers can use the pricing assistant", "make the support bot public on our site", "nobody should chat with this agent, only the automation runs it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: support, level: 40 }] }
agents:
  - name: support-agent
    role: support
    systemPrompt: You are a courteous support assistant.
    permissions: { type: agent, trigger: [admin, member] }
```

<!-- sovrium:options AgentPermissionsSchema -->

| `trigger`         | Admits                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| omitted           | Any signed-in caller, and nobody else                                        |
| `authenticated`   | Any signed-in caller: the same rule, said out loud                           |
| `all`             | Everyone, anonymous callers included; the explicit opt-in for a public agent |
| `[admin, member]` | Callers holding a listed role; `admin` satisfies any role array              |
| `none`            | Nobody: the agent runs only from automation `agent` steps and its schedule   |

## Constraints

- **An agent with no grant is closed to anonymous callers.** A public agent, such as a support bot on a marketing page, needs `trigger: all`.
- The grant also covers reading the agent back: its definition, schedule, usage and pending approvals, which carry its prompts and allowlist.
- The grant does not limit what the agent then does: a viewer allowed to call an admin-role agent acts with more power than their own.
- A caller outside the grant gets `404`, never `403` or `401`, with a body naming no agent. On these routes the `404` is the permission error.
- Listing agents always needs a session, and shows only the agents the caller may call.
- `none` closes every route to everyone, admins included, except deciding its approvals (admins and the top role). It is required for an agent holding `code.runTypescript`.
- With `auth.passkeys.requireForAdmin` on, an agent holding a `computer.*` tool admits an admin only from a passkey session: **Agent Computer Tools**.
- The agent's own schedule is not a caller: restricting the grant does not stop it.
- An app declaring agents without authentication is refused at startup.
- Which of its actions wait for a person: **Agent Permissions & Approval**.

## Prove it live

As a viewer, `POST /api/agents/support-agent/chat` answers `404`; as a member, it answers.
