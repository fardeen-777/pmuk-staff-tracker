# PMUK Staff Tracker (v2.4.0)

Web-based, login-driven roster system for PMUK MF field offices (Region → Area → Branch, plus Region Offices and Area Offices). Built from `PMUK_Staff_Tracker_Web_Spec_v1.0.md`. Replaces the 19 SharePoint region trackers and the Excel master tracker.

Two modes, same app:

| Mode | When | Data |
|---|---|---|
| **Database** (Phase 2) | `.env.production` has the Supabase URL and key | One shared Postgres database (Supabase). Everyone sees the same roster; changes show on other devices within 15 seconds. |
| **Browser** (Phase 1 prototype) | no Supabase values | IndexedDB in this browser only, with Barishal demo data. |

## Phase 2 setup (free test hosting: Supabase + GitHub Pages)

1. **Database.** supabase.com → New project (Region: South Asia (Mumbai)). SQL Editor → New query → paste all of `supabase/setup.sql` → Run. It ends with “PMUK Staff Tracker database is ready”.
   Running it again **wipes all tracker data** (it recreates everything) — only do that to start over.
   **Updating a live database:** run the newest `supabase/update-*.sql` instead (update-2.4.6 works on v2.0 – v2.4.5). It adds new columns/tables and reloads the functions; data stays. (`scripts/make-sql.ts` builds both files from `schema.sql`; everything between the CODE markers is functions only.)
2. **Connect the app.** Supabase → Project Settings → API (or *Connect*): copy the Project URL and the anon / publishable key into `.env.production`.
3. **Host.** Push this folder to a public GitHub repo. Settings → Pages → Source: **GitHub Actions**. The `Deploy to GitHub Pages` workflow builds and publishes on every push to `main`: `https://<user>.github.io/<repo>/`.
4. **First sign-in.** `admin` / `Admin@2026`. The app asks for a new password straight away. Then Admin → Import → upload `MF_Field_Staff_Status_*.xlsx` → Replace everything. That creates the 605 manager logins (Admin → Users → Login list exports them).
5. **Keep it awake.** Free Supabase projects pause after ~7 days without use. `Keep database awake` (GitHub Actions) calls `api_ping` every 3 days. If it pauses anyway: Supabase dashboard → Restore project.

Moving to IT's server later: `supabase/setup.sql` is plain Postgres 15+ with pgcrypto, plus PostgREST (or Supabase self-hosted) in front; build the app with that URL and copy `dist/` to any web server. Admin → Data → Download backup gives a full JSON copy of every table.

### How the database is protected

- Tables live in schema `app`, which the API does not expose. The browser can only call the `public.api_*` functions; each checks the session token and the caller's role and scope (same rules as `src/data/scope.ts`).
- Passwords: bcrypt. A login still on its first password stores no hash; the default is worked out from the roster at sign-in. 5 wrong passwords lock a login for 10 minutes. Sessions last 12 hours (30 days with “Remember me”).
- The Supabase URL and anon key are public by design; they grant nothing without a session.
- Never commit roster or password files: `.gitignore` blocks `*.xlsx` / `*.csv`.

## Run it on your computer

```bash
npm install
npm run dev            # http://localhost:5173 (uses .env.local if present, otherwise browser mode)
npm run build          # dist/  — static files; database mode if .env.production is filled in
npm run build:single   # dist-single/index.html — one self-contained file
```

Requires Node 18+. To check the importer against real files:

```bash
npm run test:import -- path/to/MF_Field_Staff_Status_Oct_26.xlsx
```

## Where things are

