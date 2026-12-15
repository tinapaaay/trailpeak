#!/usr/bin/env bash
# Keeps one GitHub issue per staging outage (TP-069, #121).
#   staging-alert.sh open   → opens "Daily staging check failed", or comments on the open one
#   staging-alert.sh close  → comments "Passing again" and closes the open one (if any)
# Needs GH_TOKEN, GH_REPO and RUN_URL; "open" also reads REASON_FILE (written by the test).
set -euo pipefail
label="staging-check"
title="Daily staging check failed"
open_issue=$(gh issue list --label "$label" --state open --limit 1 --json number --jq '.[0].number // empty')

case "${1:-}" in
  open)
    reason="The check failed before the booking test ran (a setup step). Open the run log for details."
    if [[ -s "${REASON_FILE:-}" ]]; then reason=$(cat "$REASON_FILE"); fi
    note=""
    if [[ "${PRETEND_PAUSED:-}" == "true" ]]; then note=$'\n\n_This run pretended staging was paused, to test this alert. A normal run closes this issue._'; fi
    body=$(printf '**Why:** %s\n\nRun: %s%s' "$reason" "$RUN_URL" "$note")
    if [[ -n "$open_issue" ]]; then
      gh issue comment "$open_issue" --body "Failed again. $body"
      echo "Commented on #$open_issue"
    else
      gh label create "$label" --color D93F0B --description "Daily staging check alerts" 2>/dev/null || true
      body+=$'\n\nThis issue gets a comment each day the check fails, and closes itself when it passes again.'
      gh issue create --title "$title" --label "$label" --body "$body"
    fi
    ;;
  close)
    if [[ -n "$open_issue" ]]; then
      gh issue comment "$open_issue" --body "Passing again: $RUN_URL"
      gh issue close "$open_issue" --reason completed
      echo "Closed #$open_issue"
    else
      echo "No open alert issue."
    fi
    ;;
  *) echo "usage: $0 open|close" >&2; exit 2 ;;
esac
