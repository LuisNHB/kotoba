<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Verify changes on the local app

For user-facing app changes, identify the local Kotoba instance the user opens. Check the configured `APP_ORIGIN` (default `http://localhost:3000`) and confirm which checkout and command are serving that address.

- Prefer `npm run dev` for local iteration. It picks up source changes automatically. Restart the dev server if it fails to pick up the change.
- If the local instance runs with `npm start`, run `npm run build` and restart that instance on the same host and port with its existing configuration and database.
- If the local instance runs with Docker Compose, rebuild and restart the `kotoba` service with `docker compose up --build -d kotoba`.

Before reporting completion, verify the affected screen or behavior on the user's local instance and report the URL you checked. Playwright on port 3210 uses a disposable instance. If access to the user's instance is blocked, report what you verified and what remains blocked.
