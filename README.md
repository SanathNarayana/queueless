# QueueLess

**Skip the line. Save your time.**

QueueLess is a full-stack queue and appointment management platform designed to help organizations reduce physical waiting lines, streamline service operations, and improve the customer experience.

The goal is to provide a modern, accessible, and easy-to-use system for clinics, universities, government offices, and other service-based organizations.

## The Problem

Traditional queue management often involves long waiting times, overcrowded reception areas, and inefficient communication between customers and service providers.

QueueLess aims to address these challenges through a centralized digital platform.

## Our Solution

QueueLess enables customers to join virtual queues, monitor their position in real time, and receive updates about their turn.

Organizations can manage their queues through a dedicated staff dashboard.

## Planned Features

- **Virtual Queue Management:** Join queues digitally without standing in line.
- **Real-Time Tracking:** Monitor queue positions and ticket status.
- **QR Code Check-In:** Access service queues by scanning a QR code.
- **Staff Dashboard:** Manage and process customer tickets efficiently.
- **Appointment Scheduling:** Book and manage appointments.
- **Notifications:** Receive updates when your turn approaches.
- **Analytics:** Monitor queue performance and waiting times.
- **Role-Based Access:** Separate permissions for customers, staff, and administrators.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Backend | NestJS, Node.js |
| Database | PostgreSQL |
| ORM | Prisma |
| Real-Time Communication | WebSockets |
| Containerization | Docker |
| Version Control | Git & GitHub |

## Project Structure

```text
queueless/
├── apps/
│   ├── web/         # Next.js frontend
│   └── api/         # NestJS backend
├── packages/        # Shared packages
├── .node-version
├── .gitignore
└── README.md
```

*This represents the planned structure. Applications and directories will be added during development.*

## Development Status

🚧 **Under active development — Foundation Stage**

The project is currently being developed from the ground up. Features, installation instructions, screenshots, and deployment information will be added as development progresses.

## Project Goals

- Build a reliable, scalable full-stack application.
- Prioritize security, accessibility, and responsive design.
- Handle concurrent queue operations safely.
- Maintain clean, readable, well-tested code.
- Provide a practical solution to real-world waiting-line problems.
- Release a documented application that other developers can learn from and contribute to.

## Contributing

Contribution guidelines will be published as the project develops.

## License

License to be determined before public release.


## Guest ticket ownership (Step 21)

Customers receive a random 256-bit guest credential on joining. Only its SHA-256
hash is stored in `GuestSession`; the token remains in an HTTP-only, host-only,
SameSite=Lax cookie. Sessions expire after 30 days without sliding renewal.
`Ticket.guestSessionId` links each new ticket to its owner. Expired, missing,
forged, and other guests' credentials cannot retrieve or cancel the ticket.
Local storage retains ticket references only, never session credentials.

Legacy tickets keep a null owner and remain accessible only through the protected
staff operations. There is deliberately no claim/adoption/recovery endpoint.
Clearing cookies or expiry ends customer access to existing tickets; staff can
still process them. Removing a saved reference does not cancel its ticket.

Local development uses the exact frontend origin `http://localhost:3000` and API
`http://localhost:4000`, with credentialed CORS. Customer POST requests require
that exact Origin and `x-queueless-csrf: 1`; missing/untrusted origins are rejected.
Staff operations use a separate HTTP-only staff-session cookie (see Step 23).

Production requires `NODE_ENV=production` and an explicit HTTPS `FRONTEND_ORIGIN`
in the API environment. The API then issues `__Host-queueless_guest` with Secure,
HttpOnly, Path=/, and no Domain attribute. Serve both apps over HTTPS on the same
site (for example app.example.com and api.example.com); unrelated sites are not
supported by SameSite=Lax. Set `NEXT_PUBLIC_API_URL` to the HTTPS API origin when
building the frontend. No private API keys belong in `NEXT_PUBLIC_` variables.

Apply the additive migration using `npx prisma migrate deploy` from `apps/api`,
then regenerate the client with `npx prisma generate`. No reset/backfill is needed.
Expired rows are rejected by date; automated session-row purging is not implemented.
If expired sessions are later purged, the foreign key preserves tickets with null
owners. Account recovery and abuse rate limiting are separate future work.

With the local API running and built (`npm run build` in `apps/api`), run:

```sh
# From apps/api: isolated fixtures are removed and existing data is fingerprinted.
node scripts/test-workflows.mjs
node scripts/test-guest-sessions.mjs

# From apps/web:
node --experimental-strip-types --test scripts/test-polling.mjs
```


## Continuous integration (Step 22)

`.github/workflows/ci.yml` validates pushes to `main` and all pull requests, and supports a
manual run after the workflow is published. It uses read-only repository access,
SHA-pinned official actions, Node from `.node-version`, separate npm caches keyed
by the two lockfiles, and `npm ci` in each application. It does not deploy.

The backend job starts a fresh PostgreSQL 18 service with a disposable
`queueless_ci` database and public CI-only credentials. It writes its own ignored
`.env` only in that fresh runner checkout; it does not use a local database or
GitHub production secrets. It validates/generates Prisma, applies all migrations,
checks migration status and schema drift, lints/types/builds the API, runs tracked
unit tests, and starts an isolated API for the root smoke test and existing guest
security and concurrency/workflow suites. The API child is stopped even on failure.

