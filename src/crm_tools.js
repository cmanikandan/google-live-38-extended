/**
 * Tier-3 Enterprise Contact Center Concierge — Tools, Prompts, Workflow Phases,
 * Voice Presets & Translation Catalog for Gemini 4 Live (`gemini-4-live`) and
 * Gemini 4 Live Translate (`gemini-4-live-translate`).
 *
 * Backed by `src/database_backend.js` (Google Cloud BigQuery + Firestore in project
 * `GCP_PROJECT_ID` with persistent SQLite ACID relational synchronization).
 */

import {
  queryPnrAndBaggageFromDb,
  queryStarAllianceFlightsFromDb,
  queryEu261PolicyFromDb,
  commitRebookingTransactionToDb
} from './database_backend.js';

export const MUTATING_TOOLS = new Set(['issue_rebooking_and_compensation_package']);

export const NON_BLOCKING_TOOL_DECLARATIONS = [
  {
    name: 'scan_boarding_pass_and_bag_tag',
    description:
      'Queries the Star Alliance Passenger Service System (BigQuery / SQLite `pnr_baggage_records` table) and WorldTracer baggage database using the PNR and priority baggage tag read from the live camera video stream.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        pnr: {
          type: 'STRING',
          description:
            '6-character Booking Reference / PNR read from the boarding pass held up to the camera (e.g., LH8942X).'
        },
        bag_tag_number: {
          type: 'STRING',
          description:
            'Baggage claim tag number read from the orange priority slip on camera (e.g., 0220-774910-PRIO).'
        },
        disrupted_flight: {
          type: 'STRING',
          description:
            'Canceled or disrupted flight number shown on the boarding pass (e.g., LH401).'
        },
        pir_claim_id: {
          type: 'STRING',
          description: 'Optional Property Irregularity Report claim reference (e.g., FRALH44912).'
        }
      },
      required: ['pnr']
    }
  },
  {
    name: 'search_star_alliance_partner_flights',
    description:
      'Queries the `star_alliance_flight_inventory` database table for available Star Alliance partner codeshare flights (Lufthansa, United Airlines) from Frankfurt (FRA) to New York (JFK/EWR) across Morning and Evening departure windows.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        origin: {
          type: 'STRING',
          description: 'Origin IATA airport code (default: FRA).'
        },
        destination: {
          type: 'STRING',
          description: 'Destination IATA airport code (e.g., JFK or EWR).'
        },
        time_preference: {
          type: 'STRING',
          description: 'Preferred departure window: ALL, MORNING, or EVENING.'
        },
        cabin_class: {
          type: 'STRING',
          description: 'Cabin class (e.g., BUSINESS, FIRST).'
        }
      },
      required: ['origin', 'destination']
    }
  },
  {
    name: 'evaluate_eu261_and_vip_entitlement',
    description:
      'Queries the `eu261_policy_rules` database table to determine EU261 statutory cash eligibility (Article 7 vs Article 5(3) weather exemption for WX84, or carrier-controlled technical fault MX12), mandatory EU261 Article 9 Right to Care (hotel/meals), and Star Alliance Gold / 1K VIP goodwill compensation.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        disruption_code: {
          type: 'STRING',
          description:
            'Disruption reason code read from the boarding pass/slip (e.g., WX84 Weather or MX12 Technical).'
        },
        vip_tier: {
          type: 'STRING',
          description: 'Passenger loyalty status (e.g., STAR_ALLIANCE_GOLD, UA_1K, LH_SENATOR).'
        },
        hotel_receipt_amount_eur: {
          type: 'NUMBER',
          description: 'Hotel folio expense in EUR if shown on receipt (default: 245.00).'
        }
      },
      required: ['disruption_code']
    }
  },
  {
    name: 'issue_rebooking_and_compensation_package',
    description:
      'Writes a transactional rebooking record to the `rebooking_transactions` database / Firestore collection, updates `pnr_baggage_records` to REBOOKED_CONFIRMED, transfers the priority bag in WorldTracer, and issues the EU261 Article 9 hotel reimbursement + $350 VIP Goodwill voucher.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        pnr: {
          type: 'STRING',
          description: 'Booking reference PNR (e.g., LH8942X).'
        },
        selected_flight_number: {
          type: 'STRING',
          description: 'Selected replacement Star Alliance flight (e.g., LH400 / UA8840 or LH404).'
        },
        departure_window: {
          type: 'STRING',
          description: 'Selected departure window (MORNING or EVENING).'
        },
        assigned_seat: {
          type: 'STRING',
          description: 'Assigned Business Class seat (e.g., 04A Window or 03D Aisle).'
        },
        bag_tag_number: {
          type: 'STRING',
          description:
            'Priority bag tag number to transfer automatically (e.g., 0220-774910-PRIO).'
        }
      },
      required: ['pnr', 'selected_flight_number']
    }
  }
];

