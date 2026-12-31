# Components That Depend on the App's Setup

> Show a component only when the app declares something (`declares`) or when this deployment can run AI or send email (`runtime`), and an alternative otherwise.

Use when the person asks: "show the assistant only if AI is set up", "show a command box when there is no AI", "say there are no automations yet", "hide the email button when email isn't configured".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents: [{ name: assistant, role: member, systemPrompt: Answer questions about bookings. }]
pages:
  - name: assist
    path: /assist
    components:
      - { type: ai-chat, agent: assistant, visibility: { runtime: ai } } # a model is reachable here
      - { type: command, visibility: { unlessRuntime: ai } }
      - type: text
        content: This app declares no automations yet
        visibility: { unlessDeclares: automations }
```

## Constraints

- `declares` and `unlessDeclares` ask what the app declares, with the vocabulary of a page's `requires` (**Pages Behind a Capability**).
- `runtime` and `unlessRuntime` ask what this deployment can run: `ai` or `email`.
- `auth.signUp` holds only with `allowSignUp: true`. `auth.passwordReset` holds when a page draws the reset form. `auth.scopeTables`, on a component bound to a table, holds only when that table is scoped.
- Every app has the built-in System Agent, so `runtime: ai` replaces `declares: agents` for an assistant.
- `runtime` never decides whether a page exists; a page's `requires` does.
- Refused at startup: a value outside the vocabulary, or outside `ai` and `email`.
- Refused at startup: the same capability in both halves of a pair, which could never render.

## Prove it live

With no model reachable, `/assist` shows the command box and no chat; once AI is configured, the chat replaces it.
