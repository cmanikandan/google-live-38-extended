# Gemini 4 Live (`gemini-4-live`) & Gemini 4 Live Translate (`gemini-4-live-translate`) — Enterprise Multimodal Showcase

> **Principal Architect Reference Implementation:** Full flagship Tier-3 airline contact center VIP concierge showcasing the unified **`gemini-4-live`** model (fast `MINIMAL` mode + background extended thinking `LOW`/`MEDIUM`/`HIGH` on a single `v1beta` endpoint, **Proactive Video**, **2,000+ preset voices** + Tier-3 custom voice replication, mid-session **`BidiGenerateContentContextUpdate`**, upgraded telephony VAD, `toolCallCancellation`, and human-in-the-loop approval gates), paired with **`gemini-4-live-translate`** (**70+ languages**, parallel sidecar translator + dedicated gate-desk simultaneous interpreter, instant voice replication, and automatic echo reduction), **`gemini-4-hydrogen`** for multimodal OCR & LLM rubric evaluation, and **Google Cloud BigQuery (`US`) + Cloud Firestore (`nam5`) + SQLite ACID (WAL)**.

> [!IMPORTANT]
> **Disclaimer — For Demonstration Purposes Only:**  
> All airline names, alliance names, hotel brands, loyalty tiers (e.g., Star Alliance, Lufthansa, United Airlines, Sheraton, WorldTracer), flight numbers (`LH401`, `LH400`, `UA961`, `LH404`), PNR codes (`LH8942X`), baggage tags (`0220-774910-PRIO`), passenger records, and policy scenarios featured in this repository are **entirely synthetic and used strictly for technical demonstration and educational purposes**. This project is not affiliated with, endorsed by, or connected to any real airline, hotel, or aviation organization.

---

## Official Documentation, Announcement & Model References

* **Official Announcement Blog (Dec 2, 2026) — Introducing Gemini 4 Live and Gemini 4 Live Translate:**  
  https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-live-gemini-4-live-translate/
* **Gemini 4 Live (`gemini-4-live`) — Model Documentation:**  
  https://ai.google.dev/gemini-api/docs/models/gemini-4-live
* **Gemini Live API — Live Translation (`gemini-4-live-translate`) Guide:**  
  https://ai.google.dev/gemini-api/docs/live-api/live-translate
* **Gemini Live API — Thinking (`thinkingLevel`, Verbal Fillers & `interactionStatus`):**  
  https://ai.google.dev/gemini-api/docs/live-api/thinking
* **Gemini Live API — Capabilities (Proactive Video, Telephony VAD, Barge-In, Context Updates):**  
  https://ai.google.dev/gemini-api/docs/live-api/capabilities
* **Gemini Voices API & Custom Voice Replication (`GET/POST /v1beta/voices`):**  
  https://ai.google.dev/gemini-api/docs/voice-replication
* **Gemini 4 Hydrogen (`gemini-4-hydrogen`) — Multimodal OCR & Agentic Model:**  
  https://ai.google.dev/gemini-api/docs/whats-new-gemini-4-hydrogen

---

## Complete Gemini 4 Model Matrix

