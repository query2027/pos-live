#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

PW_VERSION="$(node -p "require('@playwright/test/package.json').version")"
IMAGE="mcr.microsoft.com/playwright:v${PW_VERSION}-noble"
NODE_MAJOR="$(tr -dc '0-9' < .nvmrc)"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed. Run the 'Update screenshots' workflow on GitHub instead (Actions > Update screenshots)." >&2
  exit 1
fi

docker run --rm --ipc=host \
  -v "$PWD":/work -v pos-e2e-node-modules:/work/node_modules -w /work \
  -e CI=1 -e NODE_MAJOR="$NODE_MAJOR" -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  "$IMAGE" bash -c '
    set -euo pipefail
    if [ "$(node -p "process.versions.node.split(\".\")[0]")" != "$NODE_MAJOR" ]; then
      curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
      apt-get install -y nodejs >/dev/null
    fi
    npm ci --include=dev --no-audit --no-fund
    npm run build
    npx playwright test tests/e2e/visual.spec.ts --update-snapshots=all --reporter=line
    chown -R "$HOST_UID:$HOST_GID" tests/e2e/__screenshots__ dist
  '
echo "Baselines written to tests/e2e/__screenshots__. Review them, then commit."
