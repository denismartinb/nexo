#!/usr/bin/env bash
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
image=nexo-api-smoke:local
containers=()
trap 'for container in "${containers[@]}"; do docker rm -f "$container" >/dev/null; done' EXIT
docker build -f "$root/services/api/Dockerfile" -t "$image" "$root"

for entrypoint in web callbacks; do
  container=$(docker run --detach --network none \
    -e NODE_ENV=test -e NEXO_AUTH_MODE=local -e NEXO_STORE=memory -e NEXO_MODEL=scripted \
    -e NEXO_ENTRYPOINT="$entrypoint" -e NEXO_APPROVAL_HMAC_KEY=local-docker-smoke-test-key-not-for-production "$image")
  containers+=("$container")
  if ! docker exec "$container" node --input-type=module -e '
    import assert from "node:assert/strict";
    const endpoint = "http://127.0.0.1:8080";
    const web = process.argv[1] === "web";
    const path = web ? "/v1/connections" : "/internal/routines/sweep";
    for (let i = 0; i < 30; i++) {
      const response = await fetch(endpoint + path, {
        method: web ? "GET" : "POST", signal: AbortSignal.timeout(1000),
      }).catch(() => null);
      if (!response) { await new Promise(resolve => setTimeout(resolve, 500)); continue; }
      assert.equal(response.status, web ? 200 : 204);
      if (web) {
        assert.ok(Array.isArray((await response.json()).connections));
        for (const asset of ["/manifest.webmanifest", "/nexo-sw.js", "/nexo-icon.svg"]) {
          const result = await fetch(endpoint + asset, { signal: AbortSignal.timeout(1000) });
          assert.equal(result.status, 200);
          assert.doesNotMatch(result.headers.get("content-type") ?? "", /text\/html/);
        }
      }
      console.log(process.argv[1] + " startup smoke: HTTP " + response.status);
      process.exit(0);
    }
    throw Error("API did not listen in time");
  ' "$entrypoint"; then
    docker logs "$container"
    exit 1
  fi
done
