# ADR-038: The Business Apps Leave the Engine Repository

**Status**: Accepted
**Date**: 2026-09-23

This repository builds, tests and releases Sovrium, and nothing else: a config it holds (the console,
the templates) is one the binary embeds or scaffolds. An application built with Sovrium, Sovrium's own
included, lives in its own repository and consumes a released binary. The published documentation is
generated there with `sovrium docs --export`, from the manual in `src/`.
