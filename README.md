# Gemini 4 Live & Live Translate — Enterprise Airline VIP Concierge Showcase

> **What Is This Project?**  
> An interactive, production-style **Tier-3 Enterprise Airline Contact Center VIP Concierge ("Aria")** and **Multilingual Airport Gate-Desk Simultaneous Interpreter** built on **Google Cloud Run**, **BigQuery (`US`)**, **Cloud Firestore (`nam5`)**, and the **Gemini 4 Live API (`v1beta`)**.  
>
> Hold a printed boarding pass up to your camera **without saying a word** — Aria detects your booking proactively, speaks a natural conversational bridge in `~0.39s` while executing parallel SQL/WorldTracer/EU261 queries in the background, pauses mutating commits at a human-in-the-loop **Approval Gate**, hot-swaps workflow personas mid-call without reconnecting, and simultaneously translates the entire conversation across **70+ languages** in her own replicated voice.

> [!IMPORTANT]
> **Disclaimer — Synthetic Demonstration Data Only:**  
> All airline names, alliance brands, hotel brands, loyalty tiers (Star Alliance, Lufthansa, United Airlines, Sheraton, WorldTracer), flight numbers (`LH401`, `LH400`, `UA961`, `LH404`), PNR codes (`LH8942X`), baggage tags (`0220-774910-PRIO`), passenger records, and policy scenarios featured in this repository are **entirely synthetic and provided strictly for technical demonstration and educational purposes**. This project is not affiliated with, endorsed by, or connected to any real airline, hotel, or aviation organization.

---

## Why We Built This: Solving the Enterprise Real-Time Voice AI Bottleneck

Real-time voice and video AI agents face three notorious failure modes in high-stakes enterprise contact centers:

1. **The Speed-vs.-Reasoning Tradeoff ("Dead Air" or Hallucinated Policy):** When a distressed VIP passenger calls with a canceled transatlantic flight, a missing priority bag, and conflicting European aviation laws (EU261 Article 5(3) weather exemptions vs. Article 9 mandatory duty of care), traditional voice models either fall into awkward multi-second silence while calling backend databases or answer prematurely before reconciling legal exceptions.
2. **Passive Waiting Instead of Proactive Visual Awareness:** Classic multimodal agents wait for the user to read out cryptic 6-character PNRs (`LH8942X`) and 15-character baggage claim tags (`0220-774910-PRIO`) even when the printed documents are sitting right in front of the kiosk camera.
3. **Multilingual Friction at International Hubs:** Adding live speech translation at an international airport counter normally requires stitching together brittle ASR → MT → TTS cascades that lose speaker tone, introduce 5+ seconds of lag, and feed back into open gate microphones.

