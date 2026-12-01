#!/usr/bin/env bash
# Headless browser check of the built web app (web/dist) in the host's Chrome and/or Firefox.
#
#   tools/browser-check/run.sh [chrome|firefox|all]     (default: all; run via `make browser-check`)
#
# Serves web/dist with `vite preview` in the dev image, launches each browser headless with a
# throwaway profile, and drives it from a Node script (also in the image) on the host network.
# Requires: `make fw web-build` done, Docker, and google-chrome and/or firefox on the host.
# Env: IMAGE (dev image tag, set by the Makefile), APP_BASE (path to serve the site from,
# default /; for example /vleo-abep-sim/ as on GitHub Pages).
set -euo pipefail

which_browsers=${1:-all}
: "${IMAGE:?IMAGE must be set (run via make browser-check)}"
repo=$(cd "$(dirname "$0")/../.." && pwd)
app_port=5174
chrome_port=9333
firefox_port=9334
app_base=${APP_BASE:-/}
[[ "$app_base" == /*/ || "$app_base" == / ]] || { echo "APP_BASE must start and end with /" >&2; exit 2; }
app_url="http://127.0.0.1:${app_port}${app_base}"

[[ -f "$repo/web/dist/index.html" && -f "$repo/web/dist/fw/firmware.bin" ]] \
  || { echo "web/dist incomplete: run 'make fw web-build' first" >&2; exit 2; }

server=""
browser_pid=""
profile=""
cleanup() {
  [[ -n "$browser_pid" ]] && kill "$browser_pid" 2>/dev/null && wait "$browser_pid" 2>/dev/null
  [[ -n "$profile" ]] && rm -rf "$profile"
  [[ -n "$server" ]] && docker stop "$server" >/dev/null
  true
}
trap cleanup EXIT

wait_http() { # url, seconds
  for _ in $(seq 1 $(($2 * 10))); do
    curl -fs -o /dev/null "$1" && return 0
    sleep 0.1
  done
  echo "timeout waiting for $1" >&2
  return 1
}

node_in_image() {
  docker run --rm --network host -v "$repo/tools/browser-check:/check:ro" "$IMAGE" node "/check/$1" "${@:2}"
}

server=$(docker run -d --rm --network host -u "$(id -u):$(id -g)" -v "$repo:/work" -w /work/web \
  "$IMAGE" npx vite preview --base "$app_base" --host 127.0.0.1 --port "$app_port" --strictPort)
wait_http "$app_url" 30

status=0

if [[ "$which_browsers" == chrome || "$which_browsers" == all ]]; then
  echo "=== Chrome ==="
  profile=$(mktemp -d)
  google-chrome --headless=new --disable-gpu --no-first-run --user-data-dir="$profile" \
    --remote-debugging-address=127.0.0.1 --remote-debugging-port="$chrome_port" about:blank \
    >/dev/null 2>&1 &
  browser_pid=$!
  wait_http "http://127.0.0.1:${chrome_port}/json/version" 20
  node_in_image cdp.mjs "$chrome_port" "$app_url" || status=1
  kill "$browser_pid"; wait "$browser_pid" 2>/dev/null || true; browser_pid=""
  rm -rf "$profile"; profile=""
fi

if [[ "$which_browsers" == firefox || "$which_browsers" == all ]]; then
  echo "=== Firefox ==="
  # The Ubuntu Firefox snap cannot read profiles outside its own directory.
  if [[ -d "$HOME/snap/firefox" ]]; then
    mkdir -p "$HOME/snap/firefox/common"
    profile=$(mktemp -d -p "$HOME/snap/firefox/common" browser-check.XXXXXX)
  else
    profile=$(mktemp -d)
  fi
  firefox --headless --no-remote --profile "$profile" --remote-debugging-port="$firefox_port" about:blank \
    >/dev/null 2>&1 &
  browser_pid=$!
  for _ in $(seq 1 100); do # BiDi has no plain HTTP endpoint to poll; wait for the port
    (exec 3<>"/dev/tcp/127.0.0.1/${firefox_port}") 2>/dev/null && break
    sleep 0.2
  done
  node_in_image bidi.mjs "$firefox_port" "$app_url" || status=1
  kill "$browser_pid"; wait "$browser_pid" 2>/dev/null || true; browser_pid=""
  rm -rf "$profile"; profile=""
fi

exit "$status"
