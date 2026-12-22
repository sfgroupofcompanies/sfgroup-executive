#!/bin/bash
# Deploy the SF Executive dashboard app (sfgroup_executive) to the Koda TEST site, check it, and roll back if it fails.
#
# GitHub Actions (.github/workflows/checks-and-deploy.yml) builds the app on a throwaway Frappe 16 site, packs it with
# its page files, and sends the package over SSH. Koda never pulls from GitHub and holds no GitHub key. On the server
# this file is installed outside the web folders, and the Actions key in the deploy user's authorized_keys may run
# nothing else:
#   command="<installed script>",restrict ssh-ed25519 AAAA... github-actions-sfge-deploy
# The site's name is not in this file: it is the one line in /opt/sfge_deploy/site on the server.
# A change to this file in the repo does NOT update the installed copy: copy it to the server by hand.
#
# Commands (the SSH command, or arguments when run by hand on the server):
#   check                      look only: what was found, what is missing. Changes nothing.
#   deploy <commit> <sha256>   the package (tar.gz) arrives on stdin; its sha256 must match
#   rollback                   put the previous version back (run it again to go forward again)
#
# What a deploy touches, and nothing else:
#   - <sites>/apps-src/sfgroup_executive (the previous copy is kept as .sfgroup_executive.previous)
#   - this app's entries in assets/assets.json and assets-rtl.json (other apps' entries are left as they are)
#   - `bench execute sfgroup_executive.deploy.migrate_app`: this app's patches, records, role and desk tile only
#     (never `bench migrate`: that re-syncs every app on the site and takes over half an hour on Koda)
#   - caches for page files and desk tiles; a graceful web reload (HUP: no downtime); the background containers are
#     restarted only when hooks.py changed
# If anything fails once the new copy is in place, the previous copy is put back and the job ends red with the error.
# The first install of the app is done by hand (see DEPLOY.md); this script only updates an installed app.
set -uo pipefail