### How Gemini 4 Solves All Three in One Reference Architecture
* **Unified `gemini-4-live` Endpoint (`thinkingLevel: MINIMAL | LOW | MEDIUM | HIGH`)**: A single bidirectional WebSocket (`BidiGenerateContent` `v1beta`) delivers ultra-fast **`~0.39s` TTFA** at `MINIMAL` and deep background reasoning (**`79.6%` Tau Voice v2**) with immediate spoken fillers (`interactionStatus: IN_PROGRESS → IDLE`) and parallel `NON_BLOCKING` SQL tools at `LOW`/`MEDIUM`/`HIGH`.
* **Zero-Word Proactive Video (`proactivity.proactiveVideo: true`)**: Streams live webcam or virtual prop frames at `1 FPS` after `setupComplete`. Aria stays silent on static backgrounds and proactively speaks up the instant a boarding pass or hotel receipt becomes readable.
* **Dedicated `gemini-4-live-translate` Engine (`70+` Languages, `4,900+` Pairs)**: Streams audio-only `100ms` `16kHz` PCM chunks with **`~1.83s` Start Offset**, **instant voice replication** by default (mirroring the speaker's vocal tone and cadence), and **automatic echo reduction** for open airport speakers — demonstrated in **both** a Parallel Sidecar Translator and a Dedicated Gate-Desk Interpreter workspace.

---

## The Enterprise Scenario: Frankfurt Airport (`FRA`) IRROPS Escalation

Imagine walking up to a Star Alliance VIP Recovery Kiosk at **Frankfurt Airport (`FRA`)** during a major weather disruption:

* **Passenger:** `MANIKANDAN / C MR` — **Star Alliance Gold / United 1K / Lufthansa Senator** (`284,500` miles)
* **Disrupted Flight:** **`LH401` (`FRA → JFK`, codeshare `UA8845`, Business Class seat `04A`)** — status **`CANCELLED`**
* **Disruption Code:** **`WX84`** (*Severe Thunderstorm & ATC Ground Stop at FRA*) — plus a second seeded SQL policy rule **`MX12`** (*Carrier-Controlled Unscheduled Technical Fault*) so you can compare how EU261 legal reasoning flips dynamically!
* **Documents in Hand:**
  1. **Printed Boarding Pass & Orange Priority Baggage Tag:** PNR **`LH8942X`**, Priority Tag **`0220-774910-PRIO`**, WorldTracer PIR **`FRALH44912`** (bag currently secured in FRA Terminal 1 Priority Vault Container `AKE-44912`).
  2. **Sheraton Frankfurt Airport Hotel Folio:** **`EUR 245.00`** overnight hotel receipt from the disruption.

---

## What You Experience Live (Two Workspaces · 3-Act Concierge + Gate Interpreter)

### Workspace 1 — Tier-3 VIP Concierge ("Aria" on `gemini-4-live`)

1. **Act 1 · Zero-Word Proactive Video & Dual-Track Spoken Filler (`~0.39s` TTFA)**  
   Leave **Proactive Video ON** and `thinkingLevel: HIGH`. Silently hold **Prop 1** up to your webcam (or switch the viewport selector to **`Prop: Boarding Pass`** if you don't have a printer). **Say nothing.** Within ~1–2 seconds, Aria reads `LH8942X` and `0220-774910-PRIO` directly from the `1 FPS` video feed, opens with a warm conversational bridge (`interactionStatus: IN_PROGRESS`) asking whether you prefer a **Morning** or **Evening** departure and a **Window** or **Aisle** seat, and concurrently launches **3 `NON_BLOCKING` SQL queries** (`scan_boarding_pass_and_bag_tag`, `search_star_alliance_partner_flights`, `evaluate_eu261_and_vip_entitlement`) — rendering glanceable partner flight cards (`LH400` 747-8 Upper Deck, `UA961` 787-10 Polaris, `LH404` A340-600) and a split EU261 policy card in real time.

2. **Act 2 · Safe Barge-In, 3-Part Legal/VIP Synthesis & Operator Approval Gate**  
   Interrupt Aria mid-sentence to see instant `24kHz` audio playback flush (`serverContent.interrupted: true`) and upstream `toolCallCancellation` protection. Hold up **Prop 2** (**€245.00 Sheraton receipt**) and request **`LH400` at 08:30 AM, Upper Deck Window Seat `04A`**. Aria synthesizes all three policy tiers before finishing (`interactionStatus: IDLE`):
   * **EU261 Article 5(3) Weather Exemption (`WX84`):** Explains why the **€600** statutory cash penalty under Article 7 is legally exempt for severe thunderstorms at FRA *(contrast: asking about mechanical code `MX12` invokes full €600 Article 7(1)(c) eligibility)*.
   * **EU261 Article 9 Mandatory Right to Care:** Confirms that under **Article 9(1)(b) & (c)**, the airline is **100% legally required** to reimburse your **€245.00 Sheraton Frankfurt hotel bill + €45.00 meal voucher** regardless of weather.
   * **Star Alliance Gold / 1K Priority Override:** Authorizes a **\$350 USD Goodwill e-Credit + 25,000 bonus miles**, grants **Lufthansa Senator Lounge access (Gate Z50)**, and pauses the mutating `issue_rebooking_and_compensation_package` call at the interactive **Approval Gate** until you click **Approve & Commit** — writing an ACID transaction (`TXN-...`) to SQLite WAL + Cloud Firestore (`nam5`) and scheduling priority bag container `AKE-44912` for direct load onto `LH400`.

3. **Act 3 · Mid-Session `contextUpdate` & Parallel Live Translation Sidecar**  
   Open the **Workflow Phases** tab and switch live across **4 phases** (**01 Triage & Full** → **02 EU261 Legal Audit** → **03 VIP Supervisor Escalation** → **04 Post-Rebooking Lounge Guide**, which safely revokes all CRM write tools while keeping live Google Search grounding active) via `BidiGenerateContentContextUpdate` **without dropping the WebSocket**. Then toggle **Sidecar Translate** (e.g., German `de`, Hindi `hi`, Spanish `es`, Japanese `ja`) to downsample Aria's `24kHz` English output to `16kHz` PCM (`100ms` chunks) in real time and stream it into `gemini-4-live-translate` — listening to Aria translated simultaneously in **her own replicated voice** (`Original / Translated / Both` toggle).

### Workspace 2 — Dedicated Gate-Desk Simultaneous Interpreter (`gemini-4-live-translate`)

Click **Gate Interpreter** in the top bar for a dedicated face-to-face airport counter workspace:
* Searchable **70+ language** picker (German, Hindi, Spanish, Japanese, Korean, French, Arabic, Tamil, Mandarin, and 60+ more) with quick-pick airport hub chips.
* **Automatic Echo Reduction** tuned for open airport desk speakers and wearables, plus an optional **`echoTargetLanguage`** toggle.
* **Instant Voice Replication** (omits `speechConfig` so the interpreter mirrors the live speaker's pitch/tone) vs. **2,000+ Preset Voices** fetched from `GET /v1beta/voices?type=prebuilt`.
* Editable setup-only **Aviation & EU261 Glossary** (`systemInstruction`) keeping `LH8942X`, `LH400`, `WX84`, `MX12`, `0220-774910-PRIO`, and currency amounts exact.
* Live **Start Offset (`ms`)** HUD and a **Test Video Guard** button proving `/ws/translate` strictly enforces audio-only security by dropping video, text, and `contextUpdate` frames.

---

## Google Cloud System Architecture & Sequence Diagrams

Both diagrams follow **Google Cloud Architecture Center (`docs.cloud.google.com/architecture`)** conventions using official Google Cloud product icons (**Cloud Run**, **BigQuery**, **Cloud Firestore**, **Vertex AI**, **Agents**, **Media Translation**, **Text-to-Speech**, **Security & Identity**, **Databases**, and **Developer Tools**).

### 1. Unified System & Dual-Model WebSocket Topology (`v1beta`)
![Gemini 4 Live & Live Translate Google Cloud Architecture Topology](public/samples/architecture-topology-gemini-4.png)
*(High-resolution vector source: [`public/samples/architecture-topology-gemini-4.svg`](public/samples/architecture-topology-gemini-4.svg))*

* **Client Browser Workspace (External Zone):** Zero API keys in browser. Captures exact `100ms` (`1,600`-sample / `3,200`-byte) mono `16kHz` PCM16 via `AudioWorkletNode` ([`public/pcm-capture-worklet.js`](public/pcm-capture-worklet.js)), `1 FPS` JPEG webcam/prop frames, operator controls (`thinkingLevel`, 4 `contextUpdate` phases, Approval Gate), and dual-mode Live Translate receivers.
* **Cloud Run (`us-central1`, Node.js 22):** Single container (`--session-affinity --timeout=3600`) running [`server.js`](server.js) + [`src/live_protocol.js`](src/live_protocol.js) with optional env-driven Auth Gate (`HMAC HttpOnly` session cookie + HTTP Basic Auth + WebSocket `1008`), multiplexed `/ws/live` (`gemini-4-live`) and audio-only `/ws/translate` (`gemini-4-live-translate`) WebSocket proxies, and 5-minute TTL cached `GET /api/voices`.
* **Google Cloud Data & ACID Persistence:** Parameterized SQL reads from **BigQuery (`US`)** (`pnr_baggage_records`, `star_alliance_flight_inventory`, `eu261_policy_rules` with both `WX84` & `MX12`), approved ACID commits to **Cloud Firestore (`nam5`)** (`concierge_rebookings`), and an always-on local **SQLite WAL** mirror (`data/concierge_enterprise.db`) syncing automatically when Application Default Credentials (ADC) are active.
* **Gemini API (`v1beta`) & Verification Pipeline:** Direct upstream connections to `models/gemini-4-live`, `models/gemini-4-live-translate`, `GET /v1beta/voices`, and Google Search grounding — verified by **Gemini 4 Hydrogen (`gemini-4-hydrogen`)** 1M-context multimodal OCR/rubric evals and a deterministic 7/7 offline mock-WS unit test suite (`@google/genai@^3.7.0`).

### 2. Proactive Video, Dual-Track Reasoning, Approval Gate & Sidecar Sequence
![Gemini 4 Live Dual-Track & Sidecar Translation Sequence Diagram](public/samples/dual-track-sequence-gemini-4.png)
*(High-resolution vector source: [`public/samples/dual-track-sequence-gemini-4.svg`](public/samples/dual-track-sequence-gemini-4.svg))*

---

## Complete Gemini 4 Model Matrix & Official References

| Capability / Dimension | `gemini-4-live` (Unified Live Model) | `gemini-4-live-translate` (Live Interpreter) | `gemini-4-hydrogen` (Multimodal OCR / Judge) |
| :--- | :--- | :--- | :--- |
| **Model Identifier** | `models/gemini-4-live` | `models/gemini-4-live-translate` | `gemini-4-hydrogen` |
| **Role in This Demo** | **Tier-3 VIP Concierge ("Aria")** — Proactive Video, spoken fillers, background policy reasoning & CRM/SQL tools | **Two Live Modes:** (1) Parallel Sidecar translating Aria's 24kHz audio; (2) Dedicated Gate-Desk simultaneous interpreter | **Multimodal Document OCR & Automated LLM Policy Rubric Judge** (`evals/run_evals.js`) |
| **Protocol & Endpoint** | Bidirectional WebSocket (`BidiGenerateContent` **`v1beta`**) via `/ws/live` | Bidirectional WebSocket (`BidiGenerateContent` **`v1beta`**) via `/ws/translate` | Unary REST (`generateContent` **`v1beta`**) via `@google/genai@^3.7.0` |
| **Context Window** | `131,072` input / `65,536` output tokens (sliding compression `25k → 8k`) | Continuous real-time streaming pipeline | `1,000,000` unified tokens |
| **Thinking / Reasoning** | Unified `thinkingConfig.thinkingLevel`: **`MINIMAL`** (~0.39s TTFA) or **`LOW` / `MEDIUM` / `HIGH`** (79.6% Tau Voice v2, `includeThoughts: true`). `thinkingBudget` & `XHIGH` unsupported. | Not supported (pure low-latency simultaneous interpreter) | Supported (`low`, `medium`, `high`, `xhigh`) |
| **Input Modalities** | Audio (`16kHz` PCM, `100ms` AudioWorklet), Video (max `1 FPS` JPEG), Image, Text | **Audio-only** (`16kHz` PCM, **`100ms` chunks**). Server proxy strips video/text/`contextUpdate`. | Text, Image, Audio, Video, PDF |
| **Tools & Grounding** | `behavior: "NON_BLOCKING"` SQL/BigQuery/Firestore tools + `googleSearch: {}` + `toolCallCancellation` | **Not supported** (setup-only `systemInstruction` for domain glossary & register) | Supported |
| **Voices & Watermarking** | Default `Fola` · **2,000+ preset voices** (`GET /v1beta/voices?type=prebuilt`) · Tier-3 **custom voice replication** (`voice_...` / `voicekey_...` in `voiceConfig.voice`) · `languageCode` accents · **SynthID** | **Instant voice replication** by default (omit `speechConfig` to mirror speaker tone) or **2,000+ preset voices** (`voice_...`/`voicekey_...` rejected with `400`) · **SynthID** | N/A |
| **Key Differentiators** | **Proactive Video**, always-on Proactive Audio, mid-session **`contextUpdate`**, upgraded telephony VAD, session resumption | **70+ languages** (4,900+ pairs), **~1.83s** Start Offset, **automatic echo reduction**, `echoTargetLanguage` toggle | High-speed multimodal document extraction & rubric scoring |
| **Published Token Pricing** | \$3.00/1M audio in · \$12.00/1M audio out · \$1.00/1M image/video in (thinking tokens billed as output) | \$3.50/1M audio in · \$21.00/1M audio out (~\$0.037/min combined) | \$1.50/1M in · \$7.50/1M out |

### Official Documentation & Announcement Links
* **Announcement Blog (Dec 2, 2026) — Introducing Gemini 4 Live and Gemini 4 Live Translate:** https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-live-gemini-4-live-translate/
* **Gemini 4 Live (`gemini-4-live`) Model Guide:** https://ai.google.dev/gemini-api/docs/models/gemini-4-live
* **Live Translation (`gemini-4-live-translate`) Guide:** https://ai.google.dev/gemini-api/docs/live-api/live-translate
* **Live API Thinking (`thinkingLevel`, Verbal Fillers & `interactionStatus`):** https://ai.google.dev/gemini-api/docs/live-api/thinking
* **Live API Capabilities (Proactive Video, Telephony VAD, Barge-In, Context Updates):** https://ai.google.dev/gemini-api/docs/live-api/capabilities
* **Voices API & Tier-3 Custom Voice Replication (`GET/POST /v1beta/voices`):** https://ai.google.dev/gemini-api/docs/voice-replication
* **Gemini 4 Hydrogen (`gemini-4-hydrogen`) Release Guide:** https://ai.google.dev/gemini-api/docs/whats-new-gemini-4-hydrogen

---

## Repository Map & Production Engineering Highlights

| Module | Responsibilities |
| :--- | :--- |
| [`server.js`](server.js) | Express HTTP server + `createAppServer()` factory multiplexing `/ws/live` and `/ws/translate` via `noServer: true`, env-driven Auth Gate (`/auth/login`, `/auth/logout`, HMAC `HttpOnly` cookie, Basic Auth, WS `1008`), `/api/voices` proxy (5-min TTL cache), `/api/health`, `/api/config`, `/api/db-state`, `/api/reset-demo`, `contextUpdate` forwarding, `toolCallCancellation`, Approval Gate, and `sessionResumption` / `goAway` reconnects. |
| [`src/live_protocol.js`](src/live_protocol.js) | Pure, unit-tested builders & validators for `gemini-4-live` setup frames, `gemini-4-live-translate` setup frames, protobuf-wrapped `BidiGenerateContentContextUpdate` (`tools: { tools: [...] }`), voice routing (`prebuiltVoiceConfig` vs. custom `voice`), and `/ws/translate` audio-only guards. |
| [`src/crm_tools.js`](src/crm_tools.js) | 4 `NON_BLOCKING` CRM/WorldTracer/EU261 tools, 4 mid-session `WORKFLOW_PHASES`, Proactive Video system prompt, `DEFAULT_TRANSLATION_GLOSSARY`, 70+ `TRANSLATION_LANGUAGES`, `QUICK_PRESET_VOICES`, `REGIONAL_ACCENT_CODES`, and `VAD_PRESETS` (`Balanced`, `Noisy Airport / Telephony`, `Fast Turn-Taking`). |
| [`src/database_backend.js`](src/database_backend.js) | Dual-engine persistence layer executing real parameterized SQL (`SELECT`, `INSERT`, `UPDATE`) on SQLite WAL (`data/concierge_enterprise.db`) while syncing with **BigQuery (`US`)** and **Cloud Firestore (`nam5`)** when ADC is active, plus `resetDemoPassengerRecord()`. |
| [`src/seed_gcp_backend.js`](src/seed_gcp_backend.js) | CLI provisioning script (`npm run seed:gcp`) creating & seeding BigQuery tables (`WX84` + `MX12`) and the Firestore collection in `process.env.GCP_PROJECT_ID`. |
| [`public/index.html`](public/index.html), [`public/styles.css`](public/styles.css), [`public/app.js`](public/app.js) | Two-workspace console (**VIP Concierge** + **Gate Interpreter**) with unified `thinkingLevel` switcher, Proactive Video toggle, Approval Gate card, parallel Sidecar Translate ribbon, Search Live-inspired flight/EU261/grounding cards, slide-over Voices & Telephony VAD drawer, TTFA & Start-Offset HUD, SynthID badge, and filterable telemetry terminal. |
| [`public/pcm-capture-worklet.js`](public/pcm-capture-worklet.js) | `AudioWorkletProcessor` emitting exact `100ms` (`1,600`-sample) mono `16kHz` PCM16 chunks with hardware resampling and RMS audio metering. |
| [`evals/run_unit_tests.js`](evals/run_unit_tests.js) & [`evals/run_evals.js`](evals/run_evals.js) | Deterministic 7/7 offline mock-WS & REST test suite (`npm run test:unit`) + 8-stage live Gemini 4 evaluation harness (`npm run eval`) writing to [`evals/eval_report.json`](evals/eval_report.json). |

---

## Dual-Engine Google Cloud Data Backend

| Storage Layer | GCP Resource / File | Region / Location | Role in Concierge Tool Execution |
| :--- | :--- | :--- | :--- |
| **Google Cloud BigQuery** (`@google-cloud/bigquery`) | `<YOUR_GCP_PROJECT_ID>.star_alliance_concierge`<br/>• `pnr_baggage_records`<br/>• `star_alliance_flight_inventory`<br/>• `eu261_policy_rules` (`WX84` & `MX12`) | **`US` Multi-Region** | Operational & analytical tables storing passenger PNRs, WorldTracer priority bag vault locations, Star Alliance codeshare seat inventory, and EU261 legal clauses. |
| **Google Cloud Firestore** (`@google-cloud/firestore`) | `concierge_rebookings` collection | **`nam5` Multi-Region** | NoSQL document store persisting operator-approved ACID rebooking transactions (`TXN-...`), €245 hotel reimbursements, and \$350 VIP goodwill vouchers. |
| **Local SQLite ACID Mirror** (`better-sqlite3`) | `data/concierge_enterprise.db` (WAL mode) | Local Persistent Disk | Always-on relational SQL engine executing every parameterized query locally with sub-millisecond reads and automatic cloud sync when `gcloud` ADC is available. |

Seed remote BigQuery (`US`) & Firestore (`nam5`) tables in your Google Cloud project:
```bash
gcloud auth application-default login
export GCP_PROJECT_ID=your-gcp-project-id
npm run seed:gcp
```

---

## Printable Visual Demo Props & Stage Kit

Open `http://localhost:3080/samples/printable-demo-kit.html` to print both high-contrast airport props, inspect the architecture diagrams, and read the 3-act English + 5-language Gate Interpreter stage scripts:

| Prop 1: Boarding Pass & Priority Baggage Tag (`LH8942X`) | Prop 2: Frankfurt IRROPS & Sheraton Hotel Receipt (`EUR 245.00`) |
| :---: | :---: |
| ![Boarding Pass & Priority Bag Slip](public/samples/sample-fra-boarding-pass-slip.jpg) | ![Frankfurt IRROPS & Sheraton Hotel Receipt](public/samples/sample-fra-hotel-pir-receipt.jpg) |

> **No printer handy?** Switch the viewport source dropdown inside the app from **Live Webcam** to **`Prop: Boarding Pass`** or **`Prop: Hotel Receipt`** to stream the sample images directly into `gemini-4-live` at `1 FPS`.

---

## Quick Start & Cloud Run Deployment

### 1. Configure `.env` & Install Dependencies (Node.js ≥ 22)
```bash
cp .env.example .env
# Populate GEMINI_API_KEY (and optional GCP_PROJECT_ID, APP_AUTH_USER, APP_AUTH_PASS)
npm install
```

### 2. Start the Local Server
```bash
npm start
```
* **Main Console (VIP Concierge + Gate Interpreter):** `http://localhost:3080`
* **Health & Capability Manifest:** `http://localhost:3080/api/health`
* **2,000+ Preset Voices Proxy (`type=prebuilt`):** `http://localhost:3080/api/voices`
* **Live Database State Inspector:** `http://localhost:3080/api/db-state`
* **Printable Demo Kit & Diagrams:** `http://localhost:3080/samples/printable-demo-kit.html`

> **Optional Built-In Auth Gate:** When both `APP_AUTH_USER` and `APP_AUTH_PASS` are set in `.env` or Cloud Run env vars, the app automatically protects `/` with a Sign-In screen (`HMAC HttpOnly` cookie), protects `/api/*` with HTTP Basic Auth (`401`), and closes unauthenticated WebSocket upgrades to `/ws/live` and `/ws/translate` with code `1008`. Leave both unset for open local development.

### 3. Deploy to Google Cloud Run
Always pass `--session-affinity` and `--timeout=3600` to keep long-lived bidirectional `/ws/live` and `/ws/translate` WebSockets pinned to the same revision instance:
```bash
gcloud run deploy gemini-live-4-concierge \
  --source . \
  --region=us-central1 \
  --allow-unauthenticated \
  --no-invoker-iam-check \
  --session-affinity \
  --timeout=3600 \
  --set-env-vars="GEMINI_API_KEY=<KEY>,GEMINI_LIVE_MODEL=gemini-4-live,GEMINI_LIVE_TRANSLATE_MODEL=gemini-4-live-translate,GEMINI_OCR_MODEL=gemini-4-hydrogen,APP_AUTH_USER=<USER>,APP_AUTH_PASS=<PASS>,GCP_PROJECT_ID=your-gcp-project-id"
```

---

## Testing & Evaluation Suites

### 1. Offline Unit & Mock-WebSocket Integration Suite (`7/7`, Zero API Key Required)
```bash
npm run test:unit
```
Runs [`evals/run_unit_tests.js`](evals/run_unit_tests.js) against local mock upstream WebSocket and Voices REST servers, verifying:
* Dual-rule SQLite engine (`WX84` weather-exempt vs. `MX12` technical-eligible) and demo record reset.
* `gemini-4-live` `v1beta` setup constraints (`thinkingLevel`, `proactiveVideo`, no `proactiveAudio: false`, no `enableAffectiveDialog`, voice routing).
* `gemini-4-live-translate` instant voice replication (omitting `speechConfig`), `400` rejection of custom `voice_`/`voicekey_` IDs, audio-only frame dropping, and `startOffsetMs` telemetry.
* Protobuf-wrapped `contextUpdate.tools = { tools: [...] }`, `toolCallCancellation` suppression, Operator Approval Gate, and all REST endpoints.

### 2. Live 8-Stage Gemini 4 End-to-End Evaluation Suite (Requires `GEMINI_API_KEY`)
```bash
npm run eval
```
Runs [`evals/run_evals.js`](evals/run_evals.js) against the live Gemini API (`v1beta`) and writes timestamped telemetry to [`evals/eval_report.json`](evals/eval_report.json):
* **EVAL-01:** `NON_BLOCKING` tool schemas & dual-rule SQLite engine (`WX84` + `MX12`).
* **EVAL-02:** `gemini-4-hydrogen` multimodal OCR accuracy on both airport props.
* **EVAL-03A:** `gemini-4-live` (`thinkingLevel=HIGH`, `includeThoughts=true`) WS lifecycle, TTFA (`ms`), `1 FPS` video frame, `24kHz` audio chunks, `interactionStatus`, & `NON_BLOCKING` tools.
* **EVAL-03B:** `gemini-4-live` (`thinkingLevel=MINIMAL`) fast default mode TTFA & `turnComplete`.
* **EVAL-04:** `gemini-4-hydrogen` EU261 Art. 5(3) vs. Art. 9 + VIP \$350 + `LH400` automated rubric judge.
* **EVAL-05:** `gemini-4-live` **Proactive Video** zero-word unprompted boarding pass detection.
* **EVAL-06:** `gemini-4-live-translate` `v1beta` handshake, `100ms` `16kHz` PCM streaming & audio-only guard.
* **EVAL-07:** `GET /v1beta/voices?type=prebuilt` catalog verification & live mid-session `contextUpdate`.
