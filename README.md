# kotoba

kotoba is a self-hosted site for English-to-Japanese translation and Japanese conversation practice. Each account starts with an independent, editable copy of the ten-sentence **Everyday Japanese · N5** deck. No AI mode works without credentials. Connect an external AI provider for grading, deck generation, and typed conversation.

To practice conversation, choose **Type** on the Overview and start a chat with a topic, a JLPT level from N5 to N1, and who should speak first. The AI gives corrections when it finds a mistake and replies to an accepted message. **Continue chat** restores the latest saved conversation, including its level and any outstanding correction.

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

For OpenAI, Claude and Gemini API keys, see [Provider setup](docs/providers.md).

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

Browser checks use a fresh SQLite database, disposable accounts, and loopback port 3210. Set `KOTOBA_E2E_CHROMIUM` to use an existing Chromium executable. The provider tests simulate the HTTP peers while exercising the real SDK adapters, storage, and fallback.

## Artwork

[Mount Fuji at dawn](public/fuji-at-dawn.webp) was generated with the built-in image generator.

> Use case: illustration-story. One full-bleed landscape artwork for a private Japanese study notebook. Make a beautiful muted Japanese shin-hanga woodblock print: broad snow-capped Mount Fuji beyond a still lake, one windswept dark pine tree framing the left foreground, a few distant wooded islets and tiny shoreline houses, soft rose sky, pale peach clouds, blue-gray and muted teal bands of foothills, dark indigo foreground, delicate natural ink outlines and grainy pigment on washi. Evocative early spring morning. Wide landscape 3:2, mountain and lake clearly visible near middle, strong simple forms that also crop gracefully in a square. Flat front-facing reproduction of the print, no margins, absolutely no text, calligraphy, signatures, frames, or lettering.

[Conversation in a kissaten](public/conversation-cafe.webp) was generated with the built-in image generator.

> Use case: illustration-story. Create a full-bleed landscape Japanese shin-hanga woodblock print for the left panel of Kotoba’s conversation-practice card. Two adults face each other across a small wooden table with teacups in a quiet Japanese kissaten at late afternoon, caught in a natural conversation. Show them in profile or three-quarter profile, with natural gestures and an unposed expression. Keep both faces and the table clustered around the horizontal middle so they survive a shallow panoramic crop. A wide timber window, a hint of rain and a spring street behind it. Use subdued rose and peach light, muted teal, rich ink indigo, and fine natural woodblock outlines, with delicate granular pigment and visible washi texture. It should pair visually with a muted rose-and-indigo shin-hanga print of Mount Fuji reflected in a lake. Wide landscape composition, no borders, text, readable signs, calligraphy, signatures, or watermarks.

[Riverside village at dawn](public/riverside-at-dawn.webp), used on the Conversation card, was generated with the built-in image generator using the Mount Fuji artwork as a reference.

> Use case: illustration-story. Create a standalone 3:2 landscape raster illustration for the Conversation card of a Japanese study app. The supplied Mount Fuji print is a style, palette, and texture reference for a companion print. Depict a quiet arched wooden footbridge over a reflective river near a small traditional Japanese riverside village at dawn, with wooded hills receding behind the rooftops and a flowering branch framing the upper right. Render it as a Japanese woodblock print with the reference's dusty coral sky, peach highlights, deep indigo and slate-teal water and trees, softly layered distance, crisp carved details, and fine paper grain. Keep the bridge and its reflection near the center so they read clearly in a wide crop. Full bleed, no people, no text, no marks or borders.
