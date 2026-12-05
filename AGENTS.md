# AGENTS.md — Project Context & Architectural Guide

## 1. Project Overview

**Repository**: `google-live-38-extended` (`gemini-4-live-concierge`)  
**Domain**: Tier-3 Enterprise Airline Contact Center VIP Concierge (Star Alliance / Lufthansa / United 1K IRROPS Escalation)

> **Disclaimer**: All airline names, hotel brands, loyalty programs, flight numbers, PNRs, baggage records, and receipts in this project are **fictitious/synthetic and provided strictly for technical demonstration purposes**.

This project is a flagship reference architecture demonstrating **Gemini 4 Live (`gemini-4-live`)**, **Gemini 4 Live Translate (`gemini-4-live-translate`)**, and **Gemini 4 Hydrogen (`gemini-4-hydrogen`)** on the Gemini API **`v1beta`** endpoint with **`@google/genai@^3.7.0`**.

### Core Capabilities Demonstrated
1. **Unified `gemini-4-live` Endpoint (`thinkingConfig.thinkingLevel`)**:
   - Single WebSocket endpoint (`BidiGenerateContent` `v1beta`) replacing separate fast vs. extended-thinking models.
   - `MINIMAL` (fast default mode, ~0.39s TTFA, `turnComplete` lifecycle) vs. `LOW` | `MEDIUM` | `HIGH` (background reasoning with `includeThoughts: true`, `interactionStatus: IN_PROGRESS → IDLE`, `NON_BLOCKING` tools only).
   - `thinkingBudget` and `XHIGH` are **not** supported on `gemini-4-live`.
   - `proactiveAudio` is permanently enabled (**never** send `proactiveAudio: false`). `enableAffectiveDialog` is removed (**never** send it).
2. **Proactive Video (`proactivity.proactiveVideo: true`, max 1 FPS)**:
   - Streams live webcam or sample-prop JPEG frames (`realtimeInput.video`) after `setupComplete`.
   - Unprompted detection of printed boarding pass `LH8942X` (`LH401`, `WX84`, bag tag `0220-774910-PRIO`) and Sheraton Frankfurt hotel receipt (`EUR 245.00`, PIR `FRALH44912`).
3. **Dual-Mode `gemini-4-live-translate` (`/ws/translate`, 70+ Languages)**:
   - **Parallel Sidecar Translator**: Downsamples Aria's `24kHz` PCM output to `16kHz` PCM in `100ms` chunks (`1,600` samples / `3,200` bytes) and streams concurrently into `gemini-4-live-translate` with default **instant voice replication** (omitting `speechConfig`).
   - **Dedicated Gate-Desk Interpreter Workspace**: Face-to-face speakerphone translation with **automatic echo reduction**, `echoTargetLanguage` toggle, instant replication vs. preset voice picker, and setup-only aviation glossary (`systemInstruction`).
   - **Audio-Only Constraint**: `/ws/translate` rejects custom `voice_...` / `voicekey_...` IDs (`400 INVALID_ARGUMENT` upstream) and strips `tools`, `thinkingConfig`, `proactivity`, `realtimeInput.video`, `realtimeInput.text`, `clientContent`, and `contextUpdate`.
4. **Mid-Session Context Updates (`BidiGenerateContentContextUpdate`)**:
   - 4 workflow phases (**Triage & Full**, **EU261 Legal Audit**, **VIP Supervisor Escalation**, **Post-Rebooking Lounge Guide**) hot-swap `systemInstruction` and `tools` without reconnecting.
   - **Wire schema requirement**: Per `@google/genai@3.7.0`, `contextUpdate.tools` **must** be wrapped in `{ tools: Tool[] }` (presence wrapper distinguishing unset vs. clear-all `[]`). Updating preamble invalidates the session prefix cache.
5. **Extended Voice Library (2,000+ Preset Voices) & Tier-3 Custom Voice Replication**:
   - `GET /api/voices` proxies `GET /v1beta/voices?type=prebuilt` server-side with a 5-minute TTL cache.
   - `gemini-4-live` routes prebuilt names to `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` and Tier-3 replicated `voice_...` / stateless 7-day `voicekey_...` IDs to `speechConfig.voiceConfig.voice`, plus optional `speechConfig.languageCode`.
