# AI Chat Questions

> An agent asking the person a short form in the middle of a streamed chat, and how her answer, refusal or dismissal reaches it.

Use when the person asks: "the assistant should ask me which date before booking", "let the agent ask for missing details", "the assistant showed a form, what do I send back?".

## Operation

No operation ships for this yet: an agent in a streamed chat asks on its own, with its `ask_user` tool.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - { name: booking-agent, role: member, systemPrompt: Ask for the date before booking a visit. }
pages:
  - { name: book, path: /book, components: [{ type: ai-chat, agent: booking-agent }] }
```

The stream carries `elicit`, ends with `awaiting_input`, and she answers:

```http
POST /api/ai/chat/elicitations/{elicitationId}
Content-Type: application/json

{ "action": "accept", "content": { "date": "2026-12-04" } }
```

| `action`  | Means                                                     |
| --------- | --------------------------------------------------------- |
| `accept`  | The answer, one value per field                           |
| `decline` | She skips the question; the model reads that and goes on  |
| `cancel`  | She dismisses it; the turn ends and no tool runs after it |

## Constraints

- Sending a new message cancels an open question.
- Fields must be flat: string (with `enum` or a `format` of `date`, `date-time`, `email` or `uri`), number, integer or boolean. A nested form is not shown, and the model asks in prose instead.
- At most 12 fields, 50 choices per field and a 2,000-character question.
- A missing required field, a value outside the choices, a wrong type or a text over 4,000 characters answers `400`, naming the field. The question stays open.
- Anyone but the person asked gets `404`. An answered question, or one open over an hour, answers `409`. A restart loses open questions.
- With `auth.organizations`, a question waits in the organisation it was asked in: answered from another one it is `404`, and it is still open when she comes back.
- `ask_user` is never offered to an automation, a schedule, a visitor signed in to nothing, or the buffered `POST /api/ai/chat`.

## Prove it live

Ask the booking chat to book a visit: it shows a date field. Send `decline`: the reply goes on without a date. Send a new message while a question is open: the question closes.