| Capability / Dimension | `gemini-4-live` (Unified Live Model) | `gemini-4-live-translate` (Live Interpreter) | `gemini-4-hydrogen` (Multimodal OCR / Judge) |
| :--- | :--- | :--- | :--- |
| **Model Identifier** | `models/gemini-4-live` | `models/gemini-4-live-translate` | `gemini-4-hydrogen` |
| **Primary Role in Demo** | **Tier-3 VIP Concierge ("Aria")** — live video vision, spoken fillers, background reasoning & CRM/SQL tool execution | **Two live modes:** (1) Parallel Sidecar translating Aria's 24kHz audio; (2) Dedicated Gate-Desk simultaneous interpreter | **Multimodal Document OCR & Automated LLM Policy Rubric Judge** (`evals/run_evals.js`) |
| **API Protocol & Version** | Bidirectional WebSocket (`BidiGenerateContent` **`v1beta`**) via `/ws/live` | Bidirectional WebSocket (`BidiGenerateContent` **`v1beta`**) via `/ws/translate` | Unary REST (`generateContent` **`v1beta`**) via `@google/genai@^3.7.0` |
| **Context Window** | `131,072` input / `65,536` output tokens (with sliding-window compression `25k → 8k`) | Continuous streaming pipeline | `1,000,000` unified tokens |
| **Thinking / Reasoning** | Unified via `thinkingConfig.thinkingLevel`: **`MINIMAL`** (fast ~0.39s TTFA) or **`LOW` / `MEDIUM` / `HIGH`** (79.6% Tau Voice v2, `includeThoughts: true`). `thinkingBudget` & `XHIGH` unsupported. | Not supported (pure low-latency simultaneous interpreter) | Supported (`low`, `medium`, `high`, `xhigh`) |
| **Input Modalities** | Audio (`16kHz` PCM, `100ms` AudioWorklet), Video (max `1 FPS` JPEG), Image, Text | **Audio-only** (`16kHz` PCM, **`100ms` chunks**). Server proxy explicitly drops video/text/`contextUpdate`. | Text, Image, Audio, Video, PDF |
| **Tools & Grounding** | `behavior: "NON_BLOCKING"` SQL/BigQuery/Firestore tools + `googleSearch: {}` + `toolCallCancellation` | **Not supported** (setup-only `systemInstruction` for domain glossary & register) | Supported |
| **Voices & Watermarking** | Default `Fola` · **2,000+ preset voices** (`GET /v1beta/voices?type=prebuilt`) · Tier-3 **custom voice replication** (`voice_...` / `voicekey_...` in `voiceConfig.voice`) · `languageCode` accents · **SynthID** | **Instant voice replication** by default (omit `speechConfig` to mirror speaker tone/pitch) or **2,000+ preset voices** (`voice_...`/`voicekey_...` rejected with `400`) · **SynthID** | N/A |
| **Key Differentiators** | **Proactive Video** (`proactivity.proactiveVideo: true`), always-on Proactive Audio, mid-session **`contextUpdate`**, upgraded telephony VAD, session resumption | **70+ languages** (4,900+ pairs), **~1.83s** initial Start Offset, **automatic echo reduction** for open speakers/wearables, `echoTargetLanguage` toggle | High-speed multimodal document extraction & rubric scoring |
| **Published Token Pricing** | \$3.00/1M audio in · \$12.00/1M audio out · \$1.00/1M image/video in (thinking tokens billed as output) | \$3.50/1M audio in · \$21.00/1M audio out (~\$0.037/min combined; free tier 20k TPM) | \$1.50/1M in · \$7.50/1M out |

---

## Flagship Features Showcased