| Path | What it does |
|---|---|
| `src/data/store.ts` | **Storage adapter.** The only module the screens use for data. Forwards to `store.remote.ts` (database) or `store.local.ts` (browser), picked in `src/config.ts`. |
| `src/data/store.remote.ts` | Database mode: calls the `api_*` functions, keeps the session token, polls for changes every 15 s, imports in 1,000-row chunks. |
| `src/data/store.local.ts` | Browser mode: login/session, scoped reads, every mutation, activity log, import, backup/restore, cross-tab events. |
| `src/data/backend.ts` | IndexedDB wrapper with an in-memory fallback. Used only by `store.local.ts`. |
| `supabase/schema.sql` | Database: tables, permission checks, `api_*` functions. `scripts/make-sql.ts` adds the seed and writes `supabase/setup.sql`. |
| `.github/workflows/` | `deploy.yml` (GitHub Pages), `keepalive.yml` (Supabase ping every 3 days). |
| `src/data/scope.ts` | §3 permissions (who can view/edit which office). Used by the store for enforcement and by the UI. |
| `src/data/types.ts` | §4 data model. |
| `src/data/designations.ts` | §4.3 default lists, program inference rules (§7.2), PME/PMF tag stripping. |
| `src/data/importer.ts` | §7.2 Excel import. Reads the "All" sheet layout **and** the 19 region tracker files. Pure; produces a preview plan. |
| `src/data/seed.ts` | §7.1 Barishal demo seed (invented names; IDs start with `09`). |
| `src/strings.ts` | Fixed UI text, ready for a Bangla copy. |
| `src/screens/*` | Login, Home (role-aware), Office roster, Search, Summaries, Activity log, Admin. |
| `src/lib/excel.ts` | SheetJS export; Staff IDs written as text cells. |

No component touches `localStorage`, `sessionStorage` or IndexedDB directly.

## What changed in v2.4.0

- **Permissions** tab (HO HRM only): switch Leave, Transfer, Resign, New hire, Delete, Edit details, Edit remarks, Mark as reviewed and Upload filled form on or off for BM, AM, RM, HR&Admin and HO Users — for all Regions, or one Region. Starts with BM / AM / RM off for the first five. Off = the button goes and that person's validation step drops out; the work falls to HR&Admin.
- **Dates**: transfers and resignations take the application date (today or earlier) and an optional suggested date; HO HRM sets the effective date when validating. HO HRM's own: application date optional, effective date required.
- **Edits** go straight through; HO HRM gets a notification when a name, Staff ID, date of birth, joining date or designation changes. Pencil on the Remarks cell for quick remarks.
- **Records with status** on Transfers, Resignations (+ Removed tab), Leave and Probations (Confirmation records): Done, Waiting, Rejected, Cancelled (HO only), Undone.
- **Undo in the first column** everywhere HO HRM acts, including the office's Transferred out and Removed tabs. Undoing a leave deletes it, or puts back the old dates.
- **Work history**: click a name for offices, designations, leave, probation, confirmation and resignation (from the 4 Dec 2026 import).
- **Office comments** on every office: running log with name, role and time; a dot marks new ones.
- **Trainee** designation: no PME / PMF, always on probation, never in total staff (own count, own section, own Excel sheet, **Trainees** tab). HO HRM picks the designation at confirmation.
- **Probation** months 1–24 (default 6). **"Common" is gone**: only designations ticked "PME/PMF" in Admin → Designations carry a tag.
- Database: run `supabase/update-2.4.6.sql` (safe to re-run).

## What changed in v2.3.2

- **Styles** in the same picker: Standard, **Clear** (after the GOV.UK Design System: Arial, black header with a blue rule, bold labels, yellow focus) and **Enterprise** (after IBM Carbon: near-black header, square corners, zebra tables with 40 px rows). Each has light and dark; colours apply to Standard.
- Header fits every screen: the full menu from 1280 px wide (menu button below that); the header search box is replaced by the Search page.

## What changed in v2.3.1

- **Colour palettes** (palette button next to the sun / moon): Paddy green (default), Neel indigo, Slate, High contrast — each with light and dark. Saved per device. PME / PMF and status colours keep their meaning in every palette.

## What changed in v2.3