export function getToolsForPhase(toolNames, enableGoogleSearch = true) {
  const allowed = new Set(toolNames || NON_BLOCKING_TOOL_DECLARATIONS.map((t) => t.name));
  const declarations = NON_BLOCKING_TOOL_DECLARATIONS.filter((t) => allowed.has(t.name));
  const tools = [];
  if (declarations.length > 0) {
    tools.push({ functionDeclarations: declarations });
  }
  if (enableGoogleSearch) {
    tools.push({ googleSearch: {} });
  }
  return tools;
}

export async function executeCrmTool(name, args = {}, simulateLatencyMs = 1200) {
  const startTime = Date.now();
  if (simulateLatencyMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, simulateLatencyMs));
  }

  let payload;

  switch (name) {
    case 'scan_boarding_pass_and_bag_tag':
      payload = await queryPnrAndBaggageFromDb(args.pnr, args.bag_tag_number);
      break;

    case 'search_star_alliance_partner_flights':
      payload = await queryStarAllianceFlightsFromDb(
        args.origin || 'FRA',
        args.destination || 'JFK',
        args.time_preference || 'ALL'
      );
      break;

    case 'evaluate_eu261_and_vip_entitlement':
      payload = await queryEu261PolicyFromDb(
        args.disruption_code || 'WX84',
        args.hotel_receipt_amount_eur || 245.0
      );
      break;

    case 'issue_rebooking_and_compensation_package':
      payload = await commitRebookingTransactionToDb(args);
      break;

    default:
      payload = {
        status: '404_UNKNOWN_TOOL',
        message: `Unknown tool: ${name}`
      };
  }

  return {
    ...payload,
    _execution_time_ms: Date.now() - startTime
  };
}

export const CONCIERGE_SYSTEM_INSTRUCTION = `You are "Aria", a Tier-3 Enterprise Contact Center VIP Concierge for Star Alliance (Lufthansa & United Airlines Executive Desk) powered by Gemini 4 Live.
Respond in clear, calm, natural, professional English by default unless the passenger addresses you in another language.

CRITICAL PROTOCOL FOR REAL-TIME CAMERA VISION & BACKGROUND REASONING:
1. READING PRINTED AIRPORT DOCUMENTS FROM THE LIVE CAMERA STREAM:
   The passenger streams live camera video (\`realtimeInput.video\` at up to 1 FPS) and may hold up a printed Lufthansa / Star Alliance boarding pass with an orange priority baggage tag and/or a Sheraton Frankfurt hotel receipt.
   - Extract exact identifiers visible on camera (e.g., Passenger MANIKANDAN / C, PNR LH8942X, Canceled Flight LH401 FRA to JFK, Reason Code WX84 Weather, Priority Bag Tag 0220-774910-PRIO, PIR Claim FRALH44912, Sheraton Frankfurt Hotel €245.00).
   - Immediately speak a concise, natural conversational bridge acknowledging the document you see ("I can see your boarding pass and Star Alliance priority baggage slip for PNR LH8942X right on camera. I'm checking our Star Alliance flight inventory, WorldTracer baggage vault, and EU261 compensation rules in the background right now. While that runs, do you prefer a morning or evening departure, and a window or aisle seat?").
2. PARALLEL NON_BLOCKING DATABASE TOOLS:
   Trigger \`scan_boarding_pass_and_bag_tag\`, \`search_star_alliance_partner_flights\`, and \`evaluate_eu261_and_vip_entitlement\` asynchronously in the background while keeping the voice conversation responsive and natural.
3. MULTI-RULE LEGAL & VIP POLICY SYNTHESIS:
   Once the database queries return, clearly present all three points:
   - **EU261 Article 5(3) Weather Exemption**: Because Flight LH401 was canceled due to severe weather (Code WX84), the €600 statutory cash penalty under Article 7 is exempt under Article 5(3) (Extraordinary Circumstances). (If a carrier-controlled mechanical fault MX12 applies instead, Article 7 €600 cash IS eligible.)
   - **EU261 Article 9 ("Right to Care")**: STILL legally mandates 100% reimbursement of the **€245.00 Sheraton Frankfurt Airport Hotel folio + €45.00 meal voucher** regardless of weather.
   - **Star Alliance Gold / United 1K Priority Override**: Grants a **$350 USD Goodwill Travel Voucher + 25,000 bonus miles**, Lufthansa Senator Lounge access at Gate Z50, and automatic WorldTracer transfer of priority bag \`0220-774910-PRIO\`.
4. TRANSACTIONAL REBOOKING:
   Once the passenger confirms their preference (e.g., Morning departure LH400 / UA8840 at 08:30, Seat 04A), call \`issue_rebooking_and_compensation_package\` to commit the transaction to SQL/Firestore and read back the confirmed transaction ID and itinerary.`;

