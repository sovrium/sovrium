# Cross-Cutting Chat Configuration

> **Feature Area**: AI Chat - Cross-Cutting
> **Schema**: Environment variable configuration (`AI_PROVIDER`)
> **E2E Specs**: `specs/ai/chat/cross-cutting.spec.ts`

## US-AI-CHAT-CROSS-001: Chat Configuration

**As a** developer,
**I want to** configure chat as an API endpoint and page component,
**so that** users can interact with application data conversationally.

### Configuration

> **Note**: The AI chat API is automatically available at `POST /api/ai/chat` when `AI_PROVIDER` is configured via environment variables. The `ai-chat` page component is configured within the `pages` schema (not a separate AI schema property).

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                               | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-CROSS-001 | Chat requires `AI_PROVIDER` environment variable to be configured                                                                                                                                                                                                                                       | ✅     |
| APP-AI-CHAT-CROSS-002 | Chat respects user's RBAC permissions for all operations                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-CROSS-003 | All record mutations via chat are logged in activity monitoring                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-CROSS-004 | Chat maintains conversation context within a session                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-CROSS-005 | Chat returns structured responses (text + actions taken)                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-CROSS-006 | Chat returns 503 when AI provider is not configured                                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-CROSS-007 | Chat returns 401 when user is not authenticated                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-CROSS-008 | Chat API accepts `{ message, context?, sessionId? }` request body                                                                                                                                                                                                                                       | ✅     |
| APP-AI-CHAT-CROSS-009 | Chat response includes `{ reply, actions[], sessionId }` structure                                                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-CROSS-010 | Chat page component renders with `ai-chat` section type                                                                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-CROSS-011 | Chat page component uses specified agent when `agent` property is set                                                                                                                                                                                                                                   | ✅     |
| APP-AI-CHAT-CROSS-012 | Chat page component falls back to default AI when no agent specified                                                                                                                                                                                                                                    | ✅     |
| APP-AI-CHAT-CROSS-013 | Chat page component restricts scope when `allowedTables` is set                                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-CROSS-014 | Declared `suggestions` render as chips under the composer                                                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-CROSS-015 | Clicking a chip FILLS the input and sends nothing                                                                                                                                                                                                                                                       | ✅     |
| APP-AI-CHAT-CROSS-016 | A `$t:` suggestion resolves to the active locale                                                                                                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-CROSS-017 | The input row and the chip strip lie INSIDE the panel's clipped box                                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-CROSS-027 | A suggestion longer than the panel is wide wraps onto further lines inside the panel, so no chip runs past the strip's edge and the chip grows taller instead, on the server-drawn strip and on the mounted one alike                                                                                   | ✅     |
| APP-AI-CHAT-CROSS-018 | An `ai-chat` authored with top-level `agent`, `placeholder`, `chatHeight`, `showHistory` and `allowAttachments` applies every one of them                                                                                                                                                               | ✅     |
| APP-AI-CHAT-CROSS-019 | When a key is set both at top level and in `props`, the top-level value wins                                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-CROSS-020 | On an app without auth, the eleventh anonymous chat message within a minute returns 429 with Retry-After                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-CROSS-021 | A failed turn reads "The assistant is unavailable." beside a Retry button in English, and "L’assistant est indisponible." beside "Réessayer" in French, with no "Please try again"                                                                                                                      | ✅     |
| APP-AI-CHAT-CROSS-022 | On a host with no AI provider, the chat reads "AI chat is not configured here. Set AI_PROVIDER, and AI_API_KEY for a hosted provider, to turn it on." in English and "Le chat IA n’est pas configuré ici. Définissez AI_PROVIDER, et AI_API_KEY pour un fournisseur hébergé, pour l’activer." in French | ✅     |
| APP-AI-CHAT-CROSS-023 | The message composer is a POST form whose Send button waits for the page script: a message typed before the script has run reaches no address, and is sent once it runs                                                                                                                                 | ✅     |
| APP-AI-CHAT-CROSS-024 | A page reached with the parameter named by `draftParam` opens the chat with those words in its message box, focused, and sends nothing                                                                                                                                                                  | ✅     |
| APP-AI-CHAT-CROSS-025 | A chat that declares no `draftParam`, or another name, leaves its box empty whatever the address carries                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-CROSS-026 | A link carrying the declared parameter with no words still gives the chat the keyboard, its message box empty, and sends nothing                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-CROSS-028 | On an app without auth, a chat message whose body is not labelled JSON is answered 415 and the model is not asked                                                                                                                                                                                       | ✅     |

