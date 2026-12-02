# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that runs sessions people sign up for: the members who check people in and read their notes, and the admin who also plans the dates, deletes registrations and brings the old forms across.

## Product Purpose

Workshop registration in steps, with seats, a waitlist and the sheet of every answer.

Riverside Makers: a community makerspace running weekend workshops in woodworking and
electronics. A public form asks a few questions per step, skips the woodworking questions for
anyone who picked electronics, asks how well each person knows three tools, and offers the
workshop dates with the seats each one has left. A registration for a full date goes on its
waitlist. Behind a sign-in, the registrations read like a spreadsheet, checked in at the door,
and a summary shows the seats taken and the answers question by question.

## Capabilities and Constraints

- **Tables** (4): workshops, workshop_registration_responses, safety_checks, members_evening_responses
- **Pages** (8): summary (`/`), registrations (`/workshop_registration_responses`), sessions
  (`/workshops`), calendar (`/workshops/calendar`), safety checks (`/safety-checks`), members'
  evening (`/members-evening`), assistant (`/assistant`), sign-in
- **Forms** (3): workshop-registration (`/forms/workshop-registration`, public, in four steps),
  safety-check (`/forms/safety-check`, public, graded as a quiz), members-evening (members only)
- **Automations** (4): waitlist-when-full, notify-lead, send-confirmation, send-reminders
- **Agents** (1): registrations-assistant
- **Short link**: `/register` (the form)
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root): the workbench photo above the form

Every page, table and automation of riverside-makers is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named riverside-makers. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
