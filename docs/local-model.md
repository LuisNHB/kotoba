# Local inference

In Settings, choose **Local model** on the device that will run inference. A new installation asks for consent to store 2.89 GB on that browser. A second learner using that browser can explicitly reuse the verified download. The runtime tries WebGPU on the first request that needs inference and can use the CPU when GPU initialization fails or acceleration is unavailable. The WebAssembly runtime and its compatibility build are served from Kotoba. Kotoba saves practice results to the account.

If Local AI is the saved grading mode and a browser has no usable model, Kotoba shows a message at sign-in and grades by matching the deck's accepted answers. Local AI resumes on that browser once the model is available for the learner, and the saved account mode still applies on other devices.

| Component | Pinned value |
| --- | --- |
| Model | Qwen3-4B-Instruct-2507, non-thinking instruct model, Apache 2.0 |
| GGUF | Unsloth Q5_K_M, 2,889,514,080 bytes |
| Model, tokenizer and template revision | `a06e946bb6b655725eafa393f4a9745d460374c9` |
| Verified SHA-256 | `5bde5e9d883622acb02bf77fe7dcbc56a8b9a9ad4be78a72ca23a532658b4ecb` |
| Runtime | `@wllama/wllama@4.0.0`, built with llama.cpp `b12637-0b51bb2`, native WebGPU worker |
| Context | 8,192 tokens, one slot, greedy sampling, schema-constrained output |

Qwen's instruction-tuned 4B release supports multilingual use. Its five-bit GGUF fits a typical desktop and leaves room for the context on a 16 GB machine. Qwen2.5-7B-Instruct was considered on paper. Only the selected, approved weight download was evaluated on hardware. WebLLM 0.2.89 exposes resumable generation. Its independent `cachedPrefixes` API remained an open proposal. The example WebGLLM engine targets WebGL 2. The shipped wllama release provides independent prompt-prefix reuse and reports its token counts. [Qwen model card](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) · [Pinned quantization](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/blob/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q5_K_M.gguf) · [wllama](https://github.com/ngxson/wllama) · [Released slot APIs](https://unpkg.com/@wllama/wllama@4.0.0/esm/wllama.d.ts) · [WebLLM prefix proposal](https://github.com/mlc-ai/web-llm/pull/664) · [WebGLLM](https://github.com/webgllm/webgllm)

## Files and memory

The runtime stores GGUFs in the browser’s origin-private file system. Installation streams a SHA-256 check against the pinned manifest. Every cache-only startup verifies the revision, stored verification receipt, actual file availability and size. Interrupted files use wllama's resumable download when the host supports ranges. The browser controls its storage grant. Clearing site data can erase weights and prior device consent. An intentional removal clears device installation history and releases model memory. [Storage persistence](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist) · [Eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

The first answer that requires local inference evaluates the grading prefix with the production schema. For the next exercise the worker rewinds its slot to the common token prefix and processes the new suffix. Each independent request contains the full system message and exactly one current user message. Account, task, teaching revision, instructions, schema, tokenizer, template and runtime configuration determine reuse. A change forces a cold prefill, including an explicit Reset to identical teaching text. Weights survive a mode change. Logout releases the worker. Private KV state lives only in worker memory.

## Previous WebGPU measurements

Measured November 29, 2026 on an Apple M5 MacBook Pro with 16 GB unified memory, macOS 27.2.1, Helium 0.22.5.1 / Chromium 158, Metal WebGPU. The browser granted a 10 GiB quota and declined a persistent-storage grant. All post-installation model evaluation ran with external HTTP requests blocked.

| Same loaded model | Reused tokens | New prefill tokens | First output | Total |
| --- | ---: | ---: | ---: | ---: |
| Card A, cold prefix | 0 | 894 | 10.24 s | 11.94 s |
| Card B, different input, warm prefix | 870 | 25 | 0.53 s | 2.83 s |

Initial weight loading took 2.01 s. After editing the teaching rule, preparation reused 0 tokens, and the next response contained the requested diagnostic phrase. Reset also reused 0 tokens during preparation and restored the original response. Reloading the page loaded weights from disk in 1.80 s and rebuilt the prefix with zero model-file requests. A second learner saw the cached files and could use them only after choosing local mode on that device.

The shipping local path produced the expected verdict and valid feedback anchors on all 12 reviewed exercises. Five met all reviewed feedback points on a close reading. It correctly accepted the unlisted 学んでいます translation and conventional kana in ありがとうございます. The application enforces register-only credit when the model's sole edit adds final です and yields a configured reference. Explanation quality varied. The model incorrectly proposed 毎日で, sometimes described the 面白いだ error as politeness, and called な a kanji in one adjective explanation.


Two prompt alternatives were measured on the same model. Extra guidance about testing proposed edits improved the small-room replacement but added inaccurate claims about 時に and です. Replacing the location-particle example with a two-error letter-writing example improved the frequency and spelling corrections. It also produced the wrong edit for 学校に and accepted 静か部屋です, reducing verdict agreement to 11/12. Kotoba ships the original three-example configuration above.

A signed-in screen test opted in to existing weights, imported a two-card fixture, accepted a real unlisted synonym, resumed on the next card after reload, and displayed an anchored kanji correction. A subsequent exact reference match bypassed the model. The test also checked weak-device messaging by disabling WebGPU in one separate test tab. All external requests were blocked.

The generator imported a one-card deck through the signed-in editor after the content review and generated-register checks. Its preferred example for “I write with a pen” was 私はペンで書きます。, correctly tagged polite. It also supplied ペンで書くよ。, which its own tip correctly described as casual while its register tag said neutral. The generator now corrects clear polite endings before review. The reviewer still checks subtler register distinctions and the meaning of each translation.

In the test profile, moving the actual 2.89 GB file out of the runtime's expected path produced the missing-model decision. Ignore stayed dismissed after reload. Returning the same bytes and removing their verification receipt let Download again verify the existing file with zero external requests. Settings then removed the weight file from disk and a reload showed the first-install state. The disposable profile and its HTTP cache were cleaned up after testing.

## Reproduce

The unit tests run with `npm test`. The hardware harness runs the production adapter, the 12 reviewed fixtures, and the deck generator in an isolated test origin. Choose a supported browser executable and explicitly authorize the large download.

```sh
node tests/local-browser.mjs --download --browser /path/to/chromium
```

With no profile argument the harness creates and removes a disposable profile. To test the signed-in site using the same files, supply a fresh temporary path via `--profile`, then start kotoba on the same origin (default `http://127.0.0.1:4179`) with a disposable database. Alternatively, point the diagnostic at an already-running disposable site with `--app http://127.0.0.1:4179`. It serves the same-origin WebAssembly from the actual app in that mode.

```sh
node tests/local-ui.mjs --origin http://127.0.0.1:4179 --database /path/to/test.sqlite --profile /path/to/test-profile --browser /path/to/chromium --remove
```

The screen check creates its own one-use invitation and fixture account. The optional `--remove` checks both missing-model decisions and deletes this browser's test weights. Model-download consent is separate from provider billing.
