# Writing a Form in Markdown

> Write a form as a plain Markdown file, steps, questions and choices included, and import it without AI.

Use when the person asks: "I wrote my questions in a text file, make it a form", "turn this Markdown checklist into a survey", "which syntax makes a question required?".

## Operation

```bash
sovrium import ./workshop-feedback.md --config app.yaml --write
```

The file becomes one form named after it, with no responses (`workshop-feedback.md` writes to `workshop_feedback_responses`).

## The grammar

```markdown
# Workshop feedback

## About the session

Your email* [email]

Which parts did you enjoy?

- [ ] The talk
- [ ] The exercises

## Next time

Would you come again?*

- ( ) Yes
- ( ) No
```

- `# ` is the title, each `## ` a step.
- A question ends in `?` or `:`, or carries `[email]`, `[phone]`, `[number]`, `[date]`, `[url]`, `[long-text]`, `[rating]` or `[file]`.
- `*` makes it required.
- `- [ ] ` lines make a multiple choice, `- ( ) ` lines a single choice.
- Other paragraphs become sections.

## Constraints

- The first 10,000 lines are read; a line over 4,000 characters is skipped and listed.
- A larger file than `SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES` (default 20 MiB) is refused before it is opened.
- Words are written as text: `$t:welcome` becomes `\$t:welcome`, and `{{` gets an invisible joiner so it never becomes an answer recall.

## Prove it live

The preview of the example prints `+ workshop-feedback (from "Workshop feedback", writes to workshop_feedback_responses): 3 fields, 2 steps, 0 responses`.