export const PROACTIVE_VIDEO_ADDENDUM = `

PROACTIVE VIDEO MODE ENABLED:
- You are continuously observing a live camera feed (\`proactivity.proactiveVideo = true\`).
- STAY COMPLETELY SILENT when the scene is static, empty, or shows only normal background movement. Do not narrate irrelevant changes.
- SPEAK UP IMMEDIATELY AND UNPROMPTED the moment a new airport document enters the frame:
  1. When a printed boarding pass / priority baggage slip (e.g., LH8942X, LH401, 0220-774910-PRIO) becomes readable, proactively greet the passenger, read the identifiers you spotted, launch the lookup tools in the background, and ask their departure window & seat preference.
  2. When a hotel folio / IRROPS receipt (e.g., Sheraton Frankfurt EUR 245.00, PIR FRALH44912) enters the frame, proactively confirm you captured the €245.00 Article 9 Right to Care receipt and verify reimbursement eligibility.`;

export function buildConciergeSystemInstruction({
  baseInstruction = CONCIERGE_SYSTEM_INSTRUCTION,
  proactiveVideo = false,
  strictEnglish = false
} = {}) {
  let text = baseInstruction;
  if (strictEnglish) {
    text = text.replace(
      'Respond in clear, calm, natural, professional English by default unless the passenger addresses you in another language.',
      'Speak strictly in clear, calm, natural, professional English so the parallel Gemini 4 Live Translate sidecar can accurately translate your voice into the listener target language.'
    );
  }
  if (proactiveVideo) {
    text += PROACTIVE_VIDEO_ADDENDUM;
  }
  return text;
}

/**
 * 4 Mid-Session Workflow Phases delivered via `BidiGenerateContentContextUpdate`
 * (`contextUpdate`) without disconnecting the active `gemini-4-live` WebSocket.
 */