APP=sfgroup_executive
BENCH=/home/frappe/frappe-bench # inside the containers
ROOT=${DEPLOY_ROOT:-}           # only for scripts/test_deploy_koda.sh
STATE=$ROOT/opt/sfge_deploy
SITE=$(head -n 1 "$STATE/site" 2> /dev/null | tr -d '[:space:]')
URL=${DEPLOY_URL:-https://$SITE}
LOCK=$ROOT/run/sfge_deploy.lock
MAX_BYTES=60000000

read -r CMD SHA SUM EXTRA <<< "${SSH_ORIGINAL_COMMAND:-${*:-}}"
CMD=${CMD:-} SHA=${SHA:-} SUM=${SUM:-} EXTRA=${EXTRA:-}
BACKEND="" SITES="" ASSETS="" LIVE="" PREV=""
BACKGROUND=()

say() { echo "$*"; }
err() { echo "::error::$*"; }
log() { mkdir -p "$STATE"; echo "$(date '+%F %T') $CMD ${SHA:0:12} $*" >> "$STATE/deploy.log"; }
die() { err "$1"; log "FAILED: $1"; exit 1; }
mount_of() { docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$2\"}}{{.Source}}{{end}}{{end}}" "$1"; }
bench_do() { timeout "$1" docker exec -w "$BENCH" "$BACKEND" bench --site "$SITE" "${@:2}"; }

# --- find the site's containers and folders from Docker (reads only) ---
find_site() {
	local c project
	[[ $SITE =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || { err "write the site's name in $STATE/site first (DEPLOY.md)"; return 1; }
	for c in $(docker ps --filter label=com.docker.compose.service=backend --format '{{.Names}}'); do
		if docker exec "$c" test -d "$BENCH/sites/$SITE" 2> /dev/null; then BACKEND=$c; break; fi
	done
	[ -n "$BACKEND" ] || { err "no running backend container serves $SITE"; return 1; }
	project=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$BACKEND")
	mapfile -t BACKGROUND < <(docker ps --filter "label=com.docker.compose.project=$project" \
		--format '{{.Names}} {{.Label "com.docker.compose.service"}}' | awk '$2 ~ /^(queue|scheduler|worker)/ {print $1 ":" $2}')
	SITES=$ROOT$(mount_of "$BACKEND" "$BENCH/sites")
	ASSETS=$ROOT$(mount_of "$BACKEND" "$BENCH/assets")
	[ "$SITES" != "$ROOT" ] && [ -d "$SITES" ] || { err "cannot find the sites folder of $BACKEND"; return 1; }
	[ "$ASSETS" != "$ROOT" ] && [ -f "$ASSETS/assets.json" ] || { err "cannot find assets.json of $BACKEND"; return 1; }
	LIVE=$SITES/apps-src/$APP
	PREV=$SITES/apps-src/.$APP.previous
	grep -qx "$APP" "$SITES/apps.txt" || { err "$APP is not in apps.txt: install it by hand first (DEPLOY.md)"; return 1; }
	[ -f "$LIVE/$APP/hooks.py" ] || { err "$LIVE is missing: install it by hand first (DEPLOY.md)"; return 1; }
}

# --- point assets.json / assets-rtl.json at the page files of the copy in $1 (this app's entries only) ---
apply_bundles() {
	python3 - "$1/.bundles.json" "$ASSETS/assets.json" "$ASSETS/assets-rtl.json" "$APP" << 'PY'
import json, os, sys
src, main, rtl, app = sys.argv[1:]
want = json.load(open(src))
for path, key in ((main, "assets"), (rtl, "rtl")):
    cur = json.load(open(path)) if os.path.exists(path) else {}
    cur = {k: v for k, v in cur.items() if f"/assets/{app}/" not in str(v)}
    cur.update(want.get(key, {}))
    tmp = path + ".sfge.tmp"
    with open(tmp, "w") as f:
        json.dump(cur, f, indent=4)
    os.replace(tmp, path)
PY
}

hooks_changed() { ! cmp -s "$LIVE/$APP/hooks.py" "$PREV/$APP/hooks.py"; }

reload_web() { timeout 60 docker kill -s HUP "$BACKEND" > /dev/null; }

restart_background() {
	local c
	local grace
	for c in "${BACKGROUND[@]}"; do
		# workers get 10 min to finish the job in hand; the scheduler only queues jobs and,
		# running as the container's main process, ignores SIGTERM: a long wait only delays the deploy
		case "${c#*:}" in scheduler*) grace=15 ;; *) grace=600 ;; esac
		timeout 700 docker restart -t "$grace" "${c%%:*}" > /dev/null || return 1
	done
}

site_ok() {
	local i f
	for i in $(seq 1 12); do
		curl -fsS -m 15 "$URL/api/method/ping" 2> /dev/null | grep -q pong && break
		[ "$i" = 12 ] && { err "the site does not answer $URL/api/method/ping"; return 1; }
		sleep 5
	done
	for f in $(python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(' '.join(list(d.get('assets',{}).values())+list(d.get('rtl',{}).values())))" "$LIVE/.bundles.json"); do
		curl -fsS -m 30 -o /dev/null "$URL$f" || { err "page file $f does not load"; return 1; }
	done
}

# migrate + caches + reload for whatever copy is live now
activate() {
	bench_do 900 execute "$APP.deploy.migrate_app" || { err "migrate_app failed"; return 1; }
	bench_do 120 execute "$APP.deploy.clear_caches" > /dev/null || { err "clearing caches failed"; return 1; }
	reload_web || { err "the web server did not take the reload"; return 1; }
	if hooks_changed; then
		say "hooks.py changed: restarting the background containers (a running job gets 10 minutes)"
		restart_background || { err "the background containers did not restart"; return 1; }
	fi
	site_ok
}

swap() { # live <-> previous
	local tmp=$SITES/apps-src/.$APP.swap
	rm -rf "$tmp"
	mv "$LIVE" "$tmp" && mv "$PREV" "$LIVE" && mv "$tmp" "$PREV"
}

do_check() {
	find_site || exit 1
	say "ok  backend $BACKEND; background: ${BACKGROUND[*]%%:*}"
	say "ok  live copy $LIVE ($(cat "$LIVE/.commit" 2> /dev/null || echo 'installed by hand'))"
	[ -d "$PREV" ] && say "ok  previous copy $(cat "$PREV/.commit" 2> /dev/null || echo 'installed by hand')" || say "--  no previous copy yet"
	docker exec "$BACKEND" "$BENCH/env/bin/python" -c "import $APP" || { err "$APP does not import in $BACKEND"; exit 1; }
	say "ok  $APP imports in $BACKEND"
	for tool in python3 curl tar sha256sum flock cmp; do command -v "$tool" > /dev/null || { err "$tool is not installed"; exit 1; }; done
	say "Ready to deploy"
}

do_deploy() {
	[[ $SHA =~ ^[0-9a-f]{40}$ ]] || die "the commit must be a 40-character id"
	[[ $SUM =~ ^[0-9a-f]{64}$ ]] || die "the package sha256 must be 64 hex characters"
	find_site || die "the site's containers or folders were not found; nothing was changed"
	local pkg=$STATE/incoming.tgz stage=$STATE/stage
	mkdir -p "$STATE"
	head -c $((MAX_BYTES + 1)) > "$pkg"
	[ "$(stat -c %s "$pkg")" -le $MAX_BYTES ] || die "the package is larger than $MAX_BYTES bytes; nothing was changed"
	[ "$(sha256sum "$pkg" | cut -d' ' -f1)" = "$SUM" ] || die "the package does not match its sha256; nothing was changed"
	if tar -tzf "$pkg" | grep -qE '(^/|(^|/)\.\.(/|$))'; then die "the package has unsafe paths; nothing was changed"; fi
	rm -rf "$stage" && mkdir -p "$stage"
	tar -xzf "$pkg" -C "$stage" --no-same-owner --no-same-permissions || die "the package does not unpack; nothing was changed"
	local new=$stage/$APP
	[ -f "$new/$APP/hooks.py" ] && [ -f "$new/.bundles.json" ] || die "the package is not a $APP build; nothing was changed"
	python3 - "$new" "$APP" << 'PY' || die "the package's page files are incomplete; nothing was changed"
import json, os, sys
root, app = sys.argv[1:]
d = json.load(open(os.path.join(root, ".bundles.json")))
files = list(d.get("assets", {}).values()) + list(d.get("rtl", {}).values())
assert files, "no page files listed"
for f in files:
    assert f.startswith(f"/assets/{app}/dist/"), f
    assert os.path.isfile(os.path.join(root, app, "public", f[len(f"/assets/{app}/"):])), f
PY
	echo "$SHA" > "$new/.commit"
	# keep the live copy's page files too, so a browser still showing the old page can finish loading it
	[ -d "$LIVE/$APP/public/dist" ] && cp -rn "$LIVE/$APP/public/dist/." "$new/$APP/public/dist/" 2> /dev/null
	chown -R "$(stat -c %u:%g "$LIVE")" "$new"

	rm -rf "$PREV" && mv "$LIVE" "$PREV" && mv "$new" "$LIVE" || die "could not put the new copy in place"
	say "new copy in place: ${SHA:0:12} (previous kept)"
	apply_bundles "$LIVE" || { err "updating assets.json failed"; rollback_now; }
	if activate; then
		log "deployed"; say "Deployed ${SHA:0:12} and checked."; exit 0
	fi
	rollback_now
}

rollback_now() { # called when a deploy failed after the swap
	err "the new copy did not work: putting the previous copy back"
	swap && apply_bundles "$LIVE" && activate && { log "FAILED, rolled back"; say "Previous copy is back and answers."; exit 1; }
	log "FAILED, rollback failed too"; err "the rollback failed too: check the site by hand"; exit 2
}

do_rollback() {
	find_site || die "the site's containers or folders were not found; nothing was changed"
	[ -f "$PREV/$APP/hooks.py" ] || die "there is no previous copy to go back to"
	[ -f "$PREV/.bundles.json" ] || die "the previous copy was installed by hand and has no page-file list; nothing was changed"
	swap || die "could not swap the copies"
	SHA=$(cat "$LIVE/.commit" 2> /dev/null || echo unknown)
	apply_bundles "$LIVE" && activate || die "the previous copy is in place but did not pass the checks"
	log "rolled back"; say "Rolled back to ${SHA:0:12}. Run rollback again to go forward."
}

mkdir -p "$(dirname "$LOCK")"
exec 9> "$LOCK"
flock -w 600 9 || { err "another deploy is still running"; exit 1; }
trap '' HUP PIPE # a lost connection must not stop a deploy halfway: finish it, or roll it back

case "$CMD" in
	check) do_check ;;
	deploy) do_deploy ;;
	rollback) do_rollback ;;
	*) err "unknown command '$CMD' (check | deploy <commit> <sha256> | rollback)"; exit 1 ;;
esac
