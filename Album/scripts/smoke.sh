#!/usr/bin/env bash
# Security smoke test for the Album API: authentication, the two roles, and the read-only replica.
#
#   scripts/smoke.sh <base-url> <owner-key> <viewer-key> [replica-url]
#
# Extra curl options (e.g. --cacert for the HTTPS gateway) can be passed in CURL_OPTS.
# Creates and deletes one album named "smoke-test-…". Exits non-zero if any check fails.
set -uo pipefail
BASE="$1" OWNER="$2" VIEWER="$3" REPLICA="${4:-}"
read -r -a OPTS <<< "${CURL_OPTS:-}"
fails=0

# check <expected-status> <label> <curl args…>
check() {
  local want="$1" label="$2"; shift 2
  local got
  got=$(curl -s -o /dev/null -w '%{http_code}' "${OPTS[@]}" "$@")
  if [ "$got" = "$want" ]; then printf 'PASS %-55s %s\n' "$label" "$got"
  else printf 'FAIL %-55s got %s, expected %s\n' "$label" "$got" "$want"; fails=$((fails + 1)); fi
}
json=(-H 'Content-Type: application/json')

check 200 'health check needs no key'                 "$BASE/api/health"
check 401 'no key is rejected'                        "$BASE/api/albums"
check 401 'wrong key is rejected'                     -H 'X-API-Key: wrong' "$BASE/api/albums"
check 200 'viewer can list albums'                    -H "X-API-Key: $VIEWER" "$BASE/api/albums"
check 200 'viewer can search (words)'                 -H "X-API-Key: $VIEWER" "${json[@]}" -d '{"query":"dog","mode":"words"}' "$BASE/api/search"
check 403 'viewer cannot create an album'             -H "X-API-Key: $VIEWER" "${json[@]}" -d '{"name":"smoke-viewer"}' "$BASE/api/albums"
check 403 'viewer cannot delete an album'             -H "X-API-Key: $VIEWER" -X DELETE "$BASE/api/albums/any"
check 403 'viewer cannot read settings'               -H "X-API-Key: $VIEWER" "$BASE/api/settings"
check 403 'viewer cannot change settings'             -H "X-API-Key: $VIEWER" "${json[@]}" -X PUT -d '{}' "$BASE/api/settings"
check 403 'viewer cannot browse host folders'         -H "X-API-Key: $VIEWER" "$BASE/api/imports/folders"
check 403 'viewer cannot start an import'             -H "X-API-Key: $VIEWER" "${json[@]}" -d '{}' "$BASE/api/imports/folder"
check 200 'owner can read settings'                   -H "X-API-Key: $OWNER" "$BASE/api/settings"

name="smoke-test-$(date +%s)"
created=$(curl -s "${OPTS[@]}" -H "X-API-Key: $OWNER" "${json[@]}" -d "{\"name\":\"$name\"}" "$BASE/api/albums")
id=$(printf '%s' "$created" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
if [ -n "$id" ]; then printf 'PASS %-55s %s\n' 'owner can create an album' 201
else printf 'FAIL %-55s %s\n' 'owner can create an album' "$created"; fails=$((fails + 1)); fi
[ -n "$id" ] && check 200 'owner can delete that album' -H "X-API-Key: $OWNER" -X DELETE "$BASE/api/albums/$id"

if [ -n "$REPLICA" ]; then
  check 405 'replica refuses writes, even from the owner' -H "X-API-Key: $OWNER" "${json[@]}" -d '{"name":"smoke-replica"}' "$REPLICA/api/albums"
  check 200 'replica serves reads'                       -H "X-API-Key: $VIEWER" "$REPLICA/api/albums"
  inst=$(curl -s -D - -o /dev/null "${OPTS[@]}" "$REPLICA/api/health" | tr -d '\r' | sed -n 's/^[Xx]-[Aa]lbum-[Ii]nstance: //p')
  if [ "$inst" = replica ]; then printf 'PASS %-55s %s\n' 'replica identifies itself' "$inst"
  else printf 'FAIL %-55s %s\n' 'replica identifies itself' "${inst:-none}"; fails=$((fails + 1)); fi
fi

echo "$fails check(s) failed"
exit $((fails > 0))