6. **Production Resilience, Approval Gate & Multi-Clause Policy Reasoning**:
   - Low-latency `AudioWorkletNode` (`public/pcm-capture-worklet.js`, exact 100ms 16kHz PCM16 chunks).
   - Barge-in playback flush (`serverContent.interrupted`) + `toolCallCancellation` suppression of stale `NON_BLOCKING` `toolResponse` frames.
   - Optional human-in-the-loop **Approval Gate** pausing `issue_rebooking_and_compensation_package` until operator click approval.
   - `contextWindowCompression` (`"25000"` → `"8000"` sliding window) & `sessionResumption` (`goAway` auto-reconnect).
   - Dual EU261 rule support: **`WX84`** (weather — Art. 7 €600 exempt under Art. 5(3); Art. 9 €245 hotel + €45 meals mandatory) and **`MX12`** (carrier-controlled technical fault — Art. 7 €600 eligible) + Star Alliance Gold / 1K override (\$350 USD voucher + 25,000 bonus miles).
   - SynthID imperceptible watermark on all synthesized audio streams.

---

## 2. Repository Structure & Key Files

| File / Directory | Purpose |
| :--- | :--- |
| [`server.js`](server.js) | Express HTTP server + `createAppServer()` factory multiplexing `/ws/live` (`gemini-4-live`) and `/ws/translate` (`gemini-4-live-translate`) via `noServer: true` on `BidiGenerateContent` **`v1beta`**. Implements auth gate (`/auth/login`, `/auth/logout`, `concierge_session` HMAC cookie + HTTP Basic Auth), `/api/health`, `/api/config`, `/api/voices` proxy, `/api/db-state`, `/api/reset-demo`, `contextUpdate` forwarding, `toolCallCancellation`, approval gate, and `sessionResumption` / `goAway` handling. |
| [`src/live_protocol.js`](src/live_protocol.js) | Pure, unit-tested builders & validators for `gemini-4-live` setup frames, `gemini-4-live-translate` setup frames, protobuf-wrapped `BidiGenerateContentContextUpdate`, voice routing (`prebuiltVoiceConfig` vs `voice`), and `/ws/translate` audio-only frame filtering. |
| [`src/crm_tools.js`](src/crm_tools.js) | Declares the 4 `behavior: "NON_BLOCKING"` CRM/WorldTracer/EU261 tools, `WORKFLOW_PHASES` (4 mid-session `contextUpdate` personas/toolsets), `buildConciergeSystemInstruction()` (with Proactive Video addendum), `DEFAULT_TRANSLATION_GLOSSARY`, 70+ `TRANSLATION_LANGUAGES`, `QUICK_PRESET_VOICES`, `REGIONAL_ACCENT_CODES`, and `VAD_PRESETS`. |
| [`src/database_backend.js`](src/database_backend.js) | Dual-engine persistence layer: parameterized ACID SQLite (`data/concierge_enterprise.db` in WAL mode, seeded with `LH8942X`, 3 Star Alliance flights, and `WX84` + `MX12` EU261 rules) syncing with BigQuery (`US`) and Firestore (`nam5`) when ADC is active, plus `resetDemoPassengerRecord()`. |
| [`src/seed_gcp_backend.js`](src/seed_gcp_backend.js) | CLI provisioning script (`npm run seed:gcp`) creating & seeding BigQuery tables (`WX84` & `MX12`) and Firestore collection in `process.env.GCP_PROJECT_ID`. |
| [`public/index.html`](public/index.html), [`public/styles.css`](public/styles.css), [`public/app.js`](public/app.js) | Flagship two-workspace UI (**VIP Concierge** + **Gate Interpreter**) with unified `thinkingLevel` switcher, Proactive Video toggle, Approval Gate card, parallel Live Translation Sidecar ribbon, Search Live-inspired flight/EU261/grounding cards, mid-session Workflow Phases tab, slide-over Voices & Telephony VAD drawer, TTFA & Start-Offset HUD, and filterable protocol telemetry terminal. |
| [`public/pcm-capture-worklet.js`](public/pcm-capture-worklet.js) | `AudioWorkletProcessor` emitting exact `100ms` (`1,600`-sample) mono 16-bit PCM frames at `16kHz` with linear resampling and RMS metering. |
| [`public/samples/printable-demo-kit.html`](public/samples/printable-demo-kit.html) | Printable high-contrast airport prop kit (`sample-fra-boarding-pass-slip.jpg`, `sample-fra-hotel-pir-receipt.jpg`), Google Cloud Architecture Center diagrams (`architecture-topology-gemini-4.png`, `dual-track-sequence-gemini-4.png` + `.svg` sources), 3-act script, and 5-language Gate Interpreter test phrases. |
| [`evals/run_unit_tests.js`](evals/run_unit_tests.js) | Deterministic offline unit & integration test suite (`npm run test:unit`, 7 tests, zero API key required) using local mock upstream WebSocket & Voices REST servers. |
| [`evals/run_evals.js`](evals/run_evals.js) | Live 8-stage Gemini 4 evaluation suite (`npm run eval`, requires `GEMINI_API_KEY`) writing to `evals/eval_report.json`. |
| [`Dockerfile`](Dockerfile) & [`.dockerignore`](.dockerignore) | Container image specification (`node:22-bookworm-slim` matching `@google/genai@^3.7.0` Node ≥22 requirement, with `python3 make g++` for `better-sqlite3`). |
| `DEMO_TALKING_SCRIPT.md` | **Local-only** personal stage talking script. Listed in [`.gitignore`](.gitignore) and must **never** be committed or pushed. |