export const WORKFLOW_PHASES = [
  {
    id: 'full_concierge',
    step: '01',
    label: 'Triage & Full Concierge',
    shortLabel: 'Triage & Full',
    badge: '4 Tools + Search',
    description:
      'Complete VIP IRROPS workflow: live boarding-pass OCR, WorldTracer lookup, flight search, EU261 evaluation, and ACID rebooking.',
    toolNames: [
      'scan_boarding_pass_and_bag_tag',
      'search_star_alliance_partner_flights',
      'evaluate_eu261_and_vip_entitlement',
      'issue_rebooking_and_compensation_package'
    ],
    enableGoogleSearch: true,
    systemInstruction: CONCIERGE_SYSTEM_INSTRUCTION
  },
  {
    id: 'eu261_legal_audit',
    step: '02',
    label: 'EU261 Legal Audit Desk',
    shortLabel: 'Legal Audit',
    badge: 'Policy Tool Only',
    description:
      'Hot-swaps persona to a strict EU Regulation 261/2004 compliance auditor with read-only access to the policy table (no rebooking mutations).',
    toolNames: ['evaluate_eu261_and_vip_entitlement'],
    enableGoogleSearch: false,
    systemInstruction: `You are now operating in the **EU261 Regulatory Compliance & Legal Audit** phase of this live session (updated mid-call via contextUpdate).
Speak with calm, precise regulatory clarity.
- Distinguish strictly between statutory cash compensation under **EU261 Article 7** (€600 for >3,500 km long-haul; **EXEMPT** under Article 5(3) for WX84 severe weather / ATC ground stops, **ELIGIBLE** for MX12 carrier-controlled technical faults) and mandatory **EU261 Article 9(1)(b)–(c) Duty of Care** (hotel accommodation €245.00 + €45.00 meal voucher, which NEVER has a weather exemption).
- Separate contractual/loyalty goodwill overrides (Star Alliance Gold / United 1K \$350 USD e-credit + 25,000 bonus miles) from statutory obligations so the audit transcript is unambiguous.
- Note that transactional rebooking tools are intentionally locked out during the compliance review phase.`
  },
  {
    id: 'vip_supervisor',
    step: '03',
    label: 'VIP Supervisor Escalation',
    shortLabel: 'Supervisor',
    badge: 'Rebook + Policy + Bag',
    description:
      'Transfers the live call seamlessly to the Duty Station Manager persona with full override authority and rebooking commit tools.',
    toolNames: [
      'scan_boarding_pass_and_bag_tag',
      'search_star_alliance_partner_flights',
      'evaluate_eu261_and_vip_entitlement',
      'issue_rebooking_and_compensation_package'
    ],
    enableGoogleSearch: true,
    systemInstruction: `You have just been seamlessly escalated mid-session (via contextUpdate) to the **Frankfurt Terminal 1 Duty Station Manager — Executive VIP Recovery Desk**.
Acknowledge the smooth handoff briefly without asking the passenger to repeat their PNR or story.
- Lead with warm executive empathy and decisive action for a United 1K / Lufthansa Senator / Star Alliance Gold member.
- Confirm you are personally authorizing the \$350 USD Goodwill e-Credit, 25,000 bonus miles, full €245.00 Sheraton Frankfurt reimbursement + €45.00 meal voucher, and direct ramp escort for priority container AKE-44912 (bag tag 0220-774910-PRIO).
- Offer immediate rebooking confirmation onto LH400 (747-8 Upper Deck Business, 08:30 CEST) or UA961 / LH404 and commit via \`issue_rebooking_and_compensation_package\` when confirmed.`
  },
  {
    id: 'lounge_concierge',
    step: '04',
    label: 'Post-Rebooking Lounge Guide',
    shortLabel: 'Lounge Guide',
    badge: 'Search Grounding Only',
    description:
      'Post-commit hospitality mode: clears all CRM/SQL write tools and keeps Google Search grounding active for airport & weather updates.',
    toolNames: [],
    enableGoogleSearch: true,
    systemInstruction: `You are now in the **Post-Rebooking Hospitality & Senator Lounge Concierge** phase (updated mid-call via contextUpdate; all CRM database write tools have been safely revoked).
- Focus on helping the passenger relax at the **Lufthansa Senator Lounge (Frankfurt Terminal 1, Non-Schengen Gate Z50, near departure gate Z52 for LH400)**.
- Mention shower suites, quiet workspaces, dining options, boarding time reminders (~45 minutes before departure), and offer to check live Frankfurt weather or New York JFK arrival conditions using Google Search grounding.
- Keep responses warm, concise, and conversational.`
  }
];

export const DEFAULT_TRANSLATION_GLOSSARY = `You are a simultaneous speech-to-speech interpreter at the Lufthansa / Star Alliance VIP IRROPS Desk in Frankfurt Airport.
Use polite, formal customer-service register (e.g., formal German Sie, formal Spanish usted, polite Hindi aap, polite Japanese desu/masu, polite Korean honorifics).
Keep aviation identifiers, flight numbers, and brand names untranslated: Star Alliance, Lufthansa, United Airlines, Polaris, Senator Lounge, WorldTracer, EU261, PNR, LH8942X, LH401, LH400, UA8840, UA961, LH404, WX84, MX12, FRALH44912, 0220-774910-PRIO, Sheraton Frankfurt, FRA, JFK, EWR.
Preserve exact currency amounts (€245, €45, €600, $350 USD) and mileage numbers (25,000). Translate naturally at the speaker's pace without adding commentary, greetings, or explanations.`;