- **HO admin roles**: Hiring admin, Transfer admin, Resign admin, Confirmation admin (tick boxes on an HO User in Admin → Users).
- **New validation chains** (any order; HO HRM can supersede): transfers → the person's HR&Admin, Transfer admin, HO HRM (destination only told); resignations → HR&Admin, Resign admin, HO HRM; new hires → HR&Admin, Hiring admin, HO HRM. Started by the BM (AM / RM for Area / Region Office staff), HR&Admin or HO HRM; a BM's / AM's / RM's resignation by HR&Admin, the Resign admin or HO HRM.
- **New hires**: joining date required; Permanent or Probation (3 or 6 months); a Staff ID already in use is refused.
- **Probation & confirmation**: the confirmation request opens by itself 30 days before probation ends (Confirmation admin → HO HRM; Hiring admin, BM and HR&Admin told). The remark shows "On probation until …" (or "deadline exceeded"). A "no" leaves the person on probation. **Probations** tab (HO HRM, Hiring and Confirmation admins): list, filters, month view, Excel.
- **Confirmation forms**: the Confirmation admin uploads one Excel form per person (bulk upload matches the Staff ID in the file name); the BM downloads it, has it filled and uploads it back; files live in the database (up to 5 MB each).
- **Leave**: a BM's / AM's / RM's leave waits for HR&Admin (or HO HRM) — shown as "Leave pending"; HR&Admin's and HO HRM's go straight through.
- **Notifications**: read / unread per notification for everyone (HO HRM included); opening one marks it read.
- No passwords in the repository any more: HO logins are added with a separate script given to HO HRM.

## What changed in v2.2.1

