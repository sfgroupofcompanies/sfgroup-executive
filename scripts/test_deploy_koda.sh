#!/bin/bash
# Runs scripts/deploy_koda.sh against a fake server in a temporary folder: stand-in `docker` and `curl` commands, the
# site's folders under DEPLOY_ROOT. Nothing real is touched. Run: bash scripts/test_deploy_koda.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=$HERE/deploy_koda.sh
APP=sfgroup_executive
PASS=0 FAIL=0

ok() { PASS=$((PASS + 1)); echo "ok    $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL  $1"; [ -f "$OUT" ] && sed 's/^/      /' "$OUT" | tail -15; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

setup() {
	T=$(mktemp -d)
	export DEPLOY_ROOT=$T DEPLOY_URL=http://koda.test
	OUT=$T/out
	SITES=$T/data/sites ASSETS=$T/data/assets LIVE=$T/data/sites/apps-src/$APP PREV=$T/data/sites/apps-src/.$APP.previous
	mkdir -p "$SITES/apps-src" "$ASSETS" "$T/bin" "$T/run" "$T/opt/sfge_deploy"
	echo erp.example.test > "$T/opt/sfge_deploy/site"
	printf 'frappe\nerpnext\n%s\n' $APP > "$SITES/apps.txt"
	mkdir -p "$LIVE/$APP/public/dist/js"
	echo 'app_name = "sfgroup_executive"' > "$LIVE/$APP/hooks.py"
	echo old > "$LIVE/$APP/public/dist/js/executive.bundle.OLD.js"
	echo '{"assets": {"executive.bundle.js": "/assets/sfgroup_executive/dist/js/executive.bundle.OLD.js"}, "rtl": {}}' > "$LIVE/.bundles.json"
	echo 1111111111111111111111111111111111111111 > "$LIVE/.commit"
	echo '{"other.bundle.js": "/assets/other/dist/js/other.js", "executive.bundle.js": "/assets/sfgroup_executive/dist/js/executive.bundle.OLD.js"}' > "$ASSETS/assets.json"
	echo '{}' > "$ASSETS/assets-rtl.json"
	: > "$T/calls"

	cat > "$T/bin/docker" << 'EOF'
#!/bin/bash
echo "docker $*" >> "$DEPLOY_ROOT/calls"
case "$1" in
	ps)
		case "$*" in
			*service=backend*) echo be ;;
			*project=proj*) printf 'be backend\nq1 queue-short\nsch scheduler\nfe frontend\n' ;;
		esac ;;
	inspect)
		case "$*" in
			*'frappe-bench/sites"'*) echo /data/sites ;;
			*'frappe-bench/assets"'*) echo /data/assets ;;
			*compose.project*) echo proj ;;
		esac ;;
	exec)
		case "$*" in
			*"execute sfgroup_executive.deploy.migrate_app"*) [ -f "$DEPLOY_ROOT/migrate_fails" ] && { rm "$DEPLOY_ROOT/migrate_fails"; exit 1; }; echo migrated ;;
			*"execute sfgroup_executive.deploy.clear_caches"*) echo cleared ;;
		esac
		exit 0 ;;
	kill|restart) exit 0 ;;
esac
EOF
	cat > "$T/bin/curl" << 'EOF'
#!/bin/bash
url=${@: -1}
case "$url" in
	*/api/method/ping) echo '{"message":"pong"}' ;;
	*/assets/sfgroup_executive/*) test -f "$DEPLOY_ROOT/data/sites/apps-src/sfgroup_executive/sfgroup_executive/public/${url#*/assets/sfgroup_executive/}" || exit 22 ;;
	*) exit 22 ;;
esac
EOF
	chmod +x "$T/bin/docker" "$T/bin/curl"
	export PATH="$T/bin:$PATH"
}

# package <dir> [hooks text] [unsafe]: a build of the app with one new page file
package() {
	local p=$T/pkg/$1
	mkdir -p "$p/$APP/$APP/public/dist/js"
	echo "${2:-app_name = \"sfgroup_executive\"}" > "$p/$APP/$APP/hooks.py"
	echo new > "$p/$APP/$APP/public/dist/js/executive.bundle.NEW.js"
	echo '{"assets": {"executive.bundle.js": "/assets/sfgroup_executive/dist/js/executive.bundle.NEW.js"}, "rtl": {}}' > "$p/$APP/.bundles.json"
	tar -czf "$T/$1.tgz" -C "$p" $APP
	sha256sum "$T/$1.tgz" | cut -d' ' -f1
}

SHA=abcdefabcdefabcdefabcdefabcdefabcdefabcd
run() { bash "$SCRIPT" "$@" > "$OUT" 2>&1; }
deploy() { bash "$SCRIPT" deploy "$SHA" "$2" < "$T/$1.tgz" > "$OUT" 2>&1; }

setup
run check; check "check finds the site and changes nothing" '[ $? = 0 ] && grep -q "Ready to deploy" "$OUT" && [ ! -d "$PREV" ]'