1. **Unified `gemini-4-live` Endpoint (`MINIMAL` / `LOW` / `MEDIUM` / `HIGH`)**: Toggle between ultra-low-latency direct dialogue (`MINIMAL`) and deep background reasoning (`LOW`/`MEDIUM`/`HIGH` with `includeThoughts: true` and `interactionStatus: IN_PROGRESS → IDLE`) from the segmented bar—no separate model endpoint required.
2. **Proactive Video (`proactivity.proactiveVideo: true`)**: Hold up printed boarding pass `LH8942X` (or switch the viewport selector to `Prop: Boarding Pass` / `Prop: Hotel Receipt`) **without speaking a word**—Aria stays silent on static scenes and proactively speaks up the moment a document becomes readable at `1 FPS`.
3. **Parallel Live Translation Sidecar (`gemini-4-live-translate`)**: Toggle **Sidecar Translate** inside the VIP Concierge workspace to downsample Aria's `24kHz` English output to `16kHz` PCM (`100ms` chunks) in real time and stream it concurrently to `/ws/translate` across 70+ languages with **instant voice replication** (preserving Aria's vocal tone and cadence) and an instant `Audio: Aria (Original) / Translated Sidecar / Both` switch.
4. **Dedicated Gate-Desk Simultaneous Interpreter (`gemini-4-live-translate`)**: Switch to the **Gate Interpreter** top-level workspace for hands-free face-to-face airport counter interpretation with a searchable **70+ language** picker, **automatic echo reduction**, **`echoTargetLanguage`** toggle, **Instant Voice Replication vs. 2,000+ Preset Voice** selector, editable setup-only **aviation & EU261 glossary**, live **Start Offset (`ms`)** telemetry, and a live **Test Video Guard** button proving `/ws/translate` safely drops non-audio frames.
5. **Mid-Session Context & Tool Hot-Swap (`BidiGenerateContentContextUpdate`)**: Switch live across 4 workflow phases (**01 Triage & Full**, **02 EU261 Legal Audit**, **03 VIP Supervisor Escalation**, **04 Post-Rebooking Lounge Guide**) without disconnecting the WebSocket—hot-swapping `systemInstruction` and protobuf-wrapped `tools: { tools: [...] }` with explicit prefix-cache invalidation telemetry.
6. **Human-in-the-Loop Operator Approval Gate**: Routine read-only lookups (`scan_boarding_pass_and_bag_tag`, `search_star_alliance_partner_flights`, `evaluate_eu261_and_vip_entitlement`) run automatically, while the mutating ACID commit (`issue_rebooking_and_compensation_package`) pauses for an interactive **Approve & Commit** / **Decline** confirmation.
7. **2,000+ Extended Voice Library + Tier-3 Custom Voice Replication**: Server-proxied `GET /api/voices` calling `GET /v1beta/voices?type=prebuilt` (5-min TTL cache, search, gender filter, pagination) plus regional accent selector (`speechConfig.languageCode`) and optional Tier-3 replicated `voice_...` / 7-day stateless `voicekey_...` input for `gemini-4-live`.
8. **Search Live-Inspired Glanceable Visual Cards**: Dynamic partner flight comparison cards (`LH400` 747-8 Upper Deck, `UA961` 787-10 Polaris, `LH404` A340-600) with clickable seat chips (`04A`, `03D`, `05K`), split **EU261 Art. 5(3) vs. Art. 9** card (supports both **`WX84`** weather-exempt and **`MX12`** technical-eligible rules!), **Google Search `groundingMetadata`** link chips, and merged streaming transcripts.
9. **Production Live Audio & Session Resilience**:
   * Low-latency `AudioWorkletNode` ([`public/pcm-capture-worklet.js`](public/pcm-capture-worklet.js)) emitting exact **100ms** (`1,600`-sample / `3,200`-byte) `16kHz` mono 16-bit PCM chunks with automatic hardware resampling.
   * Tracked `24kHz` playback buffer queue with instant flush on barge-in (`serverContent.interrupted: true`) and upstream `toolCallCancellation` suppression so canceled `NON_BLOCKING` tools never send stale `toolResponse` frames.
   * **Upgraded Telephony VAD** drawer (`Balanced`, `Noisy Airport / Telephony`, `Fast Turn-Taking` presets + `silenceDurationMs` / `prefixPaddingMs` tuning).
   * **`contextWindowCompression`** (`25,000 → 8,000` sliding window) and **`sessionResumption`** with automatic `goAway` reconnect to extend past the default 2-minute audio+video session limit.
   * Live **TTFA (`ms`)** and **Translation Start Offset (`ms`)** telemetry HUD + **SynthID** audio watermark badge.

---

## System Architecture & Sequence Diagrams (Google Cloud Architecture Center Style)

### 1. Unified System & Dual-Model WebSocket Topology (`v1beta`)
![Gemini 4 Live & Live Translate Architecture Topology](public/samples/architecture-topology-gemini-4.png)

### 2. Dual-Track Execution, Proactive Video, `contextUpdate` & Sidecar Translation Lifecycle
![Gemini 4 Live Dual-Track Sequence Lifecycle](public/samples/dual-track-sequence-gemini-4.png)

---

## Dual-Engine Database Backend ([`src/database_backend.js`](src/database_backend.js))

All 4 `NON_BLOCKING` tools execute parameterized SQL queries (`SELECT`, `INSERT`, `UPDATE`) across the dual-engine backend:

| Storage Layer | GCP Project / Resource | Region / Location | Role |
| :--- | :--- | :--- | :--- |
| **Google Cloud BigQuery** (`@google-cloud/bigquery`) | `<YOUR_GCP_PROJECT_ID>.star_alliance_concierge`<br/>• `pnr_baggage_records`<br/>• `star_alliance_flight_inventory`<br/>• `eu261_policy_rules` (`WX84` & `MX12`) | **`US` Multi-Region** | Cloud analytical & operational tables storing passenger PNRs, WorldTracer bag locations, Star Alliance seat inventory, and EU261 legal clauses. |
| **Google Cloud Firestore** (`@google-cloud/firestore`) | `concierge_rebookings` collection | **`nam5` Multi-Region** | NoSQL document store persisting confirmed ACID rebooking transactions (`TXN-...`), €245 hotel reimbursements, and \$350 VIP goodwill vouchers. |
| **Local SQLite ACID Store** (`better-sqlite3`) | `data/concierge_enterprise.db` (WAL mode) | Local Persistent Disk | Always-on relational engine executing every query locally and syncing with BigQuery + Firestore when `gcloud` ADC is available. |