### Opening words carried by a link (APP-AI-CHAT-CROSS-024 … -026)

A reader who typed a question somewhere else — the search box of a command palette, a help page — should not have to type it again when a link takes them to the assistant. `draftParam` names the URL query parameter the chat reads its opening words from:

```yaml
- type: ai-chat
  agent: analyst
  draftParam: q
```

Reached at `/ask?q=Which%20invoices%20are%20overdue`, the chat opens with "Which invoices are overdue" in its message box and the box focused. **Nothing is sent.** The words wait for the reader, exactly as a clicked suggestion does: a link must never make a reader send a message they did not write, and an address is something anyone can craft. A chat that declares no `draftParam` reads nothing from the address, and one that declares `q` reads only `q`. A link carrying the parameter with nothing in it (`/ask?q=`) still focuses the box, empty (`-026`): following the link was the reader asking to type.

It is a named parameter on the component rather than a `page.query` property: `page.query` admits a closed list of values, which is what keeps a page cacheable per value, and the words a reader typed are free text. The parameter is read in the browser, once, when the chat mounts. The words travel in the address, so they land in the browser's history like any search; the reader typed them, into their own session.

### The chat's own notices follow the page language (APP-AI-CHAT-CROSS-021, -022)

The failed-turn banner and the "not configured" line are engine chrome, not author content — the same kind of text as the closed-form sentence and the toast's dismiss control — so they follow the page's language through the engine's own copy, English and French shipped, any other language falling back to English. They are not an authoring option: an app changes the words a reader types into (`placeholder`, `suggestions`), not the words the engine uses to report its own state. The banner carries no "Please try again": the Retry button beside it already says that.

### With no AI provider, the panel says so and draws no composer

On a server with no `AI_PROVIDER`, an `ai-chat` renders "AI chat is not configured here. Set AI_PROVIDER, and AI_API_KEY for a hosted provider, to turn it on." in place of its composer, and the chat API answers `503` (`-006`). The notice is the product behaviour, kept on purpose (DEC-178): a composer drawn without a provider would be the one part of the stack pretending to work. A page spec that asserts the composer — its placeholder, its suggestion chips — boots the E2E AI mock's environment (`ai.getEnv()` from `specs/fixtures/ai.ts`); a spec asserting the unconfigured panel boots without it.

### Anonymous callers on an app without `auth` (APP-AI-CHAT-CROSS-020)

On an app that declares `auth`, `POST /api/ai/chat` answers an anonymous caller with 401 before any model is called (`-007`). On an app **without** `auth` nobody signs in, so every caller is anonymous and each message spends the operator's model budget. A default limit therefore applies per client address — ten messages per 60 seconds — whether or not `AI_CHAT_RATE_LIMIT` is set. `AI_ANON_RATE_LIMIT` and `AI_ANON_RATE_WINDOW` (seconds) change it. The same limit covers anonymous dictation (`POST /api/ai/transcriptions`, [voice-input.md](voice-input.md)). The eleventh message within the window is refused with 429 and a `Retry-After` header, in the standard error envelope. A message whose body is not labelled JSON is answered `415` before it is counted (`-028`): every AI route that takes a body takes JSON, so a page on another site cannot send one without the preflight the server does not grant.

### Chat options authored at the component's top level (APP-AI-CHAT-CROSS-018, -019)

The schema declares `agent`, `placeholder`, `chatHeight`, `showHistory` and `allowAttachments` at the top level of an `ai-chat` component, beside `type` — the same place `voiceInput` lives. That position decodes, validates and typechecks.

**The top level is the documented form.** Each of the five keys is read from the top level first. `props` is still read, as a fallback, for a key the top level leaves unset, so a config written in the older form keeps working unchanged. Where both positions carry the same key, the top-level value wins.