- **Resignations tab** (top menu): everyone who left the offices you can see — starts on resignations, switch the reason to see removals. Filters by date, Region, Area and designation; Excel export. HO HRM gets **Undo** on every row (puts the person back where they were; their login works again). Old `#resign` links open it.
- Restoring someone whose resignation or removal went through a request now marks that request **Undone** (HO HRM's restore notifies everyone the request reached). Database: run the newest `supabase/update-*.sql` — it is safe to re-run.

## What changed in v2.2

- **Requests with validation** (Requests page, badge = waiting for you):
  - **New hire** (Add staff, by BM / AM / RM / HR&Admin / HO User) → HO HRM. Shown in a "New hires waiting" box, not counted until validated. Duplicate Staff IDs are flagged; HO HRM can reject or "Add anyway".
  - **Removal** (mainly "Added by mistake") → HO HRM only.
  - **Transfer** (BM for own branch, HR&Admin for own Region, HO User) to any office → HR&Admin of the destination Region + head of the destination (BM / AM for an Area Office / RM for a Region Office) + HO HRM. Both Area Managers are told.
  - **Resignation** → BM, AM, RM above the person (the starter's level and below skipped) + HO HRM. Nobody starts their own; a BM's is started by the AM, HR&Admin or HO; an AM's or RM's by HR&Admin or HO.
  - Every validation is needed, in any order; a rejection goes to HO HRM, who makes the final call. HO HRM can validate at any time (remaining steps are told "HO HRM validated"). One open transfer / resignation / removal per person.
  - The starter can cancel until someone else acts. HO HRM's own actions apply at once (recorded as done) and everyone concerned is notified.
- **Undo** (HO HRM): transfers (also from the Transfers page), resignations, removals, new hires.
- **Notifications bell** for every login (requests addressed to their post, follows the job); new leave notifies the Area Manager. Maternity leave longer than 16 weeks shows a warning.
- Date of birth asked for everyone, required for BM / AM / RM / HR&Admin.
- Requests older than 7 days are flagged on the dashboard.

## What changed in v2.1

- **HO Users** (role `HO`): every office; open new Areas and branches (Offices page); HO dashboard and summaries; no Admin pages. Since v2.3 each HO User can hold admin roles (ticked in Admin → Users): Hiring, Transfer, Resign and Confirmation admin.
- **Resign button** on every roster row (BM, AM, RM, HO User, Admin): reason + application date. The remarks show “Resignation applied on …” and the person stays on the roster. **Resign** page lists every application (waiting, validated, withdrawn) with filters and Excel. The Admin presses **Validate** (with the leaving date): the person moves to Removed (reason Resigned) and stays on the list. Pending applications can be withdrawn. “Resigned” is no longer a Remove reason.
- **Date of birth** is asked only for designations that sign in (BM, AM, RM, HR&Admin), when added or promoted into one. No screen or error message explains how passwords are made.
- **Passwords:** when someone changes their password the Admin gets a notification; the Users page (show/hide) and the login list Excel show each login's current password, how it was set and when it changed. Copies are encrypted in the database (key in `app.meta`, never in backups). Passwords set by the Admin are not forced to change.

## What changed in v2.0

- **Shared database (Supabase)** with server-side permission checks, hashed passwords, login lockout, sessions, change polling, chunked import, JSON backup. Browser mode stays for demos.
- **GitHub Pages** deploy and Supabase keep-alive workflows.
- First Admin sign-in and any temporary password set by Admin must be changed at once.
- Restore-from-backup and demo reset are browser-mode only (in the database, restore is done by IT from the backup file).

## What changed in v1.2

- **Only managers sign in.** Admin (HO HRM), Regional Managers, HR&Admin at Region Offices, Area Managers and Branch Managers. Everyone else is on the roster with no login (`actorFor` refuses the `Staff` role). Every staff record still has a hidden login record, so a person who becomes a BM, AM, RM or HR&Admin (added, promoted or transferred) can sign in at once, and loses access when they stop being one.
- **Special users:** Admin → Users → “Give login” (someone on the field roster, any role, scope from their office) or “New HO login” (someone not on the roster).
- From the Oct-26 file: 605 field logins (415 BM, 141 AM, 30 RM, 19 HR&Admin) + admin. 3 of them have no date of birth and use the joining date.
- The “My record” screen for ordinary staff is gone.

## What changed in v1.1

- **Logins = Staff ID.** Every staff member gets a login when imported or added. First password = designation code + `@` + date of birth as ddmmyy (`cm@011294`). Codes are editable in Admin → Designations. Staff with no date of birth get the joining date instead. Removed staff can't sign in; restored staff can again.
- **Roles come from the designation** and follow the person on transfer (`src/data/scope.ts` → `roleForStaff`):
  Regional Manager → RM (Region), HR&Admin at a Region Office → HR&Admin (Region), Area Manager → AM (Area), Branch Manager at a branch → BM (branch), everyone else → Staff (own record only). Admin can override one person's role (e.g. an ABM covering a vacant BM post) and create HO logins (Admin, or HR&Admin for all Regions).
- **Transfers are HR&Admin's job only** (and Admin's). BM, AM and RM add, edit, remove and record leave, but cannot transfer. HR&Admin cannot add, edit or remove. Regional HR&Admin transfers inside their Region; HO HRM (or an HO HR&Admin login with no Region) between Regions.
- **Transferred is not Removed.** A transfer moves the same record (with its leave history and login) to the new office and writes one row to the `transfers` table. The old office shows the person under **Transferred out** with a “Transferred” tag; the new office shows “Transferred in from …”. Removal reasons are Resigned, Terminated, Retired, Deceased, Other.
- **Leave.** A Leave button on every row: first and last day, Paid/Unpaid, Maternity leave/Accident/Others. Remarks show “On leave from 5 December 2026 to 20 December 2026” while the leave is current or upcoming (also in Excel exports). Overlapping leave is refused; leave can be changed, ended early or cancelled. The **Leave** page lists all leave (now, upcoming, finished, cancelled) with filters and export.
- **Transfers** page: full history with filters for date range, Region/Area/office (from, to or either), designation, PME/PMF, between-Regions only, and Staff ID/name/order no. Excel export.
- **Change password** (key icon) for everyone; optional setting to make people change the default password after signing in (off for testing).
- Importer reads the MF Field Staff Status "All" sheet by its header names, including Date of Birth and Joining Date, and reports Region → Area → Branch map issues.

## How the spec rules are implemented

- **Staff IDs** are text everywhere. "Joined: Mar 2024" comes from the last four digits. Non-10-digit IDs (e.g. `1138/10305`) save with a warning. Duplicate active IDs show where they already sit, and saving is still allowed (transfers).
- **Program** is a separate required field. The importer strips trailing `PME`/`PMF` tags from designations and applies the inference rules when there is no tag.
- **Last Updated** is stamped on every add, edit, remove, restore and transfer. **Mark as reviewed** sets Last Reviewed and notifies the Admin.
- **"Updated"** in summaries = changed *or* reviewed on or after a chosen date (default: the 1st of this month).
- **Activity**: every change writes an entry with field-level before → after. The Admin's own actions and logins are logged as already read, so the bell counts only field changes. New entries reach an open Admin tab through `BroadcastChannel` (with a `storage`-event fallback).
- **Duplicate office names** across Regions get the Region in brackets automatically ("Kaliakair Branch (Dhaka North)").
- **Office IDs are derived from names** (e.g. `b-barishal-hizla-branch`), so after importing the real data the demo users (`bm.hizla`, `am.barishal`, `rm.barishal` …) land on the real offices.
- **URLs** use plain hash names (`#office-b-barishal-hizla-branch`, `#summary-area`). A user who opens an office outside their scope gets "You do not have access".

## Checked against MF_Field_Staff_Status_Oct_26.xlsx (2 December 2026)

| | Result |
|---|---|
| Regions / Areas / Branches | 19 / 83 / 417 → **519 offices** with the 19 Region Offices and 83 Area Offices |
| Staff | **4,008** — PME 668 · PMF 2,640 · Common 700 (matches the spec) |
| Logins | 605 field logins (415 BM, 141 AM, 30 RM, 19 HR&Admin) + admin; 3,403 staff have no login |
| No date of birth | 176 staff (password uses joining date) |
| Staff IDs that had lost a leading zero | 76, restored |
| Duplicate Staff ID | `0228731026` — Md. Parvez Mia (Bandartila) and Parvaz Miah (Baluchara), both CM-1 Chattogram North; possibly one person twice. Second login is `0228731026-2` |
| Map notes | Gazipur and Narsingdi Areas exist in both Dhaka North and Dhaka South (kept separate; the Dhaka South ones have no Area Office staff). 7 branches have no Branch Manager; 5 have two. |

`scripts/make-logins.ts` produces the login list with the same rules the app uses.

## Phase 2 (Supabase)

1. Create tables mirroring `types.ts` (`regions`, `areas`, `offices`, `staff`, `users` → Supabase Auth + a `profiles` table, `activity`, `designations`, `settings`).
2. Row-level security from `scope.ts`: RM by `region_id`, AM by `area_id`, BM by `office_id`, Admin all.
3. Re-implement the exported functions in `store.ts` with the Supabase client; keep the same names and return shapes. `subscribe()` becomes a Realtime channel on `activity`.
4. Move activity writes and office stamping into database functions (one RPC per mutation) so the log cannot be skipped.
5. Delete `backend.ts`, `seed.ts` and the demo-accounts box on the login page.

## Notes

- Phase 1 passwords are stored in plain text in the browser. Prototype only.
- `xlsx` is the npm build 0.18.5. Before going live, install the current SheetJS build from `https://cdn.sheetjs.com/` (0.20.x), which fixes advisories in 0.18.5's file parser.
- Data lives in one browser profile. Use Admin → Data → JSON backup to move it.
