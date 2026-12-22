# Deploying SFGroup Executive

Nothing is deployed from a laptop. Every change goes through a pull request; merging into `main` is the release.

## What runs, and when

| When | What happens | Workflow |
| --- | --- | --- |
| Every pull request | Unit tests, page tests, deploy-script tests, then a full install, tests and build on a throwaway **Frappe 16** site. Nothing is deployed. | `checks-and-deploy.yml` |
| Merge into `main` | The same checks, then the build is sent to the **Koda test site** and checked; if it fails, the previous version is put back and the run is red. | `checks-and-deploy.yml` |
| Something is wrong on Koda | Actions › **Koda rollback** › Run workflow, type `rollback`. Running it again goes forward. Revert the bad pull request too, or the next merge deploys it again. | `rollback-koda.yml` |
| Every pull request and push | Scan for anything that must not be public: files, pull request title and description, commit messages. A match fails the checks. | `checks-and-deploy.yml`, `scripts/scan_sensitive.py` |
| SF Group site | Installs from this repository's `main`. Its admin clicks **Deploy** in Frappe Cloud as usual; no key to Frappe Cloud is kept here. | — |

## How a Koda deploy works (`scripts/deploy_koda.sh`)

- GitHub builds the page files and sends one package; Koda never pulls from GitHub and holds no GitHub key.
- The Actions key on Koda can run this one script and nothing else (a forced command with `restrict` in `authorized_keys`).
- The package must match the sha256 GitHub sends, must not contain `..` or absolute paths, and every page file it lists must be inside it.
- The previous copy is kept (`apps-src/.sfgroup_executive.previous`) together with its page files, so a browser still showing the old page keeps working.
- Only this app is updated (`sfgroup_executive.deploy.migrate_app`), never `bench migrate`, which re-syncs every app on the site.
- The web server is reloaded gracefully (no downtime). The job workers and scheduler restart only when `hooks.py` changed: workers get up to 10 minutes to finish the job in hand, the scheduler 15 seconds (it only queues jobs and ignores the polite stop signal).
- After the swap: the site must answer, every page file must load, and the dashboard's records must exist. Otherwise the previous copy goes back.

The installed copy on the server does not update itself: after changing `scripts/deploy_koda.sh`, copy it over the installed one on Koda by hand (the forced command in `authorized_keys` names the path). The site's name is not in the script: it is one line in `/opt/sfge_deploy/site` on the server, which must exist before the script is copied. Run `check` there (or over the Actions key) to see what the script finds; it changes nothing.

## This repository is public

Everything here can be read by anyone: code, comments, test data, commit messages, pull request titles and descriptions. Never put real figures, people's names, server or site addresses, or keys in any of them; tests use invented figures. The scan above catches the known cases, but it only fails the checks after the text is already visible, so check before posting. `main` accepts changes through pull requests whose checks pass.

## Repository secrets

`KODA_HOST`, `KODA_DEPLOY_KEY` (private half of the Actions key) and `KODA_KNOWN_HOSTS` (`ssh-keyscan -t ed25519 <host>`). Without them the deploy step is skipped with a notice. `SENSITIVE_PATTERNS`: the scan's patterns, one regular expression per line (a secret, so the list is not published).

## Koda is a test site

Never give Koda anything meant for production. It uses its own `koda:` service key on the gateway, never the SF Group key; delete the `koda:` entry from the gateway's `SERVICE_KEYS` when testing ends. After the server is reinstalled, set up the Actions key, the script and `/opt/sfge_deploy/site` again, and replace the GitHub secrets (same names). The server's address and access notes are kept outside this repository.

## First install on a new site

`scripts/deploy_koda.sh` only updates an installed app. The first install is by hand: see INSTALL.md (Frappe Cloud), or for a hand-built bench, add the app to `apps.txt`, run `bench --site <site> clear-cache`, then `install-app` (and check the output says "Updating DocTypes for sfgroup_executive").
