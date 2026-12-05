/**
 * Deterministic Offline Unit & Protocol Integration Test Suite
 * for Gemini 4 Live (`gemini-4-live`) & Gemini 4 Live Translate (`gemini-4-live-translate`).
 *
 * Runs with ZERO external network calls or API keys by spinning up local mock upstream
 * WebSocket and REST endpoints wired into `createAppServer()`.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  NON_BLOCKING_TOOL_DECLARATIONS,
  WORKFLOW_PHASES,
  TRANSLATION_LANGUAGES,
  executeCrmTool,
  getToolsForPhase
} from '../src/crm_tools.js';
import {
  buildGemini4LiveSetup,
  buildLiveTranslateSetup,
  buildContextUpdateFrame,
  validateTranslateClientFrame,
  validateThinkingLevel
} from '../src/live_protocol.js';
import { resetDemoPassengerRecord } from '../src/database_backend.js';
import { createAppServer } from '../server.js';

const results = [];

async function runTest(id, name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    results.push({ id, name, passed: true, durationMs: Date.now() - start, detail });
    console.log(`PASS | [${id}] ${name} (${Date.now() - start}ms)`);
    if (detail) console.log(`     -> ${detail}`);
  } catch (err) {
    results.push({ id, name, passed: false, durationMs: Date.now() - start, error: err.message });
    console.error(`FAIL | [${id}] ${name}`);
    console.error(`     -> ${err.stack || err.message}`);
  }
}

function listenAsync(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeAsync(server) {
  return new Promise((resolve) => {
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close(() => resolve());
  });
}

function createMessageWaiter(ws) {
  const buffer = [];
  const listeners = [];
  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString('utf8'));
    buffer.push(parsed);
    for (let i = listeners.length - 1; i >= 0; i--) {
      if (listeners[i].predicate(parsed)) {
        const l = listeners.splice(i, 1)[0];
        clearTimeout(l.timer);
        l.resolve(parsed);
      }
    }
  });
  return (predicate, label = 'expected WS message', timeoutMs = 4000) => {
    const existing = buffer.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const entry = { predicate, resolve, timer: null };
      entry.timer = setTimeout(() => {
        const idx = listeners.indexOf(entry);
        if (idx !== -1) listeners.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}; seen=[${buffer.map((b) => b.type).join(', ')}]`));
      }, timeoutMs);
      listeners.push(entry);
    });
  };
}

async function main() {
  console.log('\n============================================================================');
  console.log('GEMINI 4 LIVE & LIVE TRANSLATE — OFFLINE UNIT & PROTOCOL INTEGRATION SUITE');
  console.log('============================================================================\n');

  await runTest('UNIT-01', 'NON_BLOCKING Tool Schemas & Dual-Rule SQLite Engine (WX84 + MX12)', async () => {
    assert.equal(NON_BLOCKING_TOOL_DECLARATIONS.length, 4);
    assert.ok(NON_BLOCKING_TOOL_DECLARATIONS.every((t) => t.behavior === 'NON_BLOCKING'));
    assert.ok(TRANSLATION_LANGUAGES.length >= 70, `Expected >=70 languages, got ${TRANSLATION_LANGUAGES.length}`);
    assert.equal(WORKFLOW_PHASES.length, 4);

    const scan = await executeCrmTool('scan_boarding_pass_and_bag_tag', { pnr: 'LH8942X' }, 0);
    assert.equal(scan.status, '200 OK');
    assert.equal(scan.worldtracer_baggage.bag_tag_number, '0220-774910-PRIO');

    const wx = await executeCrmTool('evaluate_eu261_and_vip_entitlement', { disruption_code: 'WX84', hotel_receipt_amount_eur: 245 }, 0);
    assert.equal(wx.legal_and_policy_determination.eu261_article_7_statutory_cash_eur_600.eligible, false);
    assert.equal(wx.legal_and_policy_determination.eu261_article_9_right_to_care.eligible, true);

    const mx = await executeCrmTool('evaluate_eu261_and_vip_entitlement', { disruption_code: 'MX12', hotel_receipt_amount_eur: 245 }, 0);
    assert.equal(mx.legal_and_policy_determination.eu261_article_7_statutory_cash_eur_600.eligible, true);

    const flights = await executeCrmTool('search_star_alliance_partner_flights', { origin: 'FRA', destination: 'JFK' }, 0);
    assert.ok(flights.partner_options.length >= 3);

    const reset = resetDemoPassengerRecord();
    assert.equal(reset.flight_status, 'CANCELLED');
    return `4 NON_BLOCKING tools, ${TRANSLATION_LANGUAGES.length} languages, WX84=exempt, MX12=eligible, ${flights.partner_options.length} flights`;
  });

  await runTest('UNIT-02', 'buildGemini4LiveSetup (Unified Thinking, Proactive Video, Voice Routing, Constraints)', async () => {
    assert.throws(() => validateThinkingLevel('XHIGH'), /not supported/i);
    assert.throws(() => validateThinkingLevel('TURBO'), /Invalid thinkingLevel/i);

    const deep = buildGemini4LiveSetup({
      model: 'gemini-4-live',
      thinkingLevel: 'HIGH',
      includeThoughts: true,
      voiceName: 'Fola',
      languageCode: 'en-GB',
      proactiveVideo: true,
      systemInstruction: 'Test system prompt',
      tools: getToolsForPhase(null, true),
      vad: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 300,
        silenceDurationMs: 800
      },
      enableContextCompression: true,
      enableSessionResumption: true,
      resumptionHandle: 'handle_abc'
    });

    const s = deep.setupFrame.setup;
    assert.equal(s.model, 'models/gemini-4-live');
    assert.deepEqual(s.generationConfig.thinkingConfig, { thinkingLevel: 'HIGH', includeThoughts: true });
    assert.equal(s.generationConfig.thinkingConfig.thinkingBudget, undefined);
    assert.equal(s.generationConfig.enableAffectiveDialog, undefined);
    assert.deepEqual(s.proactivity, { proactiveVideo: true });
    assert.equal(s.proactivity.proactiveAudio, undefined); // Must never send proactiveAudio: false
    assert.equal(s.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Fola');
    assert.equal(s.generationConfig.speechConfig.languageCode, 'en-GB');
    assert.equal(s.contextWindowCompression.triggerTokens, '25000');
    assert.equal(s.contextWindowCompression.slidingWindow.targetTokens, '8000');
    assert.deepEqual(s.sessionResumption, { handle: 'handle_abc' });

    const fast = buildGemini4LiveSetup({
      thinkingLevel: 'MINIMAL',
      includeThoughts: true,
      customVoiceId: 'voicekey_stateless_123',
      proactiveVideo: false,
      systemInstruction: 'Fast prompt'
    });
    assert.deepEqual(fast.setupFrame.setup.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal(fast.setupFrame.setup.proactivity, undefined);
    assert.deepEqual(fast.setupFrame.setup.generationConfig.voiceConfig, undefined);
    assert.deepEqual(fast.setupFrame.setup.generationConfig.speechConfig.voiceConfig, {
      voice: 'voicekey_stateless_123'
    });
    assert.equal(fast.meta.voiceKind, 'replicated_stateless');

    return 'Verified HIGH/MINIMAL thinkingConfig, no XHIGH/proactiveAudio:false/enableAffectiveDialog, voicekey_ routing';
  });

  await runTest('UNIT-03', 'buildLiveTranslateSetup (Instant Replication, Prebuilt Filter, Forbidden Fields)', async () => {
    const instant = buildLiveTranslateSetup({
      targetLanguageCode: 'hi',
      echoTargetLanguage: false,
      voiceMode: 'instant',
      systemInstruction: 'Keep LH401 untranslated.'
    });
    const si = instant.setupFrame.setup;
    assert.equal(si.model, 'models/gemini-4-live-translate');
    assert.deepEqual(si.generationConfig.translationConfig, {
      targetLanguageCode: 'hi',
      echoTargetLanguage: false
    });
    assert.equal(si.generationConfig.speechConfig, undefined); // Instant voice replication
    assert.equal(si.tools, undefined);
    assert.equal(si.proactivity, undefined);
    assert.equal(si.generationConfig.thinkingConfig, undefined);

    const preset = buildLiveTranslateSetup({
      targetLanguageCode: 'de',
      echoTargetLanguage: true,
      voiceMode: 'preset',
      presetVoiceName: 'Kore'
    });
    assert.equal(preset.setupFrame.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');

    assert.throws(
      () =>
        buildLiveTranslateSetup({
          targetLanguageCode: 'es',
          voiceMode: 'preset',
          presetVoiceName: 'voice_custom_123'
        }),
      /not supported on gemini-4-live-translate/i
    );
    assert.throws(
      () =>
        buildLiveTranslateSetup({
          targetLanguageCode: 'es',
          voiceMode: 'preset',
          presetVoiceName: 'voicekey_abc'
        }),
      /not supported on gemini-4-live-translate/i
    );
    assert.throws(() => buildLiveTranslateSetup({ targetLanguageCode: 'not a code!' }), /Invalid BCP-47/);

    assert.equal(validateTranslateClientFrame({ realtimeInput: { video: { data: 'x' } } }).allowed, false);
    assert.equal(validateTranslateClientFrame({ realtimeInput: { text: 'hello' } }).allowed, false);
    assert.equal(validateTranslateClientFrame({ contextUpdate: { systemInstruction: 'x' } }).allowed, false);
    assert.equal(validateTranslateClientFrame({ realtimeInput: { audio: { data: 'AA==' } } }).allowed, true);
    assert.equal(validateTranslateClientFrame({ realtimeInput: { audioStreamEnd: true } }).allowed, true);

    return 'Verified instant replication, prebuilt voice, voice_/voicekey_ rejection, audio-only frame guard';
  });

  await runTest('UNIT-04', 'buildContextUpdateFrame (Protobuf Tools Wrapper Compliance)', async () => {
    const f1 = buildContextUpdateFrame({
      systemInstruction: 'Audit mode',
      tools: getToolsForPhase(['evaluate_eu261_and_vip_entitlement'], false)
    });
    assert.deepEqual(f1.contextUpdate.systemInstruction, { parts: [{ text: 'Audit mode' }] });
    assert.ok(Array.isArray(f1.contextUpdate.tools.tools));
    assert.equal(f1.contextUpdate.tools.tools[0].functionDeclarations[0].name, 'evaluate_eu261_and_vip_entitlement');

    const cleared = buildContextUpdateFrame({ tools: [] });
    assert.deepEqual(cleared.contextUpdate.tools, { tools: [] });

    assert.throws(() => buildContextUpdateFrame({}), /must specify/);
    return 'Verified wrapped contextUpdate.tools = { tools: [...] } including explicit empty list clear';
  });

  // Spin up local mock upstream WS & Voices HTTP servers for end-to-end proxy tests
  const upstreamReceivedLive = [];
  const upstreamReceivedTranslate = [];
  const mockUpstreamServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/v1beta/voices') {
      assert.equal(u.searchParams.get('type'), 'prebuilt');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          voices: [
            { id: 'Fola', display_name: 'Fola', gender: 'female', language_code: 'en-US', accent: 'American', persona: 'Warm' },
            { id: 'Aarav', display_name: 'Aarav', gender: 'male', language_code: 'en-IN', accent: 'Indian', persona: 'Clear' }
          ],
          next_page_token: 'page_2_tok'
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const mockWss = new WebSocketServer({ server: mockUpstreamServer });
  mockWss.on('connection', (sock) => {
    let isTranslate = false;
    sock.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.setup) {
        isTranslate = msg.setup.model.includes('translate');
        (isTranslate ? upstreamReceivedTranslate : upstreamReceivedLive).push(msg);
        sock.send(JSON.stringify({ setupComplete: {} }));
        if (!isTranslate) {
          sock.send(
            JSON.stringify({
              sessionResumptionUpdate: { newHandle: 'resume_tok_999', resumable: true }
            })
          );
        }
        return;
      }

      if (isTranslate) {
        upstreamReceivedTranslate.push(msg);
        if (msg.realtimeInput?.audio) {
          sock.send(
            JSON.stringify({
              serverContent: {
                inputTranscription: { text: 'My flight was canceled.' },
                outputTranscription: { text: 'Mein Flug wurde gestrichen.' },
                modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] }
              }
            })
          );
        }
      } else {
        upstreamReceivedLive.push(msg);
        if (msg.realtimeInput?.text === 'TRIGGER_TOOLS') {
          // Issue 2 tools: 1 read-only + 1 canceled mid-flight
          sock.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  { id: 'call_read', name: 'scan_boarding_pass_and_bag_tag', args: { pnr: 'LH8942X' } },
                  { id: 'call_cancel', name: 'search_star_alliance_partner_flights', args: { origin: 'FRA', destination: 'JFK' } }
                ]
              }
            })
          );
          setTimeout(() => {
            sock.send(JSON.stringify({ toolCallCancellation: { ids: ['call_cancel'] } }));
          }, 25);
        }
        if (msg.realtimeInput?.text === 'TRIGGER_MUTATION') {
          sock.send(
            JSON.stringify({
              toolCall: {
                functionCalls: [
                  {
                    id: 'call_rebook',
                    name: 'issue_rebooking_and_compensation_package',
                    args: { pnr: 'LH8942X', selected_flight_number: 'LH400', assigned_seat: '04A' }
                  }
                ]
              }
            })
          );
        }
      }
    });
  });

  const mockPort = await listenAsync(mockUpstreamServer);
  const { server: appServer } = createAppServer({
    upstreamWsBaseUrl: `ws://127.0.0.1:${mockPort}`,
    voicesApiBaseUrl: `http://127.0.0.1:${mockPort}/v1beta/voices`
  });
  const appPort = await listenAsync(appServer);

  try {
    await runTest('UNIT-05', 'End-to-End /ws/live Proxy (Setup, contextUpdate, Cancellation, Approval Gate)', async () => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${appPort}/ws/live?apiKey=mock_test_key&thinkingLevel=HIGH&proactiveVideo=true&requireApproval=true&toolLatencyMs=80`
      );
      const waitFor = createMessageWaiter(ws);

      await waitFor((m) => m.type === 'gemini_setup_complete', 'gemini_setup_complete');
      await waitFor((m) => m.type === 'session_resumption_update' && m.handle === 'resume_tok_999', 'session_resumption_update');

      // 1. Mid-session contextUpdate hot-swap
      ws.send(JSON.stringify({ type: 'switch_workflow_phase', phaseId: 'eu261_legal_audit' }));
      const ctxEvt = await waitFor((m) => m.type === 'context_update_sent', 'context_update_sent');
      assert.equal(ctxEvt.prefixCacheInvalidated, true);
      assert.ok(Array.isArray(ctxEvt.wireFrame.contextUpdate.tools.tools));

      // 2. Tool call + barge-in cancellation
      ws.send(JSON.stringify({ realtimeInput: { text: 'TRIGGER_TOOLS' } }));
      await waitFor((m) => m.type === 'tool_execution_complete' && m.id === 'call_read', 'tool_execution_complete');
      await waitFor((m) => m.type === 'tool_execution_suppressed' && m.id === 'call_cancel', 'tool_execution_suppressed');

      // 3. Approval gate blocks mutating rebooking until operator approves
      ws.send(JSON.stringify({ realtimeInput: { text: 'TRIGGER_MUTATION' } }));
      const approvalReq = await waitFor((m) => m.type === 'tool_approval_required' && m.id === 'call_rebook', 'tool_approval_required');
      assert.equal(approvalReq.args.selected_flight_number, 'LH400');

      ws.send(JSON.stringify({ type: 'tool_approval_decision', id: 'call_rebook', approved: false, reason: 'Hold for VIP' }));
      const rejected = await waitFor((m) => m.type === 'tool_execution_rejected' && m.id === 'call_rebook', 'tool_execution_rejected');
      assert.equal(rejected.result.status, 'DECLINED_BY_OPERATOR');

      await new Promise((r) => setTimeout(r, 30));
      ws.close();

      // Verify upstream never received a toolResponse for canceled `call_cancel`
      const upstreamToolResponses = upstreamReceivedLive
        .filter((m) => m.toolResponse)
        .flatMap((m) => m.toolResponse.functionResponses);
      assert.ok(upstreamToolResponses.some((r) => r.id === 'call_read'));
      assert.ok(!upstreamToolResponses.some((r) => r.id === 'call_cancel'));
      assert.ok(upstreamToolResponses.some((r) => r.id === 'call_rebook' && r.response.output.status === 'DECLINED_BY_OPERATOR'));

      return 'Verified setupComplete, resumption handle, wrapped contextUpdate, cancellation suppression, & approval gate';
    });

    await runTest('UNIT-06', 'End-to-End /ws/translate Proxy (Audio-Only Guard + Start Offset Telemetry)', async () => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${appPort}/ws/translate?apiKey=mock_test_key&targetLanguageCode=de&echoTargetLanguage=false&voiceMode=instant`
      );
      const waitFor = createMessageWaiter(ws);
      await waitFor((m) => m.type === 'translate_setup_complete', 'translate_setup_complete');

      // Non-audio frames must be dropped cleanly before reaching upstream
      ws.send(JSON.stringify({ realtimeInput: { video: { mimeType: 'image/jpeg', data: 'AAAA' } } }));
      const drop1 = await waitFor((m) => m.type === 'translate_frame_dropped', 'translate_frame_dropped #1');
      assert.equal(drop1.droppedFrameCount, 1);

      ws.send(JSON.stringify({ realtimeInput: { text: 'should be blocked' } }));
      const drop2 = await waitFor((m) => m.type === 'translate_frame_dropped' && m.droppedFrameCount === 2, 'translate_frame_dropped #2');
      assert.equal(drop2.droppedFrameCount, 2);

      // Valid 16kHz PCM audio chunk forwards & measures startOffsetMs
      ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: 'AAAAAA==' } } }));
      const trMsg = await waitFor((m) => m.type === 'translate_message' && m.startOffsetMs !== null, 'translate_message');
      assert.ok(typeof trMsg.startOffsetMs === 'number' && trMsg.startOffsetMs >= 0);

      ws.close();

      assert.equal(upstreamReceivedTranslate[0].setup.model, 'models/gemini-4-live-translate');
      assert.equal(upstreamReceivedTranslate.some((m) => m.realtimeInput?.video || m.realtimeInput?.text), false);
      assert.equal(upstreamReceivedTranslate.some((m) => m.realtimeInput?.audio), true);

      return `Dropped 2 non-audio frames; forwarded PCM16 audio; startOffsetMs=${trMsg.startOffsetMs}ms`;
    });

    await runTest('UNIT-07', 'REST Endpoints (/api/health, /api/config, /api/voices, /api/db-state, /api/reset-demo)', async () => {
      const health = await (await fetch(`http://127.0.0.1:${appPort}/api/health`)).json();
      assert.equal(health.apiVersion, 'v1beta');
      assert.equal(health.models.live, 'gemini-4-live');
      assert.equal(health.models.liveTranslate, 'gemini-4-live-translate');
      assert.equal(health.models.ocrJudge, 'gemini-4-hydrogen');

      const cfg = await (await fetch(`http://127.0.0.1:${appPort}/api/config`)).json();
      assert.equal(cfg.workflowPhases.length, 4);
      assert.ok(cfg.translationLanguages.length >= 70);

      // Fallback voice list when server key absent
      const voicesFallback = await (await fetch(`http://127.0.0.1:${appPort}/api/voices?search=Fola`)).json();
      assert.equal(voicesFallback.source, 'builtin_fallback');
      assert.equal(voicesFallback.voices[0].id, 'Fola');

      // Live proxy voice list with temporary dummy server key hitting mock Voices API
      const prevKey = process.env.GEMINI_API_KEY;
      process.env.GEMINI_API_KEY = 'mock_voices_key';
      try {
        const voicesLive = await (await fetch(`http://127.0.0.1:${appPort}/api/voices?page_size=2`)).json();
        assert.equal(voicesLive.source, 'gemini_voices_api');
        assert.equal(voicesLive.voices.length, 2);
        assert.equal(voicesLive.nextPageToken, 'page_2_tok');
      } finally {
        if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
        else process.env.GEMINI_API_KEY = prevKey;
      }

      const dbState = await (await fetch(`http://127.0.0.1:${appPort}/api/db-state`)).json();
      assert.ok(dbState.eu261Rules.some((r) => r.disruption_code === 'WX84'));
      assert.ok(dbState.eu261Rules.some((r) => r.disruption_code === 'MX12'));

      const resetResp = await (await fetch(`http://127.0.0.1:${appPort}/api/reset-demo`, { method: 'POST' })).json();
      assert.equal(resetResp.ok, true);

      return 'All 5 REST endpoints verified (including /api/voices type=prebuilt upstream proxy + fallback)';
    });
  } finally {
    await closeAsync(appServer);
    await closeAsync(mockUpstreamServer);
  }

  const passed = results.filter((r) => r.passed).length;
  console.log('\n----------------------------------------------------------------------------');
  console.log(`UNIT SUMMARY: ${passed}/${results.length} Passed`);
  console.log('----------------------------------------------------------------------------\n');
  process.exit(passed === results.length ? 0 : 1);
}

main();
