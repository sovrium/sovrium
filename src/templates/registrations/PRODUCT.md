# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that runs sessions people sign up for: the members who check people in and read their notes, the admin who also plans the dates, deletes registrations and brings the old forms across, and the people who came, who sign in only to say how it went.

## Product Purpose

Workshop registration in steps, with seats, a waitlist and the sheet of every answer.

Riverside Makers: a community makerspace running weekend workshops in woodworking and
electronics. A public form asks a few questions per step, skips the woodworking questions for
anyone who picked electronics, asks how well each person knows three tools, and offers the
workshop dates with the seats each one has left. A registration for a full date goes on its
waitlist. Behind a sign-in, the registrations read like a spreadsheet, checked in at the door,
and a summary shows the seats taken and the answers question by question. Around the form sit
the others a season of workshops needs: a group registration behind a password, feedback after
a mailed sign-in link, and a draft for younger makers.

## Capabilities and Constraints

- **Tables** (6): workshops, workshop_registration_responses, safety_checks,
  members_evening_responses, group_registration_responses, workshop_feedback_responses
- **Pages** (12): summary (`/`), registrations (`/workshop_registration_responses`), group
  requests (`/group_registration_responses`), feedback (`/workshop_feedback_responses`), sessions
  (`/workshops`), calendar (`/workshops/calendar`), safety checks (`/safety-checks`), members'
  evening (`/members-evening`), all forms (`/all-forms`), assistant (`/assistant`), sign-in, and
  a sign-in link by email (`/sign-in/link`)
- **Forms** (6): workshop-registration (`/forms/workshop-registration`, public, in four steps),
  safety-check (`/forms/safety-check`, public, graded as a quiz), members-evening (members only),
  group-registration (shared password), workshop-feedback (sign-in, one question at a time),
  junior-workshops (draft)
- **Automations** (6): waitlist-when-full, offer-free-seat, notify-lead, send-confirmation,
  send-reminders, post-registration
- **Agents** (1): registrations-assistant
- **Short link**: `/register` (the form)
- **Languages**: English and German, for the registration form
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root): the workbench photo above the form and the card shown when its link is shared

Every page, table and automation of riverside-makers is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named riverside-makers. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
