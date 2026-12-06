# Local test bench

How the page was checked on 6 Dec 2026: on an existing Frappe bench (WSL Ubuntu), with this repo linked in live. Not for production.

## Add the app to a bench

```bash
cd ~/frappe-bench                                    # Frappe 15 (ERPNext optional)
ln -s /mnt/c/Users/<you>/sfgroup_executive apps/sfgroup_executive
./env/bin/pip install -e apps/sfgroup_executive
tail -c1 sites/apps.txt | od -c                       # must end in \n, or the next line joins the last app's name
echo sfgroup_executive >> sites/apps.txt
bench build --app sfgroup_executive
bench --site <site> install-app sfgroup_executive
bench --site <site> set-config allow_tests true
bench --site <site> run-tests --app sfgroup_executive   # 12 tests
```

**Restart the web server after the `pip install`.** A `bench start` / `frappe serve` that was already running cannot import the new app, and every request on every site of that bench then fails with `ModuleNotFoundError: No module named 'sfgroup_executive'`. In dev mode, touching any Python file of frappe makes the server reload.

## Point it at a local gateway

Run a gateway copy with throwaway files, never a real account or the live database:

```bash
DEBUG=false USERS_DB_PATH=<tmp>/users.db AUDIT_LOG_PATH=<tmp>/audit.log SERVICE_KEYS="dev:<32+ char key>" \
  python -m uvicorn app.main:app --host 0.0.0.0 --port 8091
# no gateway account needed: the Executive Dashboard role on the ERPNext side is the whole access (16 Dec 2026)
```

Then in **SF Executive Settings**: gateway URL `http://localhost:8091` (WSL reaches Windows on localhost), the service key, timeout 170. Give the test user the **Executive Dashboard** role.

## Frappe 16

The Python side installs and its 12 tests pass on Frappe 16.61 (`pip install --no-deps -e`, since `pyproject.toml` pins `frappe>=15,<16`). `bench build` on 16 needs Node 24 or newer.
