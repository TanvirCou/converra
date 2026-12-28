#!/usr/bin/env bash
# Production deploy: pull, build, and roll out whatever changed.
# Run on the server from the repository root: bash scripts/deploy.sh
# -E: the ERR trap below also fires for failures inside functions.
set -Eeuo pipefail

# compose.server.yml, when present, holds this server's own overrides (for
# example the proxy port when another web server owns 80/443). It is not in
# git, so every compose call must include it or containers get recreated with
# the repository defaults.
compose() {
  local files=(-f compose.production.yml)
  [ -f compose.server.yml ] && files+=(-f compose.server.yml)
  docker compose --env-file .env.production "${files[@]}" "$@"
}
say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

set_env() { # key value: persist in .env.production
  if grep -q "^$1=" .env.production; then
    sed -i "s|^$1=.*|$1=$2|" .env.production
  else
    printf '\n%s=%s\n' "$1" "$2" >> .env.production
  fi
}

not_connected() {
  compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
select count(*) from worker_registry where desired_state = 'running' and status <> 'connected';
SQL
}

api() { # path [json-body]: authenticated orchestrator request
  compose exec -T -u 0 -e API_PATH="$1" -e API_BODY="${2:-}" orchestrator sh -ec '
    token=$(cat /run/converra-control/http-bearer-token)
    body_file=$(mktemp)
    printf "%s" "$API_BODY" > "$body_file"
    {
      printf "url = \"http://127.0.0.1:8080%s\"\n" "$API_PATH"
      printf "header = \"Authorization: Bearer %s\"\n" "$token"
      if [ -n "$API_BODY" ]; then
        printf "request = \"POST\"\nheader = \"Content-Type: application/json\"\ndata = \"@%s\"\n" "$body_file"
      fi
    } | curl --silent --show-error --config - --write-out "\n%{http_code}"
    rm -f "$body_file"
  ' </dev/null
}

# Set while services are down: the tag to fall back to, and whether to go back
# to it ("previous") or forward to the new release ("forward").
RESTORE_TAG=""
RESTORE_MODE=""

# After a failed release step, bring the app back up so WhatsApp and the inbox
# are not left offline.
# - Before the migration has run, the database is unchanged, so the previous
#   release is restarted.
# - Once it has run, the previous release can no longer start: its migration
#   step rejects migrations it does not know. So the new release, already
#   built and migrated, is started instead.
restore_previous() {
  [ -n "$RESTORE_TAG" ] || return 0
  local tag="$RESTORE_TAG" mode="$RESTORE_MODE"
  RESTORE_TAG=""
  if [ "$mode" = forward ]; then
    printf '\nERROR: release step failed after the migration. Starting the new release (%s) anyway...\n' "$tag" >&2
  else
    printf '\nERROR: release step failed. Restarting the previous release (%s)...\n' "$tag" >&2
  fi
  if (
    export APP_IMAGE_TAG="$tag" WORKER_IMAGE_TAG="$tag" WORKER_ARTIFACT_VERSION=""
    compose up -d nats api centrifugo orchestrator web api-router </dev/null
  ); then
    # Record it, so a later manual "compose up" starts this same release.
    [ "$mode" = forward ] && set_env APP_IMAGE_TAG "$tag"
    echo "The app is running again on $tag. Fix the error above, then run this script again." >&2
  else
    echo "Could not start the app automatically. Run:" >&2
    echo "  APP_IMAGE_TAG=$tag bash -c 'cd $(pwd) && docker compose --env-file .env.production -f compose.production.yml$([ -f compose.server.yml ] && echo ' -f compose.server.yml') up -d nats api centrifugo orchestrator web api-router'" >&2
  fi
}

# The documented release sequence (docs/deployment.md). It restarts the API
# and every worker, so there is a short outage. From the moment the
# orchestrator stops, any failing step restores the previous release.
release_app() { # previous-tag new-tag
  compose up -d postgres meilisearch
  RESTORE_TAG="$1" RESTORE_MODE=previous
  trap restore_previous ERR
  compose stop orchestrator
  compose run --rm -T worker-artifact-installer </dev/null
  compose run --rm -T migration </dev/null
  # The database now has the new schema: recovery must go forward.
  RESTORE_TAG="$2" RESTORE_MODE=forward
  compose run --rm -T worker-credential-provisioner </dev/null
  compose stop api centrifugo nats
  compose up -d --force-recreate nats
  compose up -d --force-recreate api centrifugo orchestrator
  # The documented sequence leaves the web container on its old image, so
  # frontend changes would never go live without this.
  compose up -d --force-recreate web
  # Only the remaining front services; a bare "up -d" would also touch
  # anything else defined in compose.
  compose up -d api-router proxy
  trap - ERR
  RESTORE_TAG=""
}