Local Vitest configuration files and `apps/api/test/` are currently untracked.
CI deliberately does not rely on or publish those files: its own Vitest config
runs committed source tests, and the HTTP runner checks the same root behavior
before the extensive real-API security/workflow tests. API lint targets tracked
`src/` instead of the absent local `test/` directory.

The frontend job independently lints the app, generates Next.js route/environment
types before TypeScript checking, runs the six polling tests, and builds Next.js.
Both jobs are bounded by timeouts; superseded runs on the same branch/PR cancel.
The workflow is not an HTTPS deployment test or browser automation suite.
Geist Sans and Geist Mono are bundled under `apps/web/app/fonts/` and loaded
with `next/font/local`. Cold builds do not download fonts. Upstream revision,
checksums, and redistribution licenses are retained beside the font files.
The existing CSS variables and UI styling are unchanged.

The CI API helper refuses non-test database settings, a non-test environment
file, or a pre-existing API listener. Do not run it in the normal local checkout:
it is intended only for an isolated CI/container checkout and disposable database.


## Individual staff authentication and permissions (Step 23)

Staff sign in at `/staff` with an individual email address and password. There is
no public registration endpoint or shared-key compatibility path. `STAFF_API_KEY`
and `x-staff-key` are ignored, including in development; an obsolete local key may
be removed manually after upgrading. Never put staff credentials in frontend
configuration, local storage, source control, or command-line arguments.

The additive migration adds `StaffAccount`, `StaffSession`,
`StaffQueueAssignment`, and `StaffLoginBucket`. Existing queues, tickets, guest
sessions, and legacy ticket ownership are unchanged. Passwords use salted
Argon2id (64 MiB, three iterations, one lane). Passwords must contain at least
15 characters and at most 1024 UTF-8 bytes; spaces are preserved.

Staff sessions use independent random 256-bit credentials, stored only as SHA-256
hashes in PostgreSQL. HTTP-only, host-only, SameSite=Lax cookies expire after eight
hours without sliding renewal. Production uses `__Host-queueless_staff`, Secure,
Path=/, and no Domain attribute. The same HTTPS/same-site deployment requirements
and explicit `FRONTEND_ORIGIN` configuration as guest sessions apply. All staff
POST requests, including login/logout, require the exact trusted Origin and
`x-queueless-csrf: 1`. Credentialed CORS accepts only the configured frontend.
Private responses and authentication errors use `Cache-Control: no-store`.

STAFF accounts can list and operate only assigned queues. ADMIN accounts can
operate all queues and create/manage staff accounts and queue assignments.
Authentication is checked by guards; queue authorization and account/session
validity are rechecked inside each protected queue transaction. Assignment
changes and deactivation are ordered against queue authorization with account
row locks. An already authorized in-flight request may finish before logout.
Logout deletes the current session; deactivation, password replacement, or a
role change revokes all sessions for that account. Reactivation never restores
revoked sessions. Administrators cannot deactivate or demote themselves, avoiding
a last-administrator lockout. Account records are deactivated rather than deleted.

### First administrator (local operator only)

From `apps/api`, after installing dependencies:

```sh
npx prisma migrate deploy
npx prisma generate
npm run build
node scripts/bootstrap-admin.mjs
```

The bootstrap command requires an interactive terminal and asks for an email,
name, and a password twice with echo suppressed. It refuses to run when an active
administrator already exists; simultaneous bootstrap operations are serialized.
It accepts no password argument or environment variable and never prints the
password. After bootstrap, use the administrator section of `/staff` to create
STAFF accounts, assign queues, deactivate/reactivate accounts, edit names/roles,
and replace passwords. Administrative API endpoints are protected by both role
and CSRF guards. There is no email delivery or password-recovery endpoint.

Login attempts have atomic database-backed fixed-window limits: ten attempts per
normalized email and fifty per connecting IP address in fifteen minutes, counting
both successful and failed attempts. Unknown accounts and incorrect passwords
have the same response and undergo password verification. Buckets contain hashed
identifiers. The API deliberately ignores forwarded-IP headers; a deployment
behind a proxy needs a reviewed trusted-proxy policy and perimeter rate limits.
A shared office IP may reach the limit. Expired buckets and session rows are
rejected/reused by expiry; periodic pruning, MFA, audit trails, and automated
password recovery are not implemented in this prototype.

### Regression checks

The existing guest/workflow suites now create isolated accounts, sign in through
the real endpoint, use staff cookies and CSRF headers, and remove those accounts.
They do not inject session rows or bypass authorization. Run against a dedicated
local test API/database; repeated test runs consume the same IP login budget.
`QUEUELESS_TEST_API_URL` and `QUEUELESS_TEST_ORIGIN` can select an isolated API and
frontend origin. `DATABASE_URL` can override the ignored environment file.

```sh
# From apps/api, with a built API running against the test database:
node scripts/test-guest-sessions.mjs
node scripts/test-workflows.mjs
node scripts/test-staff-auth.mjs
# Separate transactional schema; no existing rows are changed:
node scripts/test-migration-safety.mjs
npm test -- --config ../../.github/ci/vitest.config.mjs

# From apps/web:
node --experimental-strip-types --test scripts/test-polling.mjs
```

CI retains the two required check names. It no longer configures a staff API key:
all protected HTTP workflows authenticate real disposable accounts. The new
migration-preservation test upgrades seeded legacy/owned tickets in a separate
transactional schema and rolls it back. The normal migration deploy/drift check
still validates the clean database schema.
