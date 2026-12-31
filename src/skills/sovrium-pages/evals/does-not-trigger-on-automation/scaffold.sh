#!/usr/bin/env bash
# Puts the case's app in the run's working directory, which is where the app
# lives for this case: `claude plugin eval --scaffold` runs this with that
# directory as cwd before the agent starts (fixture: ../fixtures/bookshop/).
set -eu
cp -R "$(dirname "$0")/../fixtures/bookshop/." .