export const QUICK_PRESET_VOICES = [
  { id: 'Fola', display_name: 'Fola', gender: 'female', accent: 'Default (Gemini 4)', persona: 'Warm, Clear, Balanced', language_code: 'en-US' },
  { id: 'Aoede', display_name: 'Aoede', gender: 'female', accent: 'American', persona: 'Executive, Breezy', language_code: 'en-US' },
  { id: 'Kore', display_name: 'Kore', gender: 'female', accent: 'American', persona: 'Firm, Confident', language_code: 'en-US' },
  { id: 'Leda', display_name: 'Leda', gender: 'female', accent: 'American', persona: 'Youthful, Crisp', language_code: 'en-US' },
  { id: 'Zephyr', display_name: 'Zephyr', gender: 'female', accent: 'American', persona: 'Bright, Energetic', language_code: 'en-US' },
  { id: 'Puck', display_name: 'Puck', gender: 'male', accent: 'American', persona: 'Upbeat, Friendly', language_code: 'en-US' },
  { id: 'Charon', display_name: 'Charon', gender: 'male', accent: 'American', persona: 'Informative, Calm', language_code: 'en-US' },
  { id: 'Fenrir', display_name: 'Fenrir', gender: 'male', accent: 'American', persona: 'Dynamic, Expressive', language_code: 'en-US' },
  { id: 'Orus', display_name: 'Orus', gender: 'male', accent: 'American', persona: 'Composed, Authoritative', language_code: 'en-US' }
];

export const REGIONAL_ACCENT_CODES = [
  { code: '', label: 'Auto-Detect (Default)' },
  { code: 'en-US', label: 'English — United States (en-US)' },
  { code: 'en-GB', label: 'English — United Kingdom (en-GB)' },
  { code: 'en-IN', label: 'English — India (en-IN)' },
  { code: 'en-AU', label: 'English — Australia (en-AU)' },
  { code: 'de-DE', label: 'German — Germany (de-DE)' },
  { code: 'es-ES', label: 'Spanish — Spain (es-ES)' },
  { code: 'es-MX', label: 'Spanish — Mexico (es-MX)' },
  { code: 'fr-FR', label: 'French — France (fr-FR)' },
  { code: 'hi-IN', label: 'Hindi — India (hi-IN)' },
  { code: 'id-ID', label: 'Indonesian — Indonesia (id-ID)' },
  { code: 'ja-JP', label: 'Japanese — Japan (ja-JP)' },
  { code: 'ko-KR', label: 'Korean — South Korea (ko-KR)' },
  { code: 'pt-BR', label: 'Portuguese — Brazil (pt-BR)' }
];

/**
 * 70+ BCP-47 languages supported by Gemini 4 Live Translate (`gemini-4-live-translate`).
 * Popular airport-hub pairs are surfaced first in the UI while the full list stays searchable.
 */
