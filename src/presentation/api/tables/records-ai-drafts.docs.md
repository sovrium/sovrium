# AI Drafts

> A button where a person describes the records she wants and an agent drafts them for her to review before anything is created.

Use when the person asks: "draft five blog posts with AI", "let the AI suggest product descriptions", "generate sample tasks for this project", "AI-written records I can check first".

## Operation

No operation ships for this yet: put an `openAiDrafts` button on a page. It opens a dialog where the person describes what she wants, up to 2,000 characters, and how many (1 to `maxCount`, default 5, at most 20); the agent drafts that many records of `fields` through `POST /api/ai/drafts`.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
agents:
  - name: copywriter
    role: member
    systemPrompt: You write short, friendly blog posts.
    tools: { tables: [blog_posts], actions: [record.read] }
tables:
  - name: blog_posts
    fields:
      [{ id: 1, name: title, type: single-line-text }, { id: 2, name: summary, type: long-text }]
    permissions: { read: [admin, member], create: [admin, member] }
pages:
  - name: posts
    path: /posts
    components:
      - type: button
        content: Draft posts with AI
        action:
          {
            action: openAiDrafts,
            table: blog_posts,
            agent: copywriter,
            fields: [title, summary],
            maxCount: 10,
          }
```

## Constraints

- Nothing is written until she clicks "Create records". Each draft she keeps is created with her own permissions.
- Fields a draft may fill: single-line text, long text, email, URL, phone number, integer, decimal, currency, percentage, date, date-time, checkbox and single-select.
- Refused at load: any other type, an unknown field or agent, an agent whose `tools.tables` lacks the table, or an app without sign-in.
- A value its field refuses, and any key outside `fields`, is left out of the draft. `{{name}}` and `$` are kept as literal text.
- The route answers only behind a matching button, for a person who may create records. `401` without a session, `404` otherwise; `400` for an empty or over-long prompt or a count out of range; `502` when no usable draft came back; `503` without an AI provider.
- It costs what an AI summary costs and is refused the same way (**AI Summaries and Drafts**). A disabled agent drafts nothing.

## Prove it live

With an AI provider set, the button on `/posts` asked for three posts shows three drafts; the table is unchanged until "Create records".
