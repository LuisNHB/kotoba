# Connecting an AI provider

External grading sends the current English, its Japanese references, the submitted Japanese and the grading instructions to the selected connection. Deck generation sends its topic, level, requested size and the content being checked. Conversation sends its topic, JLPT level, latest message and recent accepted exchanges to the selected connection. Kotoba saves chats and outstanding corrections in the account's SQLite database. A reference match is graded on the server before any provider call. Learners can practice with No AI without setting an encryption key or connecting a provider.

## API-key providers

Set `KOTOBA_ENCRYPTION_KEY` to a base64-encoded 32-byte key in the Node host environment. Generate it once with `openssl rand -base64 32`. Back it up separately from SQLite and retain it across restarts. A learner adds a named key in Settings. Saving a credential, changing its model or refreshing its catalog lists accessible models and sends a small synthetic inference request. That verification can consume provider usage. After success, the server stores the credential using AES-256-GCM with a random nonce and owner- and connection-specific associated data. Settings return a fixed mask.

OpenAI, Claude (Anthropic), and Gemini API keys work for grading, deck generation, and conversation. Kotoba loads the provider’s model catalog and verifies the selected model. Deck generation, translation review, and conversation use the model saved on the preferred grading connection, or on the first enabled connection when no preference is set. This also applies when sentence grading is set to No AI.

## Fallback and caching

An explicit external request tries its selected connection/model, then each other enabled connection once in saved order, using each fallback's selected model. **Enabling a metered key makes it eligible to take over automatically.** Disable it to exclude it. A failed format can receive one bounded repair on the same connection. Errors exposed to the browser contain fixed messages. Provider failures produce no learning verdict.

kotoba sends a complete stable prefix and a fresh variable exercise every time. OpenAI receives an opaque cache key scoped to account, task, model and exact instructions/contract. Eligible GPT-5.6+ families receive an explicit developer-prefix breakpoint. Anthropic receives an ephemeral breakpoint on the system message. Provider-side minimum lengths, pricing and expiry depend on the model. The app uses unpadded instructions and validates the result on both cache hits and misses. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) · [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)

Run `npm test` for deterministic provider tests using isolated SQLite and simulated provider HTTP responses.
