# Installing SFGroup Executive on the SF Group ERPNext

For whoever installs custom apps on the SF Group Frappe Cloud bench (the same path as `sf_contracts` and `access_guard`). Nothing here touches any subsidiary's ERPNext.

## Before you start

1. The SF Executive gateway must already have the service-key change live, including the 16 Dec 2026 change that gives role holders full access without a phone app account (the repo `sfgrouptz/sf-executive-app`, deployed on Vercel), and the owner must have set `SERVICE_KEYS` there in the form `sfgroup:<key>`. the owner generates the key:
   ```bash
   python -c "import secrets;print(secrets.token_urlsafe(48))"
   ```
2. The app repo is public: `https://github.com/sfgroupofcompanies/sfgroup-executive`, branch `main`. No GitHub access is needed to install it. The app inside the repo is named `sfgroup_executive`.

## Install (Frappe Cloud)

1. In the Frappe Cloud dashboard, open the bench group that hosts the SF Group site. Under **Apps**, choose **Add App** and add it from the public URL `https://github.com/sfgroupofcompanies/sfgroup-executive` (branch `main`).
2. **Deploy** the bench group so the new app is built.
3. On the SF Group site, under **Apps**, choose **Install App** and pick **SFGroup Executive**. This runs the migration: it creates the role **Executive Dashboard**, the page, the **SF Executive Settings** record and the **Executive** workspace.

## Install (self-hosted bench)

```bash
bench get-app https://github.com/sfgroupofcompanies/sfgroup-executive --branch main
bench --site <site> install-app sfgroup_executive
bench build --app sfgroup_executive
bench restart
```

## After install (System Manager, in ERPNext)

1. Open **SF Executive Settings**:
   - **Gateway URL:** the gateway's `https://` address, from the owner (no trailing `/api`).
   - **Service key:** the key part only (the text after `sfgroup:`).
   - **Timeout:** leave at 110. It is how long one read waits for the gateway. Reads run as background jobs on the site's **long** queue, so the site's web request limit does not apply, and the dashboard never holds a web worker while it waits: the page asks for a read, gets an answer at once, and is told through Frappe's live updates when the figures are ready (with a check every few seconds in case live updates are off).
2. Check the site has at least one background worker on the **long** queue (Frappe Cloud runs one by default). One open page runs at most 2 reads at a time, so it holds at most 2 background jobs; most reads take about a second because the gateway prepares the usual periods ahead of time, and a period nobody has opened yet can take up to about a minute.
3. Give the role **Executive Dashboard** to each executive (User › Roles).
   That role is the whole of the access: every company and every section (P&L, billing, inventory). To take someone's access away, remove the role. No phone app account is needed.
4. Check: an executive opening ERPNext lands on the dashboard; the header shows "● Live" with a time.

## If something is wrong

- "The dashboard is not connected yet": the settings are empty, or the key does not match the gateway's `SERVICE_KEYS`.
- "No access yet — ask the administrator": the person's ERPNext user has no email address; add one.
- "Not updated": the gateway or ERPNext did not answer in time; Try again. The gateway prepares the usual periods through the day, so those are fast.
- The page stays on "Updating" for minutes and then says "Not updated": no background worker is taking jobs from the **long** queue. Check the site's background workers (Frappe Cloud: the bench's processes; self-hosted: `bench doctor`).

Failed reads also leave an entry in ERPNext's **Error Log**, titled "Executive dashboard: ...", at most one per kind every 10 minutes.

## Removing it

Uninstall the app from the site in Frappe Cloud. It created only its role, page, workspace and settings record; no other data is changed. Remove the key from the gateway's `SERVICE_KEYS` afterwards.
