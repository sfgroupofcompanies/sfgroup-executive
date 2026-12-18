"""Pack the app as built on the CI bench, for scripts/deploy_koda.sh.

    python scripts/package_build.py <bench folder> <repo folder> <output .tgz>

The package holds sfgroup_executive/ = the committed source (git archive HEAD, so nothing untracked rides along),
plus the page files `bench build` made (public/dist) and .bundles.json: this app's entries from the bench's
assets.json and assets-rtl.json, which the server copies into its own. Prints the package's sha256.
"""
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile

APP = "sfgroup_executive"


def main(bench: str, repo: str, out: str) -> str:
	work = tempfile.mkdtemp()
	try:
		src = subprocess.run(["git", "-C", repo, "archive", "--format=tar", f"--prefix={APP}/", "HEAD"],
			check=True, capture_output=True).stdout
		tarfile.open(fileobj=io.BytesIO(src)).extractall(work, filter="data")
		dist = os.path.join(bench, "apps", APP, APP, "public", "dist")
		if not os.path.isdir(dist):
			sys.exit(f"no built page files in {dist}: run bench build --app {APP} first")
		shutil.copytree(dist, os.path.join(work, APP, APP, "public", "dist"), dirs_exist_ok=True)
		bundles = {}
		for key, name in (("assets", "assets.json"), ("rtl", "assets-rtl.json")):
			path = os.path.join(bench, "sites", "assets", name)
			data = json.load(open(path)) if os.path.exists(path) else {}
			bundles[key] = {k: v for k, v in data.items() if f"/assets/{APP}/" in str(v)}
		if not bundles["assets"]:
			sys.exit(f"assets.json lists no page files of {APP}")
		for f in list(bundles["assets"].values()) + list(bundles["rtl"].values()):
			if not os.path.isfile(os.path.join(work, APP, APP, "public", f[len(f"/assets/{APP}/"):])):
				sys.exit(f"{f} is listed but was not built")
		json.dump(bundles, open(os.path.join(work, APP, ".bundles.json"), "w"), indent=1)
		with tarfile.open(out, "w:gz") as tar:
			tar.add(os.path.join(work, APP), arcname=APP)
	finally:
		shutil.rmtree(work, ignore_errors=True)
	return hashlib.sha256(open(out, "rb").read()).hexdigest()


if __name__ == "__main__":
	print(main(*sys.argv[1:4]))