```yaml
- type: ai-chat
  agent: billing-desk
  placeholder: 'Posez votre question sur une facture…'
  chatHeight: 560
  showHistory: true
  allowAttachments: true
```

`-018` pins every key on a page that authors only the top level, and checks the agent where it matters: the system prompt the model receives is the named agent's. `-019` puts different values in both positions and checks that the top-level ones are drawn and that the agent named in `props` never reaches the model. `suggestions` and `allowedTables` are read from `props` only.

### The composer stays inside its panel (APP-AI-CHAT-CROSS-017)

`ai-chat` draws a flex column inside a container of `chatHeight` pixels. The height is applied to that container and to nothing else: the message log takes only the room the composer and the chip strip have not claimed, and scrolls its own excess. `-017` measures rectangles rather than visibility, because `toBeVisible()` answers true for an element an ancestor clips.

### Prompt suggestions (APP-AI-CHAT-CROSS-014 … -016)

The chip strip is drawn by the server and again by the island from one shared class recipe, so the panel neither repaints nor shifts when the island mounts. The chips sit outside the form, because a button inside a form is a submit control. `suggestions` is authored in `props`; a top-level `suggestions` is refused at boot with `Unknown property 'suggestions' on component type 'ai-chat'`.
An empty composer is the hardest thing to answer. A reader who does not already know what the assistant can be asked is offered a blinking cursor and a placeholder, and a placeholder can carry one example. `suggestions` carries three, as clickable chips under the input.

```yaml
- type: ai-chat
  props:
    agent: assistant
    suggestions:
      - Which automation runs failed last night?
      - $t:admin.welcome.prompt.overdueInvoices
      - Show me the quotes waiting on a customer
```

**It fills; it does not send.** Clicking a chip puts its text in the input and leaves the send to the operator, who can edit it first. This is the sort of behaviour that drifts silently during implementation — a chip that submits reads as "faster" and is a chip that fires an LLM call from a misclick — so `-015` asserts both halves: the input holds the text, **and** no request has reached `POST /api/ai/chat`.

**`readonly string[]`, not `{ label, prompt }[]`.** The chip's visible text **is** the text inserted. A label/prompt split (a short chip standing for a long prompt) is the plausible next want; the key can later become `Schema.Union([Schema.String, Schema.Struct({ label, prompt })])` without invalidating a single existing config, because every string already authored stays a valid member.

**Each entry accepts a `$t:` key**, resolved the way a sidebar group label already is — the console is bilingual and the chips are the most reader-facing strings on the page.

### Implementation References

- **Component schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts` → `aiChatFields.draftParam`
- **Renderer**: `src/presentation/render/registry/ai-chat-component.tsx` → `resolveAiChatProps`, `renderSkeletonBody`
- **Island**: `src/presentation/islands/ai-chat-island/` — the chip click handler lives here, not in the SSR skeleton
- **API Schema**: `src/domain/models/api/ai/chat.ts`
- **E2E Spec**: `specs/ai/chat/cross-cutting.spec.ts`

### Regression Tests

| Spec ID                          | Workflow                                                                                 | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| `APP-AI-CHAT-CROSS-REGRESSION`   | Cross-cutting chat configuration and auth                                                | ✅     |
| `APP-AI-CHAT-CROSS-REGRESSION-2` | Suggestion chips render, fill the input without sending, and translate                   | `[ ]`  |
| `APP-AI-CHAT-CROSS-REGRESSION-3` | The anonymous default limit on an app without auth                                       | `[ ]`  |
| `APP-AI-CHAT-CROSS-REGRESSION-4` | Top-level `ai-chat` keys apply, and win over `props`                                     | `[ ]`  |
| `APP-AI-CHAT-CROSS-REGRESSION-5` | The chat's failure and not-configured notices follow the page language                   | `[ ]`  |
| `APP-AI-CHAT-CROSS-REGRESSION-6` | A visitor on a slow connection never sends a message through the address                 | `[ ]`  |
| `APP-AI-CHAT-CROSS-REGRESSION-7` | A reader follows a link carrying their question and finds it waiting in the chat, unsent | `[ ]`  |