Seed remote BigQuery & Firestore tables (after authenticating ADC):
```bash
gcloud auth application-default login
export GCP_PROJECT_ID=your-gcp-project-id
npm run seed:gcp
```

---

## Printable Visual Demo Props & Stage Kit

Open `http://localhost:3080/samples/printable-demo-kit.html` to print both airport props, view the updated architecture diagrams, and read the 3-act English + 5-language Gate Interpreter scripts:

| Prop 1: Boarding Pass & Priority Baggage Tag (`LH8942X`) | Prop 2: Frankfurt IRROPS & Sheraton Hotel Receipt (`EUR 245.00`) |
| :---: | :---: |
| ![Boarding Pass & Priority Bag Slip](public/samples/sample-fra-boarding-pass-slip.jpg) | ![Frankfurt IRROPS & Sheraton Hotel Receipt](public/samples/sample-fra-hotel-pir-receipt.jpg) |

*(If you don't have printed paper handy, switch the viewport dropdown inside the app from **Live Webcam** to **Prop: Boarding Pass** or **Prop: Hotel Receipt** to stream the sample images directly.)*

---

## Quick Start

### 1. Configure `.env` & Install Dependencies (Requires Node.js ≥ 22)
```bash
cp .env.example .env
# Populate GEMINI_API_KEY (and optional GCP_PROJECT_ID, APP_AUTH_USER, APP_AUTH_PASS)
npm install
```

### 2. Start the Server
```bash
npm start
```
* **Main Console (VIP Concierge + Gate Interpreter):** http://localhost:3080
* **Health & Capability Manifest:** http://localhost:3080/api/health
* **Voice Library Proxy (`type=prebuilt`):** http://localhost:3080/api/voices
* **Live Database State Inspector:** http://localhost:3080/api/db-state
* **Printable Demo Kit & Diagrams:** http://localhost:3080/samples/printable-demo-kit.html

### 3. Deploy to Cloud Run
Always include `--session-affinity` and `--timeout=3600` for bidirectional `/ws/live` and `/ws/translate` WebSockets:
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

## Testing & Evaluation Suites

### Offline Unit & Protocol Integration Suite (No API Key Required)
```bash
npm run test:unit
```
Runs [`evals/run_unit_tests.js`](evals/run_unit_tests.js) against local mock upstream WebSocket and Voices REST endpoints (`7/7` checks covering SQLite dual rules `WX84`/`MX12`, `gemini-4-live` setup constraints, `gemini-4-live-translate` instant voice replication & custom-voice rejection, protobuf-wrapped `contextUpdate.tools = { tools }`, `toolCallCancellation`, Approval Gate, audio-only frame dropping, `startOffsetMs` telemetry, and all REST endpoints).

### Live Gemini 4 End-to-End Evaluation Suite (Requires `GEMINI_API_KEY`)
```bash
npm run eval
```
Runs [`evals/run_evals.js`](evals/run_evals.js) against the live Gemini API (`v1beta`) and writes results to [`evals/eval_report.json`](evals/eval_report.json):
* **EVAL-01**: `NON_BLOCKING` tool schemas & dual-rule SQLite engine (`WX84` + `MX12`).
* **EVAL-02**: `gemini-4-hydrogen` multimodal OCR accuracy on both airport props.
* **EVAL-03A**: `gemini-4-live` (`thinkingLevel=HIGH`, `includeThoughts=true`) WS lifecycle, TTFA (`ms`), video frame, `24kHz` audio chunks, `interactionStatus`, & `NON_BLOCKING` tools.
* **EVAL-03B**: `gemini-4-live` (`thinkingLevel=MINIMAL`) fast default mode TTFA & `turnComplete`.
* **EVAL-04**: `gemini-4-hydrogen` EU261 Art. 5(3) vs Art. 9 + VIP \$350 + `LH400` rubric judge.
* **EVAL-05**: `gemini-4-live` **Proactive Video** zero-word unprompted boarding pass detection.
* **EVAL-06**: `gemini-4-live-translate` `v1beta` handshake, `100ms` `16kHz` PCM streaming & audio-only guard.
* **EVAL-07**: `GET /v1beta/voices?type=prebuilt` catalog check & live mid-session `contextUpdate`.
