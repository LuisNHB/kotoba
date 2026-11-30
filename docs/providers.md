# Connecting an AI provider

External grading sends the current English, its Japanese references, the submitted Japanese and the grading instructions to the selected connection. Deck generation sends its topic, level, requested size and the content being checked. A reference match is graded on the server before any provider call. Learners can practice with No AI without setting an encryption key or connecting a provider.

## API-key providers

Set `KOTOBA_ENCRYPTION_KEY` to a base64-encoded 32-byte key in the Node host environment. Generate it once with `openssl rand -base64 32`. Back it up separately from SQLite and retain it across restarts. A learner adds a named key in Settings. Saving a credential, changing its model or refreshing its catalog lists accessible models and sends a small synthetic inference request. That verification can consume provider usage. After success, the server stores the credential using AES-256-GCM with a random nonce and owner- and connection-specific associated data. Settings return a fixed mask.

An OpenAI API key charges its API project. A Claude Console key charges its Console organization. Eligible Claude subscribers can claim credits into that organization in Claude billing settings. Anthropic reserves direct Claude.ai subscription login for its native applications. Claude Platform linked billing is a separate organization-to-organization product and is outside kotoba's consumer connection options. [Anthropic authentication rules](https://code.claude.com/docs/en/legal-and-compliance) · [Subscriber API credits](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) · [Organization linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing)

API keys for OpenAI, Claude, Gemini, DeepSeek, Grok and OpenRouter work for grading and deck generation. Kotoba loads the provider's model catalog, uses the Vercel AI SDK to verify the selected model, and validates each grading result and generated batch. [AI SDK structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)

## ChatGPT plans on a hosted site

Ask OpenAI to approve **plan-funded Responses inference for this remote client** and register the exact HTTPS callback `https://YOUR-HOST/api/oauth/callback`. Confirm the client's permitted scopes, resource, production inference route and token authentication method with OpenAI. The publicly documented website identity grant alone provides insufficient permission for inference. This adapter supports the direct bearer Responses contract, including `resource.invoke` and `chatgpt.tokens.use.direct`. Enable it only if OpenAI has provisioned that contract for the site's client. A different private partner contract requires adapting to the terms and transport OpenAI supplies. [Request a client](https://developers.openai.com/siwc/request-client-id) · [Website registration and token verification](https://developers.openai.com/siwc/website) · [Deployment scope](https://developers.openai.com/siwc/token-sharing-open-source)

Set the following values on the server:

```dotenv
APP_ORIGIN=https://YOUR-HOST
OPENAI_PLAN_APPROVED=true
OPENAI_PLAN_CLIENT_ID=
OPENAI_PLAN_CLIENT_SECRET=
```

Supply the assigned client ID. Supply the secret only for a client registered with `client_secret_basic`. Leave both plan flags off until the site's registration is ready. kotoba shows the approval requirement in Settings by default.

## Locally hosted open-source flow

For an eligible local open-source deployment, run `npm run setup:chatgpt`. It creates a private `.env.local` with the loopback address, a persistent host ID, and a credential encryption key. It reuses any values for the ID and key already set in `.env` or the shell. Keep the file across restarts. Start Kotoba with the command printed by setup. If you already manage `.env.local`, set these values there:

```dotenv
APP_ORIGIN=http://127.0.0.1:3000
OPENAI_PLAN_LOCAL=true
OPENAI_PLAN_HOST_ID=
KOTOBA_ENCRYPTION_KEY=
```

Generate a host ID once with `node -p "'urn:uuid:'+crypto.randomUUID()"` and keep the same encryption key you already use for provider credentials, or generate one with `openssl rand -base64 32`. Use the exact `127.0.0.1` address for ChatGPT authorization. Practice also works at `localhost` on the same port. Each address has its own browser session. The Next.js process on that machine receives the loopback callback at `/auth/callback`. OpenAI dynamically issues the per-account client ID. A hosted multi-user site requires [OpenAI registration](https://openai.com/form/sign-in-with-chatgpt-interest/). See [OpenAI’s local authorization instructions](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

The learner starts **Continue with ChatGPT** from their kotoba session and authorizes plan use on OpenAI's website. The server consumes one-time, expiring, session-bound state, exchanges a PKCE code, verifies the signed ID token and nonce, checks inference scopes, fetches visible models and verifies a completed inference. Returning authorization checks the previous client ID and subject. The refresh token stays encrypted on the server. Token refreshes use SQLite leases and replace the rotating token atomically. Disconnect removes local access immediately and attempts remote revocation. If revocation cannot be confirmed, remove access in ChatGPT settings too. [Plan models and streaming](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) · [Session management](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) · [Manage ChatGPT usage and access](https://chatgpt.com/settings/usage)

## Fallback and caching

An explicit external request tries its selected connection/model, then each other enabled connection once in saved order, using each fallback's selected model. **Enabling a metered key makes it eligible to take over automatically.** Disable it to exclude it. A failed format can receive one bounded repair on the same connection. Errors exposed to the browser contain fixed messages. Provider failures produce no learning verdict. The ChatGPT transport waits for a terminal completion event and rejects interrupted or failed streams, including failures that arrive after text has started. [Plan preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

kotoba sends a complete stable prefix and a fresh variable exercise every time. OpenAI receives an opaque cache key scoped to account, task, model and exact instructions/contract. Eligible GPT-5.6+ families receive an explicit developer-prefix breakpoint. Anthropic receives an ephemeral breakpoint on the system message. Provider-side minimum lengths, pricing and expiry depend on the model. The app uses unpadded instructions and validates the result on both cache hits and misses. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) · [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)

Run `npm test` for deterministic provider tests using isolated SQLite and simulated provider HTTP responses. Live billing, hosted client approval and each learner's plan eligibility require that site's own registered client and credentials.
