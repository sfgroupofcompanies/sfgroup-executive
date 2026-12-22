# SFGroup Executive

The SF Group Executive dashboard inside ERPNext: a desk page, **Executive dashboard** (`/app/executive-dashboard`), with the same Overview, Finance and Operations figures as the SF Executive phone app.

- **Figures** come from the SF Executive gateway, the same one the phone uses, so the two always agree. This app holds no subsidiary ERPNext keys; it holds one read-only *service key* for the gateway.
- **Who sees it:** ERPNext users with the role **Executive Dashboard** can open the page. The role is the whole of the access: a role holder sees every company and every section (P&L, billing, inventory). Access is managed here in ERPNext only; no phone app account is needed, and the phone app's own accounts are not used by this page.
- **Read-only.** The app writes nothing to ERPNext beyond its own settings record.

Install: see [INSTALL.md](INSTALL.md). Local development: see [dev/README.md](dev/README.md).

## Tests

```bash
npm test                                                     # the page's rules, models, loader and charts (node:test)
python -m pytest tests/test_gateway_client.py -q             # the gateway client (no bench needed)
bench --site <site> run-tests --app sfgroup_executive        # role, page, settings and API checks (needs a bench)
```

## Keeping it in step with the phone app

`sfgroup_executive/public/js/executive/rules/` is **generated** from the phone app's `src/utils` by `npm run port-rules -- "<path to Mobile/sf-executive>"`, tests included. Never edit those files by hand: change the phone app, re-run the port and run `npm test`. The screens (`tabs/`, `ui/`) are drawn separately for desktop, so a design change on the phone has to be made here too.

## Releasing

Install from the `main` branch: it is the released version. Changes go through pull requests whose checks pass; merging also updates the test site. See [DEPLOY.md](DEPLOY.md). This repository is public: never put real figures, names, server addresses or keys in code, tests, commits or pull requests.
