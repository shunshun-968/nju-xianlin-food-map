#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo 'Usage: bash scripts/package-offline-release.sh OUTPUT_DIRECTORY' >&2
  exit 2
fi

repository=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
release=$(git -C "$repository" rev-parse HEAD)
if [[ -n $(git -C "$repository" status --porcelain --untracked-files=no) ]]; then
  echo 'Commit tracked changes before creating a release identified by HEAD.' >&2
  exit 2
fi

mkdir -p -- "$1"
output=$(cd "$1" && pwd -P)
bundle="$output/foodmap-$release.tar"
if [[ -e $bundle ]]; then
  echo "Bundle already exists: $bundle" >&2
  exit 2
fi

work=$(mktemp -d)
pending=$(mktemp --tmpdir="$output" '.foodmap-release.XXXXXX')
trap 'rm -rf -- "$work"; rm -f -- "$pending"' EXIT
mkdir "$work/source" "$work/bundle"
git -C "$repository" archive "$release" | tar -xf - -C "$work/source"

node_base=${NODE_BASE:-node:22-alpine}
nginx_base=${NGINX_BASE:-nginx:1.28-alpine}
postgres_base=${POSTGRES_BASE:-postgres:16-alpine}
for target in api web; do
  docker build --platform linux/amd64 --pull --target "$target" \
    --build-arg "NODE_BASE=$node_base" --build-arg "NGINX_BASE=$nginx_base" \
    --tag "foodmap-offline/$target:$release" "$work/source"
done
docker pull --platform linux/amd64 "$postgres_base"
docker tag "$postgres_base" "foodmap-offline/postgres:$release"

cd "$work/bundle"
mkdir deploy
cp "$work/source/compose.yml" .
cp "$work/source/deploy/compose.offline.yml" "$work/source/deploy/init-api-user.sh" deploy/
printf '%s\n' "$release" > RELEASE
images=("foodmap-offline/api:$release" "foodmap-offline/web:$release" "foodmap-offline/postgres:$release")
for image in "${images[@]}"; do
  test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" = linux/amd64
done
docker image save "${images[@]}" | gzip -1 > images.tar.gz
tar -xOf images.tar.gz manifest.json | python3 -c '
import json
from pathlib import PurePosixPath
import sys

for image in json.load(sys.stdin):
    config_digest = PurePosixPath(image["Config"]).stem
    for tag in image["RepoTags"]:
        print(f"{tag} sha256:{config_digest} linux/amd64")
' > IMAGES
sha256sum RELEASE IMAGES compose.yml deploy/compose.offline.yml deploy/init-api-user.sh images.tar.gz > SHA256SUMS
tar -cf "$pending" RELEASE IMAGES SHA256SUMS compose.yml deploy images.tar.gz
mv -T -- "$pending" "$bundle"
sha256sum "$bundle"
