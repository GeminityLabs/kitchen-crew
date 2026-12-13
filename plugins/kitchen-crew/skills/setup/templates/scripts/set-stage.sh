#!/usr/bin/env bash
# Move a GitHub issue to a column on the GitHub Projects board.
# Adds the issue to the project first if it is not there yet.
#
# Usage:   scripts/set-stage.sh <issue-number> "<column name>"
# Example: scripts/set-stage.sh 42 "Review"
#
# Requires: gh CLI with the "project" scope (gh auth refresh -s project)
# Env:      PROJECT_OWNER   "@me" for a personal project, or the org name
#           PROJECT_NUMBER  the number in the project URL
#           STAGE_FIELD     optional, defaults to "Status"
# Run it from inside the repo that owns the issue.

set -euo pipefail

if [ $# -ne 2 ]; then
  echo "Usage: $0 <issue-number> \"<column name>\"" >&2
  exit 1
fi

ISSUE="$1"
STAGE="$2"
OWNER="${PROJECT_OWNER:?Set PROJECT_OWNER (e.g. @me)}"
NUMBER="${PROJECT_NUMBER:?Set PROJECT_NUMBER}"
FIELD="${STAGE_FIELD:-Status}"

ISSUE_URL=$(gh issue view "$ISSUE" --json url --jq .url)

PROJECT_ID=$(gh project view "$NUMBER" --owner "$OWNER" --format json --jq .id)

FIELD_ID=$(gh project field-list "$NUMBER" --owner "$OWNER" --format json \
  --jq ".fields[] | select(.name == \"$FIELD\") | .id")
if [ -z "$FIELD_ID" ]; then
  echo "Field \"$FIELD\" not found in project $NUMBER." >&2
  exit 1
fi

OPTION_ID=$(gh project field-list "$NUMBER" --owner "$OWNER" --format json \
  --jq ".fields[] | select(.name == \"$FIELD\") | .options[] | select(.name == \"$STAGE\") | .id")
if [ -z "$OPTION_ID" ]; then
  echo "Column \"$STAGE\" not found. Available columns:" >&2
  gh project field-list "$NUMBER" --owner "$OWNER" --format json \
    --jq ".fields[] | select(.name == \"$FIELD\") | .options[].name" >&2
  exit 1
fi

# Adding an issue that is already on the board returns the existing item.
ITEM_ID=$(gh project item-add "$NUMBER" --owner "$OWNER" --url "$ISSUE_URL" --format json --jq .id)

gh project item-edit \
  --id "$ITEM_ID" \
  --project-id "$PROJECT_ID" \
  --field-id "$FIELD_ID" \
  --single-select-option-id "$OPTION_ID" >/dev/null

echo "Issue #$ISSUE -> $STAGE"
