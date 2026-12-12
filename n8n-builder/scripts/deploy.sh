#!/bin/bash
# deploy.sh: create, transfer and verify an n8n workflow in one command
# Usage: bash deploy.sh /path/to/workflow.json
#
# Env vars:
#   N8N_API_KEY        your n8n API key
#   N8N_BASE_URL       for example https://your-instance.app.n8n.cloud/api/v1
#   N8N_PROJECT_ID     target project id (optional, no transfer if empty)
#   N8N_WORKFLOW_INDEX markdown file to append "| name | id |" rows to (optional)

set -euo pipefail

command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is required to parse API responses"; exit 1; }

API_KEY="${N8N_API_KEY:?Set N8N_API_KEY}"
BASE="${N8N_BASE_URL:?Set N8N_BASE_URL}"
PROJECT_ID="${N8N_PROJECT_ID:-}"
INDEX_FILE="${N8N_WORKFLOW_INDEX:-}"
JSON_FILE="${1:-}"

[ -n "$JSON_FILE" ] || { echo "Usage: bash deploy.sh <workflow.json>"; exit 1; }
[ -f "$JSON_FILE" ] || { echo "ERROR: File not found: $JSON_FILE"; exit 1; }

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

# call METHOD URL [BODY_FILE]: writes the response to $TMP, exits on a non-2xx status
call() {
  local args=(-sS -o "$TMP" -w '%{http_code}' -X "$1" "$2" -H "X-N8N-API-KEY: $API_KEY")
  [ -n "${3:-}" ] && args+=(-H "Content-Type: application/json" --data-binary "@$3")
  local code
  code=$(curl "${args[@]}")
  if [ "${code:0:1}" != "2" ]; then
    echo "ERROR: $1 $2 returned HTTP $code"
    cat "$TMP"; echo
    exit 1
  fi
}

field() { python3 -c "import sys,json; d=json.load(open(sys.argv[1])); print($1)" "$TMP"; }

# 1. Create
echo "Creating workflow..."
call POST "$BASE/workflows" "$JSON_FILE"
ID=$(field "d['id']")
NAME=$(field "d['name']")
NODES=$(field "len(d['nodes'])")
echo "Created: $NAME (ID: $ID, $NODES nodes)"

# 2. Transfer to project
if [ -n "$PROJECT_ID" ]; then
  BODY="$(mktemp)"
  python3 -c "import json,sys; print(json.dumps({'destinationProjectId': sys.argv[1]}))" "$PROJECT_ID" > "$BODY"
  call PUT "$BASE/workflows/$ID/transfer" "$BODY"
  rm -f "$BODY"
  echo "Transferred to project $PROJECT_ID"
fi

# 3. Verify
call GET "$BASE/workflows/$ID"
V_NODES=$(field "len(d['nodes'])")
[ "$V_NODES" = "$NODES" ] || { echo "ERROR: node count mismatch: sent $NODES, stored $V_NODES"; exit 1; }
echo "Verified: $V_NODES nodes"

# 4. Index
if [ -n "$INDEX_FILE" ] && [ -f "$INDEX_FILE" ]; then
  echo "| $NAME | $ID |" >> "$INDEX_FILE"
  echo "Index updated"
fi

echo ""
echo "DONE | $NAME | $ID"
