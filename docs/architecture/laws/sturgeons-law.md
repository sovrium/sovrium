# Sturgeon's Law

> Ninety percent of everything is crap.

**Attribution**: Theodore Sturgeon, science-fiction author (1957). Originally a defense of sci-fi as a genre — yes, 90% is crap, but so is 90% of any genre.

## What it says

Across any large body of work — code, libraries, blog posts, conference talks, npm packages — the vast majority is mediocre or worse. The 10% that is good is what's worth your time. Selection matters more than volume.

## When it applies

- Library/dependency selection (most npm packages should not be adopted).
- Reading lists, conference talks, technical posts.
- Code review of legacy codebases (not all of it deserves preservation).
- Acceptance of "best practices" advice (most isn't).

## When it does NOT apply

- Curated, peer-reviewed sources where filtering has already been done.

## Examples

- **Generic**: Searching npm for "rate limit" returns 200 packages. Sturgeon says ~20 are competent; one or two are right for your case.
- **Sovrium**: The strict dependency policy (every dep listed in CLAUDE.md core stack with a docs link) is a Sturgeon filter — only crossed-the-bar tools enter the project. The agent ecosystem applies the same — most general-purpose agents are not as useful as targeted ones.

## Related laws

- [Pareto Principle](pareto-principle.md) — same shape, applied to causes/effects.
- [Lindy Effect](lindy-effect.md) — surviving long is one of the better filters.
- [Dunning-Kruger Effect](dunning-kruger-effect.md) — explains why so much is crap — confident incompetence produces volume.

## How agents should apply this

When recommending a library, pattern, or external resource, apply Sturgeon: assume the default option is mediocre. Justify the recommendation against the "what's good in this category" filter, not against "what exists." Be skeptical of GitHub-star-popular things that are also widely complained about.