---

## 3. Environment Variables & Configuration

Configure runtime settings via `.env` (copied from [`.env.example`](.env.example)) or Cloud Run env vars:

```ini
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_LIVE_MODEL=gemini-4-live
GEMINI_LIVE_TRANSLATE_MODEL=gemini-4-live-translate
GEMINI_OCR_MODEL=gemini-4-hydrogen
GEMINI_API_VERSION=v1beta
GCP_PROJECT_ID=your-gcp-project-id
BQ_DATASET=star_alliance_concierge
APP_AUTH_USER=your_test_username_here
APP_AUTH_PASS=your_test_password_here
PORT=3080
```

### Authentication Protection Behavior (`server.js`)
- When **both** `APP_AUTH_USER` and `APP_AUTH_PASS` are defined:
  - Unauthenticated requests to `/` or static assets receive HTTP `401` rendering the Sign-In screen (`POST /auth/login`).
  - Unauthenticated requests to `/api/*` receive HTTP `401` with `WWW-Authenticate: Basic realm="Gemini 4 Live Concierge"`.
  - Unauthenticated WebSocket upgrades to `/ws/live` or `/ws/translate` are closed with code `1008` (`Unauthorized`).
- When unset, the app runs in open local mode so `npm run test:unit`, `npm run eval`, and local demos work seamlessly.

---

## 4. Cloud Run Deployment Guidelines

Always include `--session-affinity` and `--timeout=3600` for bidirectional `/ws/live` and `/ws/translate` WebSockets (plus `--no-invoker-iam-check` if org policy blocks `allUsers`):

```bash
gcloud run deploy gemini-live-4-concierge \
  --source . \
  --region=us-central1 \
  --allow-unauthenticated \
  --no-invoker-iam-check \
  --session-affinity \
  --timeout=3600 \
  --set-env-vars="GEMINI_API_KEY=<KEY>,GEMINI_LIVE_MODEL=gemini-4-live,GEMINI_LIVE_TRANSLATE_MODEL=gemini-4-live-translate,GEMINI_OCR_MODEL=gemini-4-hydrogen,APP_AUTH_USER=<USER>,APP_AUTH_PASS=<PASS>,GCP_PROJECT_ID=<PROJECT_ID>"
```

---

## 5. Strict Security & Git Hygiene Rules for Agents

1. **Zero Secrets in Git**: Never commit `.env`, `GEMINI_API_KEY`, `GITHUB_PAT`, or `APP_AUTH_USER` / `APP_AUTH_PASS` credentials to any tracked file or commit message.
2. **No Hardcoded Real GCP Project IDs**: Always use `<YOUR_GCP_PROJECT_ID>` or `your-gcp-project-id` as the default fallback in source code and docs; inject real IDs strictly via `process.env.GCP_PROJECT_ID`.
3. **Never Push `DEMO_TALKING_SCRIPT.md`**: Keep `DEMO_TALKING_SCRIPT.md` in [`.gitignore`](.gitignore).
4. **Accurate Evaluation Telemetry Only**: Never fabricate live Gemini API evaluation results in `evals/eval_report.json` when running without `GEMINI_API_KEY`. Clearly distinguish offline `npm run test:unit` runs from live `npm run eval` runs.