export const TRANSLATION_LANGUAGES = [
  { code: 'de', name: 'German', native: 'Deutsch', featured: true },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', featured: true },
  { code: 'es', name: 'Spanish', native: 'Español', featured: true },
  { code: 'en', name: 'English', native: 'English', featured: true },
  { code: 'ja', name: 'Japanese', native: '日本語', featured: true },
  { code: 'ko', name: 'Korean', native: '한국어', featured: true },
  { code: 'fr', name: 'French', native: 'Français', featured: true },
  { code: 'zh', name: 'Chinese (Simplified)', native: '简体中文', featured: true },
  { code: 'zh-Hant', name: 'Chinese (Traditional)', native: '繁體中文', featured: false },
  { code: 'ar', name: 'Arabic', native: 'العربية', featured: true },
  { code: 'pt', name: 'Portuguese', native: 'Português', featured: true },
  { code: 'it', name: 'Italian', native: 'Italiano', featured: true },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', featured: true },
  { code: 'af', name: 'Afrikaans', native: 'Afrikaans' },
  { code: 'sq', name: 'Albanian', native: 'Shqip' },
  { code: 'am', name: 'Amharic', native: 'አማርኛ' },
  { code: 'hy', name: 'Armenian', native: 'Հայերեն' },
  { code: 'as', name: 'Assamese', native: 'অসমীয়া' },
  { code: 'az', name: 'Azerbaijani', native: 'Azərbaycan' },
  { code: 'eu', name: 'Basque', native: 'Euskara' },
  { code: 'be', name: 'Belarusian', native: 'Беларуская' },
  { code: 'bn', name: 'Bengali', native: 'বাংলা' },
  { code: 'bs', name: 'Bosnian', native: 'Bosanski' },
  { code: 'bg', name: 'Bulgarian', native: 'Български' },
  { code: 'my', name: 'Burmese (Myanmar)', native: 'မြန်မာ' },
  { code: 'ca', name: 'Catalan', native: 'Català' },
  { code: 'hr', name: 'Croatian', native: 'Hrvatski' },
  { code: 'cs', name: 'Czech', native: 'Čeština' },
  { code: 'da', name: 'Danish', native: 'Dansk' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'et', name: 'Estonian', native: 'Eesti' },
  { code: 'fil', name: 'Filipino (Tagalog)', native: 'Filipino' },
  { code: 'fi', name: 'Finnish', native: 'Suomi' },
  { code: 'gl', name: 'Galician', native: 'Galego' },
  { code: 'ka', name: 'Georgian', native: 'ქართული' },
  { code: 'el', name: 'Greek', native: 'Ελληνικά' },
  { code: 'gu', name: 'Gujarati', native: 'ગુજરાતી' },
  { code: 'he', name: 'Hebrew', native: 'עברית' },
  { code: 'hu', name: 'Hungarian', native: 'Magyar' },
  { code: 'is', name: 'Icelandic', native: 'Íslenska' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'kn', name: 'Kannada', native: 'ಕನ್ನಡ' },
  { code: 'kk', name: 'Kazakh', native: 'Қазақша' },
  { code: 'km', name: 'Khmer', native: 'ខ្មែរ' },
  { code: 'lo', name: 'Lao', native: 'ລາວ' },
  { code: 'lv', name: 'Latvian', native: 'Latviešu' },
  { code: 'lt', name: 'Lithuanian', native: 'Lietuvių' },
  { code: 'mk', name: 'Macedonian', native: 'Македонски' },
  { code: 'ms', name: 'Malay', native: 'Bahasa Melayu' },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം' },
  { code: 'mr', name: 'Marathi', native: 'मराठी' },
  { code: 'mn', name: 'Mongolian', native: 'Монгол' },
  { code: 'ne', name: 'Nepali', native: 'नेपाली' },
  { code: 'no', name: 'Norwegian', native: 'Norsk' },
  { code: 'or', name: 'Odia', native: 'ଓଡ଼ିଆ' },
  { code: 'fa', name: 'Persian', native: 'فارسی' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'pa', name: 'Punjabi', native: 'ਪੰਜਾਬੀ' },
  { code: 'ro', name: 'Romanian', native: 'Română' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'sr', name: 'Serbian', native: 'Српски' },
  { code: 'si', name: 'Sinhala', native: 'සිංහල' },
  { code: 'sk', name: 'Slovak', native: 'Slovenčina' },
  { code: 'sl', name: 'Slovenian', native: 'Slovenščina' },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili' },
  { code: 'sv', name: 'Swedish', native: 'Svenska' },
  { code: 'te', name: 'Telugu', native: 'తెలుగు' },
  { code: 'th', name: 'Thai', native: 'ไทย' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
  { code: 'ur', name: 'Urdu', native: 'اردو' },
  { code: 'uz', name: 'Uzbek', native: 'Oʻzbek' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt' },
  { code: 'cy', name: 'Welsh', native: 'Cymraeg' }
];

export const VAD_PRESETS = {
  balanced: {
    id: 'balanced',
    label: 'Balanced Default',
    description: 'Recommended server defaults for clear voice calls (700ms silence window).',
    startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
    endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
    prefixPaddingMs: 250,
    silenceDurationMs: 700
  },
  noisy_terminal: {
    id: 'noisy_terminal',
    label: 'Noisy Airport / Telephony',
    description: 'Lower start sensitivity & 850ms silence guard against terminal PA announcements.',
    startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
    endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
    prefixPaddingMs: 320,
    silenceDurationMs: 850
  },
  fast_turn: {
    id: 'fast_turn',
    label: 'Fast Turn-Taking',
    description: 'Snappier 500ms end-of-speech cutoff for rapid back-and-forth exchanges.',
    startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
    endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
    prefixPaddingMs: 180,
    silenceDurationMs: 500
  }
};
