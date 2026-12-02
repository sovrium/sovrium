# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that keeps its handbook, its projects and its meeting notes in one place: the members who write pages and move tasks, and the admin who also deletes records, imports the old workspace and shapes the views.

## Product Purpose

A team workspace: a wiki of nested pages, projects, tasks and meeting notes, in your own app.

Larkspur Labs: the workspace of a twelve-person product team. A wiki of how the team works,
as nested pages in the sidebar; its projects as a table, a timeline, a board and a gallery;
the tasks of each project as a table, a board, a calendar and a page of your own; and the
notes of every meeting on a calendar. A record opens in a drawer with its body text and the
records that link to it, and the AI assistant you already use can read it all over MCP.

## Capabilities and Constraints

- **Tables** (10): projects, tasks, meeting_notes, sprints, people, teamspaces, reminders,
  crits, onboarding_steps, step_ticks
- **Pages**: home (`/`), Inbox, My tasks, the wiki (Onboarding, Tools we use, Team rituals,
  Decision log, Glossary) and its public twin `/handbook`, each table's views (projects as a
  table, timeline, board and gallery; tasks as a table, board, calendar and chart; sprints;
  meeting notes as a table, calendar, feed and map), People, a page per teamspace, Design
  crit, Assistant, Connect your AI, Account, and for the admin the project trash and AI
  connections; outside the shell, sign-in, the code page, join, choose and reset a password
- **Forms** (3): a public request form, a public booking page for a design crit, and Remind me
- **Automations** (17): the sprint rollover, the reminders, the mention and assignment
  notices, Mark done, the kick-off task, the completion stamp, closing a done project's
  tasks, the pause email, the chat and webhook posts, the request copy, the transcript, the
  project wrap-up, the status endpoint `/fn/projects/status`, the hand-over, and the nightly
  reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Agents** (2): the workspace assistant, and the Monday digest with its skill (`skills/`)
- **Singletons**: auth (sign-up closed except the team's own domain, two-step sign-in,
  groups, single sign-on, SCIM, an admin network rule, API keys), design, notifications
- **Static assets**: `public/` (served at the site root), `knowledge/` (the assistant reads it)

Every page, table and automation of larkspur is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named larkspur. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
