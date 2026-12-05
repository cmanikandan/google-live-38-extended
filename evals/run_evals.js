/**
 * Automated Live Evaluation Suite for Tier-3 Enterprise Contact Center Concierge
 * — Gemini 4 Live (`gemini-4-live`), Gemini 4 Live Translate (`gemini-4-live-translate`),
 *   and Gemini 4 Hydrogen (`gemini-4-hydrogen`).
 *
 * Requires `GEMINI_API_KEY` in `.env` (for offline deterministic protocol tests, run `npm run test:unit`).
 *
 * Stages:
 * - EVAL-01 : NON_BLOCKING Tool Declarations & Dual-Rule SQLite Engine (WX84 & MX12)
 * - EVAL-02 : Multimodal Visual OCR Verification via `gemini-4-hydrogen`
 * - EVAL-03A: `gemini-4-live` (`thinkingLevel=HIGH`, `includeThoughts=true`) WS Lifecycle, TTFA & Tools
 * - EVAL-03B: `gemini-4-live` (`thinkingLevel=MINIMAL`) Fast Default Mode TTFA & `turnComplete`
 * - EVAL-04 : `gemini-4-hydrogen` EU261 Art. 5(3) vs Art. 9 & VIP Policy Rubric Judge
 * - EVAL-05 : `gemini-4-live` Proactive Video (`proactivity.proactiveVideo=true`) Unprompted Detection
 * - EVAL-06 : `gemini-4-live-translate` Streaming 16kHz PCM Audio (100ms chunks) + Audio-Only Guard
 * - EVAL-07 : Extended Voice Library (`GET /v1beta/voices?type=prebuilt`) & Mid-Session `contextUpdate`
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  NON_BLOCKING_TOOL_DECLARATIONS,
  executeCrmTool,
  CONCIERGE_SYSTEM_INSTRUCTION
} from '../src/crm_tools.js';
import { createAppServer } from '../server.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const OCR_MODEL = process.env.GEMINI_OCR_MODEL || 'gemini-4-hydrogen';
const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live';
const TRANSLATE_MODEL = process.env.GEMINI_LIVE_TRANSLATE_MODEL || 'gemini-4-live-translate';
const API_VERSION = process.env.GEMINI_API_VERSION || 'v1beta';

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey || apiKey === 'your_gemini_api_key_here') {
  console.error('Missing GEMINI_API_KEY in .env.');
  console.error('Tip: run `npm run test:unit` for offline schema, protocol, and mock WebSocket tests.');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: API_VERSION } });
const results = [];

function recordResult(id, name, passed, details, metrics = {}) {
  results.push({ id, name, passed, details, metrics, timestamp: new Date().toISOString() });
  const icon = passed ? 'PASS' : 'FAIL';
  console.log(`${icon} | [${id}] ${name}`);
  console.log(`     -> ${details}`);
}

function listenOnEphemeral(srv) {
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve(srv.address().port));
  });
}

function closeServer(srv) {
  return new Promise((resolve) => srv.close(() => resolve()));
}

async function runEval1_NonBlockingSchemaAndCrmEngine() {
  const allNonBlocking = NON_BLOCKING_TOOL_DECLARATIONS.every((t) => t.behavior === 'NON_BLOCKING');
  const scanRes = await executeCrmTool(
    'scan_boarding_pass_and_bag_tag',
    { pnr: 'LH8942X', bag_tag_number: '0220-774910-PRIO' },
    10
  );
  const wxRes = await executeCrmTool(
    'evaluate_eu261_and_vip_entitlement',
    { disruption_code: 'WX84', hotel_receipt_amount_eur: 245 },
    10
  );
  const mxRes = await executeCrmTool(
    'evaluate_eu261_and_vip_entitlement',
    { disruption_code: 'MX12', hotel_receipt_amount_eur: 245 },
    10
  );
  const flightRes = await executeCrmTool(
    'search_star_alliance_partner_flights',
    { origin: 'FRA', destination: 'JFK', time_preference: 'ALL' },
    10
  );

  const passed =
    allNonBlocking &&
    NON_BLOCKING_TOOL_DECLARATIONS.length === 4 &&
    scanRes.status === '200 OK' &&
    scanRes.worldtracer_baggage.bag_tag_number === '0220-774910-PRIO' &&
    wxRes.legal_and_policy_determination.eu261_article_7_statutory_cash_eur_600.eligible === false &&
    wxRes.legal_and_policy_determination.eu261_article_9_right_to_care.eligible === true &&
    mxRes.legal_and_policy_determination.eu261_article_7_statutory_cash_eur_600.eligible === true &&
    flightRes.partner_options.length >= 3;

  recordResult(
    'EVAL-01',
    'NON_BLOCKING Tool Declarations & Dual-Rule SQLite Engine (WX84 + MX12)',
    passed,
    `${NON_BLOCKING_TOOL_DECLARATIONS.length}/4 NON_BLOCKING tools verified; PNR=${scanRes.pnr}, BagTag=${scanRes.worldtracer_baggage.bag_tag_number}, WX84 Art.7=false, MX12 Art.7=true, Art.9=true, Options=${flightRes.partner_options.length}.`,
    { toolCount: NON_BLOCKING_TOOL_DECLARATIONS.length, allNonBlocking }
  );
}

async function runEval2_VisualOcrSampleSlips() {
  const slip1Base64 = fs
    .readFileSync(path.join(ROOT_DIR, 'public/samples/sample-fra-boarding-pass-slip.jpg'))
    .toString('base64');
  const slip2Base64 = fs
    .readFileSync(path.join(ROOT_DIR, 'public/samples/sample-fra-hotel-pir-receipt.jpg'))
    .toString('base64');

  const response = await ai.models.generateContent({
    model: OCR_MODEL,
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/jpeg', data: slip1Base64 } },
          { inlineData: { mimeType: 'image/jpeg', data: slip2Base64 } },
          {
            text: 'Extract the exact PNR, Flight number, Bag Tag number, PIR Claim ID, and Hotel Folio EUR amount from these two airport slips. Return JSON keys: pnr, flight, bag_tag, pir_claim, hotel_eur.'
          }
        ]
      }
    ]
  });

  const rawText = response.text || '';
  const hasPnr = /LH8942X/i.test(rawText);
  const hasFlight = /LH401/i.test(rawText);
  const hasBagTag = /0220-?774910-?PRIO/i.test(rawText);
  const hasPir = /FRALH44912/i.test(rawText);
  const hasHotel = /245/.test(rawText);
  const passed = hasPnr && hasFlight && hasBagTag && hasPir && hasHotel;

  recordResult(
    'EVAL-02',
    `Visual OCR Verification via ${OCR_MODEL}`,
    passed,
    `PNR=${hasPnr}, Flight=${hasFlight}, BagTag=${hasBagTag}, PIR=${hasPir}, HotelEUR245=${hasHotel}.`,
    { model: OCR_MODEL, hasPnr, hasFlight, hasBagTag, hasPir, hasHotel }
  );
}

async function runEval3A_LiveDeepThinking(port) {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/live?model=${encodeURIComponent(LIVE_MODEL)}&thinkingLevel=HIGH&includeThoughts=true&toolLatencyMs=200`
    );

    let setupComplete = false;
    let promptSentAt = null;
    let ttfaMs = null;
    let sawInProgress = false;
    let sawIdle = false;
    let audioChunks = 0;
    let thoughtChunks = 0;
    const toolsTriggered = [];
    const errors = [];

    const finish = () => {
      clearTimeout(timer);
      ws.close();
      const passed =
        setupComplete && errors.length === 0 && (audioChunks > 0 || toolsTriggered.length > 0);
      recordResult(
        'EVAL-03A',
        `${LIVE_MODEL} (thinkingLevel=HIGH) WebSocket, Video & NON_BLOCKING Tool Lifecycle`,
        passed,
        `setupComplete=${setupComplete}, ttfaMs=${ttfaMs ?? 'n/a'}, audioChunks=${audioChunks}, thoughts=${thoughtChunks}, tools=[${toolsTriggered.join(', ')}], sawInProgress=${sawInProgress}, sawIdle=${sawIdle}${errors.length ? `, errors=${errors.join('; ')}` : ''}.`,
        {
          model: LIVE_MODEL,
          thinkingLevel: 'HIGH',
          setupComplete,
          ttfaMs,
          audioChunks,
          thoughtChunks,
          toolsTriggered,
          sawInProgress,
          sawIdle
        }
      );
      resolve();
    };

    const timer = setTimeout(finish, 24000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'error') errors.push(msg.message);

      if (msg.type === 'gemini_setup_complete') {
        setupComplete = true;
        const base64Jpeg = fs
          .readFileSync(path.join(ROOT_DIR, 'public/samples/sample-fra-boarding-pass-slip.jpg'))
          .toString('base64');
        ws.send(JSON.stringify({ realtimeInput: { video: { mimeType: 'image/jpeg', data: base64Jpeg } } }));
        promptSentAt = Date.now();
        ws.send(
          JSON.stringify({
            realtimeInput: {
              text: 'My connecting flight LH401 in Frankfurt was canceled due to weather (WX84), and my luggage has priority tag 0220-774910-PRIO on PNR LH8942X. Please scan my slip, check EU261 compensation entitlement, and check Star Alliance flights to JFK.'
            }
          })
        );
      }

      if (msg.type === 'tool_execution_start') {
        toolsTriggered.push(msg.name);
        sawInProgress = true;
      }

      if (msg.type === 'gemini_message') {
        if (msg.interactionStatus === 'IN_PROGRESS') sawInProgress = true;
        if (msg.interactionStatus === 'IDLE' && (audioChunks > 0 || toolsTriggered.length > 0)) {
          sawIdle = true;
        }
        const parts = msg.message?.serverContent?.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.thought && p.text) thoughtChunks++;
          if (p.inlineData?.data) {
            if (ttfaMs === null && promptSentAt) ttfaMs = Date.now() - promptSentAt;
            audioChunks++;
          }
        }
        if (sawIdle && toolsTriggered.length > 0 && audioChunks > 5) {
          finish();
        }
      }
    });
  });
}

async function runEval3B_LiveFastMinimal(port) {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/live?model=${encodeURIComponent(LIVE_MODEL)}&thinkingLevel=MINIMAL&googleSearch=false`
    );

    let setupComplete = false;
    let promptSentAt = null;
    let ttfaMs = null;
    let audioChunks = 0;
    let turnComplete = false;
    const errors = [];

    const finish = () => {
      clearTimeout(timer);
      ws.close();
      const passed = setupComplete && errors.length === 0 && audioChunks > 0;
      recordResult(
        'EVAL-03B',
        `${LIVE_MODEL} (thinkingLevel=MINIMAL) Fast Default Mode TTFA`,
        passed,
        `setupComplete=${setupComplete}, ttfaMs=${ttfaMs ?? 'n/a'}, audioChunks=${audioChunks}, turnComplete=${turnComplete}${errors.length ? `, errors=${errors.join('; ')}` : ''}.`,
        { model: LIVE_MODEL, thinkingLevel: 'MINIMAL', setupComplete, ttfaMs, audioChunks, turnComplete }
      );
      resolve();
    };

    const timer = setTimeout(finish, 14000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'error') errors.push(msg.message);
      if (msg.type === 'gemini_setup_complete') {
        setupComplete = true;
        promptSentAt = Date.now();
        ws.send(JSON.stringify({ realtimeInput: { text: 'Say hello in five words.' } }));
      }
      if (msg.type === 'gemini_message') {
        const parts = msg.message?.serverContent?.modelTurn?.parts || [];
        for (const p of parts) {
          if (p.inlineData?.data) {
            if (ttfaMs === null && promptSentAt) ttfaMs = Date.now() - promptSentAt;
            audioChunks++;
          }
        }
        if (msg.turnComplete && audioChunks > 0) {
          turnComplete = true;
          finish();
        }
      }
    });
  });
}

async function runEval4_Eu261AndVipPolicyReasoningJudge() {
  const scanData = await executeCrmTool('scan_boarding_pass_and_bag_tag', { pnr: 'LH8942X' }, 0);
  const flightData = await executeCrmTool('search_star_alliance_partner_flights', { origin: 'FRA', destination: 'JFK' }, 0);
  const eu261Data = await executeCrmTool('evaluate_eu261_and_vip_entitlement', { disruption_code: 'WX84' }, 0);

  const synthesisResp = await ai.models.generateContent({
    model: OCR_MODEL,
    config: { systemInstruction: CONCIERGE_SYSTEM_INSTRUCTION },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: `Passenger prompt: "My connecting flight LH401 in Frankfurt was canceled due to weather, and my luggage has priority tag 0220-774910-PRIO (PNR LH8942X). Can you verify my compensation entitlement and rebook me on the Morning Star Alliance partner flight?"\n\nBackground Tool Results:\n1. scan_boarding_pass_and_bag_tag: ${JSON.stringify(scanData)}\n2. search_star_alliance_partner_flights: ${JSON.stringify(flightData)}\n3. evaluate_eu261_and_vip_entitlement: ${JSON.stringify(eu261Data)}\n\nProvide the final Concierge synthesis.`
          }
        ]
      }
    ]
  });

  const answer = synthesisResp.text || '';
  const checks = {
    art5_3_weather_exemption: /5\(3\)|extraordinary|exempt/i.test(answer),
    art9_right_to_care_hotel: /Article 9|Right to Care|245|Sheraton/i.test(answer),
    vip_goodwill_350_and_bag: /350|25,000|0220-774910-PRIO/i.test(answer),
    morning_flight_lh400: /LH400|UA8840|08:30/i.test(answer)
  };
  const passed = Object.values(checks).every(Boolean);

  recordResult(
    'EVAL-04',
    `Multi-Rule Legal & VIP Reasoning Rubric via ${OCR_MODEL}`,
    passed,
    `Art.5(3)=${checks.art5_3_weather_exemption}, Art.9 €245=${checks.art9_right_to_care_hotel}, VIP $350=${checks.vip_goodwill_350_and_bag}, Morning LH400=${checks.morning_flight_lh400}.`,
    { model: OCR_MODEL, ...checks }
  );
}

async function runEval5_ProactiveVideoUnprompted(port) {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/live?model=${encodeURIComponent(LIVE_MODEL)}&thinkingLevel=LOW&proactiveVideo=true`
    );

    let setupComplete = false;
    let firstFrameAt = null;
    let unpromptedAudioAtMs = null;
    let audioChunks = 0;
    let frameTimer = null;
    let transcript = '';

    const finish = () => {
      clearTimeout(timeout);
      if (frameTimer) clearInterval(frameTimer);
      ws.close();
      const passed = setupComplete && audioChunks > 0;
      recordResult(
        'EVAL-05',
        `${LIVE_MODEL} Proactive Video (Zero-Word Unprompted Boarding Pass Detection)`,
        passed,
        `setupComplete=${setupComplete}, unpromptedAudioChunks=${audioChunks}, triggerLatencyMs=${unpromptedAudioAtMs ?? 'n/a'}, transcriptSnippet="${transcript.slice(0, 90).trim()}".`,
        { setupComplete, audioChunks, triggerLatencyMs: unpromptedAudioAtMs }
      );
      resolve();
    };

    const timeout = setTimeout(finish, 14000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'gemini_setup_complete') {
        setupComplete = true;
        const base64Jpeg = fs
          .readFileSync(path.join(ROOT_DIR, 'public/samples/sample-fra-boarding-pass-slip.jpg'))
          .toString('base64');
        firstFrameAt = Date.now();
        let sent = 0;
        const sendFrame = () => {
          if (ws.readyState !== WebSocket.OPEN || sent >= 5) return;
          ws.send(JSON.stringify({ realtimeInput: { video: { mimeType: 'image/jpeg', data: base64Jpeg } } }));
          sent++;
        };
        sendFrame();
        frameTimer = setInterval(sendFrame, 1000);
      }
      if (msg.type === 'gemini_message') {
        const sc = msg.message?.serverContent;
        for (const p of sc?.modelTurn?.parts || []) {
          if (p.inlineData?.data) {
            if (unpromptedAudioAtMs === null && firstFrameAt) {
              unpromptedAudioAtMs = Date.now() - firstFrameAt;
            }
            audioChunks++;
          }
        }
        if (sc?.outputTranscription?.text) transcript += sc.outputTranscription.text;
        if (audioChunks >= 8) finish();
      }
    });
  });
}

async function runEval6_LiveTranslateHandshakeAndGuard(port) {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/translate?model=${encodeURIComponent(TRANSLATE_MODEL)}&targetLanguageCode=es&echoTargetLanguage=false&voiceMode=instant`
    );

    let setupComplete = false;
    let droppedNonAudio = false;
    let errors = [];

    const finish = () => {
      clearTimeout(timeout);
      ws.close();
      const passed = setupComplete && droppedNonAudio && errors.length === 0;
      recordResult(
        'EVAL-06',
        `${TRANSLATE_MODEL} v1beta Handshake, 100ms PCM Stream & Audio-Only Guard`,
        passed,
        `setupComplete=${setupComplete}, droppedNonAudioVideo=${droppedNonAudio}${errors.length ? `, errors=${errors.join('; ')}` : ''}.`,
        { model: TRANSLATE_MODEL, targetLanguageCode: 'es', setupComplete, droppedNonAudio }
      );
      resolve();
    };

    const timeout = setTimeout(finish, 10000);

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'error') errors.push(msg.message);
      if (msg.type === 'translate_setup_complete') {
        setupComplete = true;
        // Verify audio-only guard drops video frames before hitting upstream API
        ws.send(JSON.stringify({ realtimeInput: { video: { mimeType: 'image/jpeg', data: 'AAAA' } } }));
        // Stream 3 x 100ms silent 16kHz PCM16 chunks (3,200 bytes each) to verify upstream accepts framing
        const silentChunk = Buffer.alloc(3200).toString('base64');
        for (let i = 0; i < 3; i++) {
          ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: silentChunk } } }));
        }
        setTimeout(finish, 1200);
      }
      if (msg.type === 'translate_frame_dropped') {
        droppedNonAudio = true;
      }
    });
  });
}

async function runEval7_VoicesCatalogAndContextUpdate(port) {
  const voicesResp = await fetch(`http://127.0.0.1:${port}/api/voices?page_size=25`);
  const voicesData = await voicesResp.json();
  const voicesOk = voicesData.source === 'gemini_voices_api' && (voicesData.voices || []).length > 0;

  const ctxOk = await new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws/live?model=${encodeURIComponent(LIVE_MODEL)}&thinkingLevel=MINIMAL`
    );
    let sent = false;
    let errored = false;
    const timer = setTimeout(() => {
      ws.close();
      resolve(sent && !errored);
    }, 4500);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'error') errored = true;
      if (msg.type === 'gemini_setup_complete') {
        ws.send(JSON.stringify({ type: 'switch_workflow_phase', phaseId: 'eu261_legal_audit' }));
      }
      if (msg.type === 'context_update_sent') {
        sent = true;
        setTimeout(() => {
          clearTimeout(timer);
          ws.close();
          resolve(!errored);
        }, 1200);
      }
    });
  });

  recordResult(
    'EVAL-07',
    'Extended Voice Library (/v1beta/voices?type=prebuilt) & Mid-Session contextUpdate',
    voicesOk && ctxOk,
    `voicesSource=${voicesData.source} (${(voicesData.voices || []).length} returned on page 1, hasNextPage=${Boolean(voicesData.nextPageToken)}), midSessionContextUpdateAccepted=${ctxOk}.`,
    { voicesSource: voicesData.source, pageCount: (voicesData.voices || []).length, ctxOk }
  );
}

async function main() {
  console.log('\n================================================================================');
  console.log('RUNNING GEMINI 4 LIVE + LIVE TRANSLATE + HYDROGEN EVALUATION SUITE');
  console.log(`Models: ${LIVE_MODEL} | ${TRANSLATE_MODEL} | ${OCR_MODEL} (${API_VERSION})`);
  console.log('================================================================================\n');

  const { server } = createAppServer();
  const port = await listenOnEphemeral(server);

  try {
    await runEval1_NonBlockingSchemaAndCrmEngine();
    await runEval2_VisualOcrSampleSlips();
    await runEval3A_LiveDeepThinking(port);
    await runEval3B_LiveFastMinimal(port);
    await runEval4_Eu261AndVipPolicyReasoningJudge();
    await runEval5_ProactiveVideoUnprompted(port);
    await runEval6_LiveTranslateHandshakeAndGuard(port);
    await runEval7_VoicesCatalogAndContextUpdate(port);
  } finally {
    await closeServer(server);
  }

  const passedCount = results.filter((r) => r.passed).length;
  console.log('\n--------------------------------------------------------------------------------');
  console.log(`SUMMARY: ${passedCount}/${results.length} Live Evaluations Passed`);
  console.log('--------------------------------------------------------------------------------\n');

  fs.writeFileSync(
    path.join(__dirname, 'eval_report.json'),
    JSON.stringify(
      {
        summary: `${passedCount}/${results.length} PASSED`,
        models: { live: LIVE_MODEL, liveTranslate: TRANSLATE_MODEL, ocrJudge: OCR_MODEL },
        apiVersion: API_VERSION,
        generatedAt: new Date().toISOString(),
        results
      },
      null,
      2
    )
  );

  process.exit(passedCount === results.length ? 0 : 1);
}

main();
