# Research that feeds a spec

A new capability's acceptance criteria, and so its specs, start from how comparable products
behave and what their users complain about. Research before the story row; the spec then
encodes a decision, not a guess. Skip it for a defect pin or an extension of a shipped
criterion.

## Where to look

| Schema section | Research targets | Focus |
|---|---|---|
| Tables | Airtable, Baserow, NocoDB, Notion databases | field types, formulas, views, linked records, filtering, sorting |
| Pages | Webflow, Notion, WordPress, Bubble | page builder, components, templates, routing, responsive |
| Components | Notion, Webflow, Gutenberg | reusable components, embeds, composition |
| Auth | Retool, Budibase, enterprise tools | SSO, roles, permissions, teams, audit logs |
| Automations | Zapier, n8n, Make | triggers, actions, webhooks, schedules, error handling |
| Theme | Tailwind, Webflow, Radix UI | design systems, CSS variables, dark mode |
| Languages | WPML, Weglot, Phrase | i18n, content translation, fallbacks |
| API | Retool, Hasura, Supabase, PostgREST | REST, webhooks, rate limiting, authentication |

## Query patterns

```
# How it works
"{platform} {feature} how it works"
"{platform} {feature} documentation"
"{feature} best practices low-code"

# What users dislike
"{platform} {feature} limitations reddit"
"{platform} vs {competitor} {feature}"
"alternatives to {platform} {feature}"

# Implementation
"{feature} implementation patterns"
"{feature} database schema design"
"{feature} API design patterns"
```

Worked example, a formula field: Airtable formula docs, Notion database formulas, NocoDB
computed columns; then "Airtable formula limitations reddit", "no-code formula field best
practices"; then "computed column implementation patterns". Read the results for common syntax,
user complaints (complexity, debugging, performance), and anything that needs an external
service (filtered out for Sovrium).

**No useful result**: rephrase with synonyms ("computed field", "formula field", "calculated
column"), search the complaints, widen the category ("low-code database formulas"). Still
nothing: record it as greenfield and design from first principles.

## What the research must produce

Before the story row:

- a comparison (platform, how it works, what works, what users dislike);
- the Sovrium approach: expressed as config, self-hosted, simpler than the competitors;
- the sources, cited in the story's Implementation Notes ("Inspiration");
- the vision check: runs self-hosted without an external service, expressible in config, depends
  only on commodity infrastructure (PostgreSQL, SQLite, S3), solves a business problem, simpler
  than the competition;
- the **business test** for any new schema key (ADR-069): would the business owner recognise it
  as a statement about their app, with no single right value the engine could use or derive?
  Otherwise it is engine behaviour or an env var, and no criterion may need it.

Then the criteria: each one an observable outcome a test can fail on, linked to its spec id.
