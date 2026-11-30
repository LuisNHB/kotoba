# kotoba

kotoba is a self-hosted English-to-Japanese practice site. Each account starts with an independent, editable copy of the ten-sentence **Everyday Japanese · N5** deck. No AI mode works without credentials. Connect an external AI provider for grading and deck generation.

## Start locally

Use Node.js 22.13 or later and npm. On platforms without a SQLite driver binary, install the C/C++ tools npm uses to build native modules.

```sh
npm ci
npm run setup
npm run dev
```

Use `npm run dev` when editing the app. It reloads source changes automatically. If you run `npm start` locally, run `npm run build` after source changes and restart the server to serve the new build.

Setup prompts for the browser origin and creates a private `.env` with the database path and a credential encryption key. Run `npm run setup -- --yes` to accept the defaults. Edit `.env` to change the settings. Next.js development also loads overrides from `.env.local`.

Open [localhost:3000](http://localhost:3000) and choose **Create an account**. Enter a username and a password of at least 12 characters. Once signed in, choose **Continue without AI** or connect a provider. If you choose a different loopback port in `APP_ORIGIN`, pass the matching port to Next.js, for example `npm run dev -- --port 3001`.

SQLite creates a fresh database at `./data/study.sqlite` when the app opens it. If your existing configuration sets `KOTOBA_DB` to an older database, update it to a new path for a fresh start.

For local ChatGPT plan access, run `npm run setup:chatgpt` and start Kotoba with the printed command. Create or open your Kotoba session at the printed `127.0.0.1` address, then choose **Continue with ChatGPT** in Settings.

## Run with Docker Compose

```sh
npm run setup
docker compose up --build -d
```

Open [localhost:3000](http://localhost:3000). Compose reads `.env` and stores SQLite at `/app/data/study.sqlite` in a named volume that persists across container replacements. The published port binds to loopback. If you use a different loopback port in `APP_ORIGIN`, set `KOTOBA_PORT` to the matching port in `.env`.

## Run a private site

1. Build with `npm ci` and `npm run build` on the target platform.
2. Set `APP_ORIGIN` to the public HTTPS origin and `KOTOBA_DB` to a path on a persistent volume, such as `/data/study.sqlite`. Keep SQLite and its WAL files on local storage attached to one Node host.
3. Start with `npm start` behind a TLS reverse proxy. Bind the Node listener to an internal interface where appropriate, for example `npm start -- --hostname 127.0.0.1`. Anyone who can reach the site can register, so restrict access to your intended audience if the site is private. Disable request body and query-string logging at the proxy. If the proxy overwrites `X-Real-IP` on every request, set `KOTOBA_TRUST_PROXY=true` to apply per-IP login throttling alongside the username limit.
4. Back up SQLite with its online backup API or `sqlite3 /data/study.sqlite '.backup /secure/backup.sqlite'`. Keep `KOTOBA_ENCRYPTION_KEY` in the host’s secret storage and back it up separately. Restarting with the same key preserves access to saved provider credentials.

For OpenAI, Claude, Gemini, DeepSeek, Grok and OpenRouter API keys, and OpenAI's registration for hosted ChatGPT plan inference, see [Provider setup](docs/providers.md).

## Decks and checks

The portable [Deck v1 schema](src/content/deck-v1.schema.json), [starter deck](src/content/everyday-japanese.json), and [Grading v1 schema](src/content/grading-v1.schema.json) are in the repository. Open a deck from the Decks page to edit it or download its JSON. Deck files contain exercise content only.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
KOTOBA_E2E_PRODUCTION=1 npm run test:e2e
```

Browser checks use a fresh SQLite database, disposable accounts, and loopback port 3210. Set `KOTOBA_E2E_CHROMIUM` to use an existing Chromium executable. The provider tests simulate the HTTP peers while exercising the real SDK adapters, OAuth exchange, storage, and fallback.

## Artwork

[Mount Fuji at dawn](public/fuji-at-dawn.webp) was generated with the built-in image generator.

> Use case: illustration-story. One full-bleed landscape artwork for a private Japanese study notebook. Make a beautiful muted Japanese shin-hanga woodblock print: broad snow-capped Mount Fuji beyond a still lake, one windswept dark pine tree framing the left foreground, a few distant wooded islets and tiny shoreline houses, soft rose sky, pale peach clouds, blue-gray and muted teal bands of foothills, dark indigo foreground, delicate natural ink outlines and grainy pigment on washi. Evocative early spring morning. Wide landscape 3:2, mountain and lake clearly visible near middle, strong simple forms that also crop gracefully in a square. Flat front-facing reproduction of the print, no margins, absolutely no text, calligraphy, signatures, frames, or lettering.