setup
sum=$(package good)
deploy good "$sum"; rc=$?
check "good package deploys" '[ $rc = 0 ] && grep -q "Deployed abcdefabcdef" "$OUT"'
check "  the new copy is live and the old one kept" '[ "$(cat "$LIVE/.commit")" = $SHA ] && [ "$(cat "$PREV/.commit")" = 1111111111111111111111111111111111111111 ]'
check "  assets.json points at the new page file and keeps other apps" 'grep -q NEW.js "$ASSETS/assets.json" && grep -q other.js "$ASSETS/assets.json" && ! grep -q OLD.js "$ASSETS/assets.json"'
check "  the old page file stays for browsers on the old page" '[ -f "$LIVE/$APP/public/dist/js/executive.bundle.OLD.js" ]'
check "  only this app is migrated, the web server reloaded, background left alone" 'grep -q "migrate_app" "$T/calls" && ! grep -q "bench --site .* migrate$" "$T/calls" && grep -q "kill -s HUP be" "$T/calls" && ! grep -q "docker restart" "$T/calls"'

setup
sum=$(package hooks 'app_name = "sfgroup_executive"  # changed')
deploy hooks "$sum"; rc=$?
check "changed hooks.py restarts the queue (jobs may finish) and the scheduler (short wait: it ignores SIGTERM), never the frontend" '[ $rc = 0 ] && grep -q "restart -t 600 q1" "$T/calls" && grep -q "restart -t 15 sch" "$T/calls" && ! grep -q "restart -t 600 sch" "$T/calls" && ! grep -q "restart -t 600 fe" "$T/calls"'

setup
sum=$(package good)
deploy good "0000000000000000000000000000000000000000000000000000000000000000"; rc=$?
check "wrong sha256 is refused and nothing changes" '[ $rc = 1 ] && grep -q "does not match its sha256" "$OUT" && [ ! -d "$PREV" ] && grep -q OLD.js "$ASSETS/assets.json"'

setup
mkdir -p "$T/evil/x" && echo bad > "$T/evil/x/f"
tar -czf "$T/evil.tgz" -C "$T/evil" --transform 's,^x,../x,' x 2> /dev/null
sum=$(sha256sum "$T/evil.tgz" | cut -d' ' -f1)
deploy evil "$sum"; rc=$?
check "a package with ../ paths is refused" '[ $rc = 1 ] && grep -q "unsafe paths" "$OUT" && [ ! -d "$PREV" ]'

setup
package incomplete > /dev/null
rm "$T/pkg/incomplete/$APP/$APP/public/dist/js/executive.bundle.NEW.js"
tar -czf "$T/incomplete.tgz" -C "$T/pkg/incomplete" $APP
sum=$(sha256sum "$T/incomplete.tgz" | cut -d' ' -f1)
deploy incomplete "$sum"; rc=$?
check "a package missing a listed page file is refused" '[ $rc = 1 ] && grep -q "incomplete" "$OUT" && [ ! -d "$PREV" ]'

setup
sum=$(package good)
touch "$T/migrate_fails"
deploy good "$sum"; rc=$?
check "a failed update puts the previous copy back and ends red" '[ $rc = 1 ] && grep -q "Previous copy is back" "$OUT" && [ "$(cat "$LIVE/.commit")" = 1111111111111111111111111111111111111111 ] && grep -q OLD.js "$ASSETS/assets.json"'

setup
sum=$(package good)
deploy good "$sum" > /dev/null
run rollback; rc=$?
check "rollback goes back to the previous copy" '[ $rc = 0 ] && [ "$(cat "$LIVE/.commit")" = 1111111111111111111111111111111111111111 ] && grep -q OLD.js "$ASSETS/assets.json"'
run rollback; rc=$?
check "rollback again goes forward" '[ $rc = 0 ] && [ "$(cat "$LIVE/.commit")" = $SHA ] && grep -q NEW.js "$ASSETS/assets.json"'

setup
run rollback; rc=$?
check "rollback with no previous copy is refused" '[ $rc = 1 ] && grep -q "no previous copy" "$OUT"'

setup
SSH_ORIGINAL_COMMAND="rm -rf /" bash "$SCRIPT" > "$OUT" 2>&1; rc=$?
check "any other command is refused" '[ $rc = 1 ] && grep -q "unknown command" "$OUT"'
bash "$SCRIPT" deploy notacommit abc < /dev/null > "$OUT" 2>&1; rc=$?
check "a bad commit id is refused" '[ $rc = 1 ] && grep -q "40-character" "$OUT"'

setup
sed -i "/^$APP$/d" "$SITES/apps.txt"
run check; rc=$?
check "an app that is not installed is not deployed" '[ $rc = 1 ] && grep -q "install it by hand first" "$OUT"'

setup
mkdir -p "$PREV/$APP" && echo 'app_name = "x"' > "$PREV/$APP/hooks.py"
run rollback; rc=$?
check "rollback to a hand-installed copy without a page-file list is refused before any change" '[ $rc = 1 ] && grep -q "installed by hand" "$OUT" && [ "$(cat "$LIVE/.commit")" = 1111111111111111111111111111111111111111 ]'

setup
rm "$T/opt/sfge_deploy/site"
run check; rc=$?
check "without the site's name nothing is deployed" '[ $rc = 1 ] && grep -q "write the site.s name" "$OUT"'

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
