# The AI Chat Component

> `ai-chat`: an embedded chat panel backed by one of the app's configured agents.

Use when the person asks: "add a chat with my assistant on the page", "let people pick up an earlier conversation", "show how many tokens each answer used", "show a search box when AI is not set up".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # agents need sign-in
agents:
  - name: support-assistant
    role: member # an auth role the agent acts as
    systemPrompt: Answer questions about Riverside Studio's classes.
pages:
  - name: help
    path: /help
    components:
      - type: ai-chat
        agent: support-assistant # an entry of app.agents
        chatHeight: 480 # in pixels
        placeholder: 'Ask a question…'
        showHistory: true # reload the previous conversation
        conversations: true # a Conversations button listing past ones
        showUsage: true # "1,242 tokens" under each answer
        visibility: { runtime: ai } # only where AI can run
      - { type: command, visibility: { unlessRuntime: ai } } # shown instead
```

<!-- sovrium:options type:ai-chat -->

## Constraints on the conversation

- The agent's tools, memory and approval rules are set in `app.agents`, not here; the model is the one the operator sets in `AI_MODEL`.
- The answer streams in with its Markdown drawn. Enter sends, Shift+Enter starts a new line, and Stop ends a reply early, keeping what arrived.
- An action that needs approval waits for the reader's Approve or Deny. A decision that fails to send keeps the call waiting; Retry sends it again. A call decided in another tab closes without an error.
- Under each saved turn, **Edit** reworks a question and **Regenerate** asks for another answer. Both keep the earlier version, and a pager ("2 / 2") moves between them. A message sent after paging back carries on from the version on screen.
- `conversations: true` lists the signed-in person's conversations with this agent, newest first. Picking one carries it on; **New conversation** starts afresh.
- An answer from the agent's `knowledge` links each cited number (`[1]`) to its source, listed under the answer; hovering or focusing a number shows the passage read.
- `agent`, `placeholder`, `chatHeight`, `showHistory` and `allowAttachments` under `props` still work. Beside `type` wins when both are set. Files and voice: **AI Chat Attachments and Voice**.

## Constraints on the token count

- `showUsage: true` ends each answer with the tokens its turn used, as the provider reported them; hover it for input and output.
- Rename the lines with `sovrium.aiChat.usageTotal`, `sovrium.aiChat.usageInput` and `sovrium.aiChat.usageOutput` in `languages.translations`, keeping `{count}`.
- A provider that reports no usage shows nothing. The count is not saved: an answer shown again later has none.

## Constraints where AI cannot run

- On a server with no AI provider, the chat draws a notice naming the variables to set: `AI_PROVIDER`, and `AI_API_KEY` for a hosted provider. To show something else instead, use `visibility`.
- Refused: `runtime: ai` and `unlessRuntime: ai` on one component, which would render nowhere. Put each on its own component.
- The panel's own words follow the page language. English and French are built in; other languages show English.

## Prove it live

With `AI_PROVIDER` set, `/help` shows the chat and an answer streams in after Enter; without it, the command search shows instead.
