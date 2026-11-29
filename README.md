# kotoba

kotoba is a private English-to-Japanese practice site. Each invitation creates one account with an independent, editable copy of the ten-sentence **Everyday Japanese · N5** deck. No AI mode works without credentials. The app also supports server-side provider connections and optional on-device WebGPU grading and deck generation.

## Start locally

Use Node.js 22.13 or later and npm. On platforms without a SQLite driver binary, install the C/C++ tools npm uses to build native modules.

```sh
npm ci
cp .env.example .env
npm run db:migrate
npm run dev
```

In a second terminal, run `npm run invite`. Open the invitation it prints, create your account, then choose **Continue without AI**, connect a provider, or opt in to the local model. Each invitation expires after 24 hours and redeems once. Run the same command on the host for each additional learner and share the link privately. The URL fragment keeps the invitation out of browser requests until the registration form submits it. If port 3000 is in use, set `APP_ORIGIN` in `.env` to your chosen loopback URL and pass the matching port to `npm run dev -- --port 3001`.

## Run a private site

1. Build with `npm ci` and `npm run build` on the target platform.
2. Set `APP_ORIGIN` to the public HTTPS origin and `KOTOBA_DB` to a path on a persistent volume, such as `/data/kotoba.sqlite`. Run `npm run db:migrate` before starting or upgrading. Keep SQLite and its WAL files on local storage attached to one Node host.
3. Start with `npm start` behind a TLS reverse proxy. Bind the Node listener to an internal interface where appropriate, for example `npm start -- --hostname 127.0.0.1`. Disable request body and query-string logging at the proxy. If the proxy overwrites `X-Real-IP` on every request, set `KOTOBA_TRUST_PROXY=true` to apply per-IP login throttling alongside the username limit.
4. Back up SQLite with its online backup API or `sqlite3 /data/kotoba.sqlite '.backup /secure/backup.sqlite'`. If using external AI, generate the server-only `KOTOBA_ENCRYPTION_KEY` with `openssl rand -base64 32`. Keep the key in the host’s secret storage and back it up separately. Restarting with the same key preserves access to saved provider credentials.

For OpenAI and Anthropic API keys, and the OpenAI registration required for hosted ChatGPT plan inference, see [Provider setup](docs/providers.md). The 2.89 GB local download requires consent per learner and browser. See [Local model and WebGPU verification](docs/local-model.md) for model requirements and the tested language cases.

## Decks and checks

The portable [Deck v1 schema](src/content/deck-v1.schema.json), [starter deck](src/content/everyday-japanese.json), and [Grading v1 schema](src/content/grading-v1.schema.json) are in the repository. Open a deck from the catalogue or Settings to edit it or download its JSON. Deck files contain exercise content only.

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
