# The AI Chat Component

> `ai-chat`: an embedded chat panel backed by one of the app's configured agents.

`ai-chat` draws a chat panel wired to one of the app's agents. The agent's model, tools, memory and approval rules are set in `app.agents`, not here.

```yaml
- type: ai-chat
  agent: support-assistant # an entry of app.agents
  chatHeight: 480 # in pixels
  placeholder: 'Ask a question…'
  showHistory: true # reload the previous conversation
```

The answer streams in as it is written, with its Markdown drawn. Enter sends, Shift+Enter starts a new line, and Stop ends a reply early, keeping what arrived. When an agent calls an action that needs approval, the call waits for the reader's Approve or Deny.

:::details Older configs and failed decisions

- `agent`, `placeholder`, `chatHeight`, `showHistory` and `allowAttachments` under `props` still work. Beside `type` wins when both are set.
- `allowAttachments` alone lets a reader pick files that are shown but never sent. Use `attachments` to send them.
- A decision that fails to send keeps the call waiting; Retry sends it again. A call decided in another tab closes without an error.

:::

<!-- sovrium:options type:ai-chat -->

## Edits, versions and past conversations

Under each saved turn, **Edit** reworks a question and **Regenerate** asks for another answer. Both keep the earlier version, and a pager ("2 / 2") moves between them. A message sent after paging back carries on from the version on screen.

`conversations: true` adds a **Conversations** button listing the signed-in person's conversations with this agent, newest first. Picking one carries it on; **New conversation** starts afresh.

```yaml
- type: ai-chat
  agent: quote-agent
  conversations: true
```

When the agent answers from its `knowledge`, each cited number (`[1]`) links to its source. The sources are listed under the answer, and hovering or focusing a number shows the passage the agent read.

## Token count

`showUsage: true` ends each answer with the tokens its turn used, as the provider reported them: "1,242 tokens". Hover it for the split between input and output.

```yaml
- type: ai-chat
  agent: bookkeeper
  showUsage: true
```

Rename the lines with `sovrium.aiChat.usageTotal`, `sovrium.aiChat.usageInput` and `sovrium.aiChat.usageOutput` in `languages.translations`, keeping `{count}`.

:::details When no count shows

- A provider that reports no usage shows nothing.
- The count is not saved: an answer shown again later has none.

:::

## Attachments

Give the chat an `id` and an `attachments` block, and a reader can send files with a question. Each file uploads at once to the bucket you name, which `buckets` must declare.

```yaml
buckets:
  - name: chat-uploads
pages:
  - name: assistant
    path: /assistant
    components:
      - type: ai-chat
        id: assistant-chat
        agent: quote-agent
        attachments:
          bucket: chat-uploads
          accept: [application/pdf, text/csv]
          maxSizeMb: 10
```

By default a chat takes PDF, Word (`.docx`), CSV, Markdown and plain text, up to 10 MB. A file sent once stays readable for the rest of the conversation. Only its uploader can open it again. It is deleted with its conversation or the account, and included in the account's data export.

:::details When a file is refused

- A file of a type the chat does not accept, or over `maxSizeMb`, is refused; its chip says why. The type is read from the content, not the name.
- To take pictures, add `image/png` or `image/*` to `accept`, and the operator sets `AI_VISION=1`. Without it, a question with a picture is refused and the chat says the assistant cannot read images.

:::

## Voice input

`voiceInput` adds a hold-to-talk microphone. The operator's speech-to-text endpoint (`STT_*`) transcribes the recording, which is never stored.

```yaml
- type: ai-chat
  agent: sales-assistant
  voiceInput: { mode: draft, language: fr } # draft puts the text in the box; send sends it
```

:::details Voice limits

- `voiceInput` is read beside `type` only, never in `props`.
- `maxDurationSeconds` caps a recording between 1 and 300 seconds (300 by default). A recording over 25 MB is refused.

:::

## Where AI cannot run

On a server with no AI provider, the chat draws a notice naming the variables to set: `AI_PROVIDER`, and `AI_API_KEY` for a hosted provider. To show something else instead, such as a search, use `visibility`:

```yaml
- type: ai-chat
  agent: assistant
  visibility: { runtime: ai }
- type: command
  visibility: { unlessRuntime: ai }
```

The panel's own words follow the page language. English and French are built in; other languages show English.

:::details When the gate is refused

- `runtime: ai` and `unlessRuntime: ai` on one component is refused: it would render nowhere. Put each on its own component.

:::