rollout() { # version
  say "Waiting for all workers to be connected"
  local waited=0 count
  until count=$(not_connected) && [ "$count" = "0" ]; do
    [ "$waited" -ge 180 ] && die "$count worker(s) are not connected. A rollout would fail and roll back.
Scan or delete those connections, then run this script again."
    sleep 10; waited=$((waited + 10))
  done

  local digest response code id
  digest=$(compose exec -T orchestrator cat "/var/lib/converra/worker-artifacts/$1/sha256" </dev/null | tr -d '[:space:]')
  say "Starting rollout to $1"
  response=$(api /rollouts "{\"target_artifact_version\":\"$1\",\"target_artifact_sha256\":\"$digest\"}")
  code=${response##*$'\n'}
  if [ "$code" = "422" ]; then
    echo "No running workers to upgrade: ${response%$'\n'*}"
    return 0
  fi
  [ "$code" = "202" ] || die "rollout not started (HTTP $code): ${response%$'\n'*}"
  id=$(printf '%s' "$response" | grep -oE '"id":"[^"]+"' | head -1 | cut -d'"' -f4)

  say "Rollout $id running"
  for _ in $(seq 1 180); do
    sleep 10
    response=$(api "/rollouts/$id")
    case "$response" in
      *'"result":"completed"'*) echo "Rollout completed."; return 0 ;;
      *'"result":"rolled_back"'*) die "rollout $id failed and was rolled back" ;;
      *'"phase":"halted"'*) die "rollout $id halted. See docs/deployment.md, worker-only rollout." ;;
      *'"result":"abandoned"'*) die "rollout $id was abandoned" ;;
    esac
    echo "  still running..."
  done
  die "rollout $id did not finish in 30 minutes"
}

main() {
  cd "$(dirname "${BASH_SOURCE[0]}")/.."
  [ -f .env.production ] || die ".env.production not found"
  exec 9>.git/deploy.lock
  flock -n 9 || die "another deploy is running"

  local marker=.git/deployed-commit before after changed tag
  [ -f "$marker" ] || git rev-parse HEAD > "$marker"
  before=$(cat "$marker")

  say "Pulling"
  git pull --ff-only origin main
  git submodule update --init --recursive
  after=$(git rev-parse HEAD)
  changed=$(git diff --name-only "$before" "$after")
  if [ -z "$changed" ]; then
    echo "Nothing new to deploy."
    return 0
  fi

  local worker=no app=no
  grep -qE '^(services/(whatsapp|shared)/|vendor/)' <<<"$changed" && worker=yes
  grep -qE '^(apps/|packages/|services/(orchestrator|shared)/|infrastructure/|compose\.production\.yml$|package\.json$|bun\.lock$)' <<<"$changed" && app=yes
  echo "app changed: $app, worker changed: $worker"

  # Unique per run: a tag or artifact version must never name different bytes.
  tag="git-$(git rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M)"

  if [ "$app" = yes ]; then
    local old_tag
    old_tag=$(docker inspect --format '{{.Config.Image}}' "$(compose ps -q api </dev/null)" | sed 's/.*://')
    [ -n "$old_tag" ] || die "could not read the running API image tag; is the stack up?"
    echo "Previous app tag (for rollback): $old_tag"
    export APP_IMAGE_TAG="$tag"
    # An empty version overrides any pinned one; the installer then names
    # the artifact after its digest.
    export WORKER_IMAGE_TAG="$tag" WORKER_ARTIFACT_VERSION=""
    if [ "$worker" = yes ]; then WORKER_ARTIFACT_VERSION="$tag"; fi
    compose config --quiet
    say "Building $tag"
    compose build --pull
    say "Releasing $tag"
    release_app "$old_tag" "$tag"
    set_env APP_IMAGE_TAG "$tag"
    say "Giving workers a minute to reconnect"
    sleep 60
  elif [ "$worker" = yes ]; then
    # Worker only: the app containers keep their current image and stay up.
    APP_IMAGE_TAG=$(docker inspect --format '{{.Config.Image}}' "$(APP_IMAGE_TAG=unused compose ps -q api </dev/null)" | sed 's/.*://')
    export APP_IMAGE_TAG WORKER_IMAGE_TAG="$tag" WORKER_ARTIFACT_VERSION="$tag"
    say "Building worker $tag"
    compose build --pull worker-artifact-installer
    compose run --rm -T worker-artifact-installer </dev/null
  fi

  if [ "$worker" = yes ]; then
    rollout "$tag"
    # A workspace that never took part in a rollout (a new one, or one with no
    # number yet) is spawned from the bootstrap artifact. Left at the first
    # install's bytes, its WhatsApp client goes stale and the pairing QR never
    # appears ("Client outdated (405)"), so it follows the last good rollout.
    # The orchestrator reads it at its next restart.
    set_env WORKER_BOOTSTRAP_ARTIFACT_VERSION "$tag"
  fi

  echo "$after" > "$marker"
  say "Deploy finished: $(git log --oneline -1)"
  compose ps
}

# Keep everything in functions and call main and exit on one line: git pull
# may replace this file while it runs, and bash reads it as it goes.
# DEPLOY_SH_NO_MAIN=1 only loads the functions (for testing).
[ "${DEPLOY_SH_NO_MAIN:-}" = 1 ] || { main "$@"; exit; }
