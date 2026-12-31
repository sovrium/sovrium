# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small research team that asks people outside it for answers: the members who read the responses and run the interviews, the admin who also deletes them and decides who interviews whom, and the stakeholders who read the results and change nothing.

## Product Purpose

A survey that asks one question per screen, a short quiz, an interview booking, and the panel to interview.

Northlight: a research-tools start-up asking product teams how they learn from their users.
A public survey asks one question per screen, in English or French, recalls the role given at
the start, asks for an email only of someone who agrees to an interview, and ends three ways.
A two-question quiz scores a team's research, a booking form offers the team's free half hours,
and a check-in asks each volunteer how the interview went. Behind a sign-in, a summary follows
every answer to the interview it led to, a grid lists every response, and the volunteers become
a panel routed to an interviewer by their score.

## Capabilities and Constraints

- **Tables** (6): research_survey_responses, panel, researchers, interviews, research_maturity_responses, interview_check_in_responses
- **Pages** (11): summary (`/`), responses (`/research_survey_responses`), forms (`/all-forms`),
  panelists (`/panel`), interviews (`/panel/calendar`), bookings (`/interviews`), account (`/account`),
  the study (`/study`, public), privacy (`/privacy`, public), sign-in, the code step (`/two-step`)
- **Forms** (5): research-survey (`/forms/research-survey`, short address `/survey`),
  research-maturity, book-an-interview, interview-check-in, research-survey-2025 (closed),
  all public
- **Automations** (8): add-to-panel, book-from-the-form, notify-the-team, tag-the-segment, post-the-response, interview-booked, interview-reminders, send-the-check-in
- **Agents** (1): insights, behind "Summarise the responses" on Responses, shown once an AI provider is set
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root), the Inter face of the headings included

Every page, table and automation of northlight is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named northlight. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
