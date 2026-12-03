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
Staff operations retain their independent `x-staff-key` authentication.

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
