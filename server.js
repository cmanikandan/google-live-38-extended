import express from 'express';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import {
  NON_BLOCKING_TOOL_DECLARATIONS,
  MUTATING_TOOLS,
  WORKFLOW_PHASES,
  DEFAULT_TRANSLATION_GLOSSARY,
  QUICK_PRESET_VOICES,
  REGIONAL_ACCENT_CODES,
  TRANSLATION_LANGUAGES,
  VAD_PRESETS,
  getToolsForPhase,
  executeCrmTool,
  buildConciergeSystemInstruction
} from './src/crm_tools.js';
import {
  buildGemini4LiveSetup,
  buildLiveTranslateSetup,
  buildContextUpdateFrame,
  validateTranslateClientFrame
} from './src/live_protocol.js';
import { getDatabaseSnapshot, resetDemoPassengerRecord } from './src/database_backend.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3080;
const API_VERSION = process.env.GEMINI_API_VERSION || 'v1beta';
const DEFAULT_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live';
const DEFAULT_TRANSLATE_MODEL =
  process.env.GEMINI_LIVE_TRANSLATE_MODEL || 'gemini-4-live-translate';
const DEFAULT_OCR_MODEL = process.env.GEMINI_OCR_MODEL || 'gemini-4-hydrogen';

const VOICE_CACHE_TTL_MS = 5 * 60 * 1000;

function renderLoginHtml(errorMessage = '') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sign In — Gemini 4 Live Concierge</title>
  <style>
    :root {
      --bg-main: #080c12;
      --bg-surface: #0e141d;
      --bg-elevated: #141c28;
      --border: rgba(148, 163, 184, 0.16);
      --accent: #3b82f6;
      --gold: #e5a93c;
      --text-primary: #f1f5f9;
      --text-secondary: #94a3b8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: radial-gradient(ellipse 80% 55% at 50% 0%, #132033 0%, var(--bg-main) 70%);
      color: var(--text-primary);
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .login-card {
      width: 100%;
      max-width: 420px;
      background: linear-gradient(180deg, #111926 0%, var(--bg-surface) 100%);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 36px 32px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.05);
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--gold);
      margin-bottom: 10px;
    }
    h1 {
      margin: 0 0 8px 0;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    p.sub {
      margin: 0 0 24px 0;
      font-size: 13.5px;
      color: var(--text-secondary);
      line-height: 1.55;
    }
    .error-box {
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.45);
      color: #fca5a5;
      padding: 10px 14px;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 18px;
    }
    label {
      display: block;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--text-secondary);
      margin-bottom: 6px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    input {
      width: 100%;
      background: var(--bg-elevated);
      border: 1px solid rgba(148, 163, 184, 0.22);
      color: var(--text-primary);
      padding: 11px 14px;
      border-radius: 8px;
      font-size: 14px;
      margin-bottom: 18px;
      outline: none;
      transition: border-color 0.15s ease;
    }
    input:focus {
      border-color: var(--accent);
    }
    button {
      width: 100%;
      background: var(--accent);
      color: #fff;
      border: none;
      padding: 12px 16px;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover {
      background: #2563eb;
    }
  </style>
</head>
<body>
  <div class="login-card">
    <div class="eyebrow">Protected Access · Gemini 4</div>
    <h1>Executive IRROPS Concierge</h1>
    <p class="sub">Sign in with authorized credentials to launch the Gemini 4 Live &amp; Live Translate workspace.</p>
    ${errorMessage ? `<div class="error-box">${errorMessage}</div>` : ''}
    <form method="POST" action="/auth/login">
      <label for="username">Username</label>
      <input id="username" name="username" type="text" autocomplete="username" required autofocus />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign In</button>
    </form>
  </div>
</body>
</html>`;
}

function parseCookies(cookieHeader = '') {
  const out = {};
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx > -1) {
      const k = pair.slice(0, idx).trim();
      const v = decodeURIComponent(pair.slice(idx + 1).trim());
      out[k] = v;
    }
  });
  return out;
}

function resolveVadFromParams(urlParams) {
  const presetId = (urlParams.get('vadPreset') || 'balanced').toLowerCase();
  const base = VAD_PRESETS[presetId] || VAD_PRESETS.balanced;
  return {
    startOfSpeechSensitivity:
      urlParams.get('vadStartSensitivity') || base.startOfSpeechSensitivity,
    endOfSpeechSensitivity: urlParams.get('vadEndSensitivity') || base.endOfSpeechSensitivity,
    prefixPaddingMs: urlParams.has('vadPrefixMs')
      ? Number(urlParams.get('vadPrefixMs'))
      : base.prefixPaddingMs,
    silenceDurationMs: urlParams.has('vadSilenceMs')
      ? Number(urlParams.get('vadSilenceMs'))
      : base.silenceDurationMs
  };
}

/**
 * Factory creating the Express app, HTTP server, and multiplexed `/ws/live` +
 * `/ws/translate` WebSocket proxies (using `noServer: true` so both paths share
 * one HTTP server cleanly without upgrade corruption).
 *
 * Optional `upstreamWsBaseUrl` and `voicesApiBaseUrl` are intended for automated
 * offline testing against local mock servers.
 */
export function createAppServer({
  upstreamWsBaseUrl = null,
  voicesApiBaseUrl = null,
  apiVersion = API_VERSION
} = {}) {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: false }));

  const authUser = process.env.APP_AUTH_USER || '';
  const authPass = process.env.APP_AUTH_PASS || '';
  const authSecret = process.env.APP_AUTH_SECRET || crypto.randomBytes(32).toString('hex');
  const isAuthProtected = Boolean(authUser && authPass);

  const voiceCache = new Map();

  function computeAuthToken(username, password) {
    return crypto.createHmac('sha256', authSecret).update(`${username}:${password}`).digest('hex');
  }

  function isRequestAuthenticated(req) {
    if (!isAuthProtected) return true;

    const expectedToken = computeAuthToken(authUser, authPass);
    const cookies = parseCookies(req.headers.cookie || '');
    if (cookies.concierge_session === expectedToken) {
      return true;
    }

    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const sepIndex = decoded.indexOf(':');
      if (sepIndex > -1) {
        const user = decoded.slice(0, sepIndex);
        const pass = decoded.slice(sepIndex + 1);
        if (user === authUser && pass === authPass) {
          return true;
        }
      }
    }
    return false;
  }

  function getServerApiKey() {
    const k = process.env.GEMINI_API_KEY || '';
    return k && k !== 'your_gemini_api_key_here' ? k : '';
  }

  function buildUpstreamWsUrl(apiKey) {
    if (upstreamWsBaseUrl) {
      const sep = upstreamWsBaseUrl.includes('?') ? '&' : '?';
      return `${upstreamWsBaseUrl}${sep}key=${encodeURIComponent(apiKey)}`;
    }
    return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
      apiKey
    )}`;
  }

  // ---- Authentication routes ----
  app.post('/auth/login', (req, res) => {
    const { username = '', password = '' } = req.body || {};
    if (!isAuthProtected || (username === authUser && password === authPass)) {
      const token = computeAuthToken(authUser, authPass);
      res.setHeader(
        'Set-Cookie',
        `concierge_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      );
      return res.redirect('/');
    }
    return res
      .status(401)
      .send(renderLoginHtml('Invalid username or password. Please try again.'));
  });

  app.get('/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'concierge_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.redirect('/');
  });

  app.use((req, res, next) => {
    if (!isAuthProtected) return next();
    if (req.path === '/auth/login' || req.path === '/auth/logout') return next();
    if (isRequestAuthenticated(req)) return next();

    if (req.path.startsWith('/api/')) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Gemini 4 Live Concierge"');
      return res.status(401).json({ error: 'Unauthorized. Valid credentials required.' });
    }
    return res.status(401).send(renderLoginHtml());
  });

  app.use(express.static(path.join(__dirname, 'public')));

  // ---- REST API endpoints ----
  app.get('/api/health', (req, res) => {
    const dbSnapshot = getDatabaseSnapshot();
    res.json({
      status: 'ok',
      apiVersion,
      models: {
        live: DEFAULT_LIVE_MODEL,
        liveTranslate: DEFAULT_TRANSLATE_MODEL,
        ocrJudge: DEFAULT_OCR_MODEL
      },
      model: DEFAULT_LIVE_MODEL,
      endpoints: {
        liveWs: '/ws/live',
        translateWs: '/ws/translate',
        voices: '/api/voices?type=prebuilt',
        config: '/api/config',
        dbState: '/api/db-state',
        resetDemo: '/api/reset-demo'
      },
      capabilities: {
        unifiedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
        proactiveVideo: true,
        proactiveAudioAlwaysOn: true,
        midSessionContextUpdate: true,
        toolCallCancellation: true,
        approvalGateForMutations: true,
        contextWindowCompression: true,
        sessionResumption: true,
        extendedVoiceLibrary: '2,000+ prebuilt voices',
        customVoiceReplicationTier3: true,
        liveTranslateLanguages: TRANSLATION_LANGUAGES.length,
        liveTranslateAutoEchoReduction: true,
        synthIdWatermarkedAudio: true
      },
      authProtected: isAuthProtected,
      hasServerApiKey: Boolean(getServerApiKey()),
      databaseBackend: {
        gcpProjectId: dbSnapshot.gcpProjectId,
        bigQueryDataset: dbSnapshot.bigQueryDataset,
        cloudAdcConnected: dbSnapshot.cloudAdcConnected,
        sqliteFile: dbSnapshot.sqliteFile
      },
      toolsRegistered: NON_BLOCKING_TOOL_DECLARATIONS.map((t) => ({
        name: t.name,
        behavior: t.behavior,
        mutating: MUTATING_TOOLS.has(t.name)
      }))
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      apiVersion,
      authProtected: isAuthProtected,
      hasServerApiKey: Boolean(getServerApiKey()),
      models: {
        live: DEFAULT_LIVE_MODEL,
        liveTranslate: DEFAULT_TRANSLATE_MODEL,
        ocrJudge: DEFAULT_OCR_MODEL
      },
      quickVoices: QUICK_PRESET_VOICES,
      regionalAccents: REGIONAL_ACCENT_CODES,
      translationLanguages: TRANSLATION_LANGUAGES,
      defaultTranslationGlossary: DEFAULT_TRANSLATION_GLOSSARY,
      vadPresets: Object.values(VAD_PRESETS),
      workflowPhases: WORKFLOW_PHASES.map((p) => ({
        id: p.id,
        step: p.step,
        label: p.label,
        shortLabel: p.shortLabel,
        badge: p.badge,
        description: p.description,
        toolNames: p.toolNames,
        enableGoogleSearch: p.enableGoogleSearch
      }))
    });
  });

  /**
   * Proxies `GET /v1beta/voices?type=prebuilt` server-side so `GEMINI_API_KEY` stays protected.
   * Always filters `type=prebuilt` so unsupported custom voices cannot break Live Translate.
   */
  app.get('/api/voices', async (req, res) => {
    const apiKey = getServerApiKey();
    const search = String(req.query.search || '').trim();
    const gender = String(req.query.gender || '').trim().toLowerCase();
    const languageCode = String(req.query.language_code || '').trim();
    const accent = String(req.query.accent || '').trim();
    const pageSize = Math.min(100, Math.max(1, Number(req.query.page_size || 40)));
    const pageToken = String(req.query.page_token || '').trim();

    if (!apiKey) {
      const filtered = QUICK_PRESET_VOICES.filter((v) => {
        if (gender && v.gender !== gender) return false;
        if (languageCode && !v.language_code.toLowerCase().startsWith(languageCode.toLowerCase())) {
          return false;
        }
        if (
          search &&
          !`${v.display_name} ${v.persona} ${v.accent}`.toLowerCase().includes(search.toLowerCase())
        ) {
          return false;
        }
        return true;
      });
      return res.json({
        source: 'builtin_fallback',
        note: 'Set GEMINI_API_KEY on the server to query the full 2,000+ Extended Voice Library via GET /v1beta/voices?type=prebuilt.',
        voices: filtered,
        nextPageToken: null,
        totalReturned: filtered.length
      });
    }

    const cacheKey = JSON.stringify({ search, gender, languageCode, accent, pageSize, pageToken });
    const cached = voiceCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < VOICE_CACHE_TTL_MS) {
      return res.json({ ...cached.data, cached: true });
    }

    try {
      const qs = new URLSearchParams();
      qs.set('type', 'prebuilt');
      qs.set('page_size', String(pageSize));
      if (search) qs.set('search', search);
      if (gender) qs.set('gender', gender);
      if (languageCode) qs.set('language_code', languageCode);
      if (accent) qs.set('accent', accent);
      if (pageToken) qs.set('page_token', pageToken);

      const base =
        voicesApiBaseUrl || `https://generativelanguage.googleapis.com/${apiVersion}/voices`;
      const upstreamUrl = `${base}?${qs.toString()}`;
      const upstreamResp = await fetch(upstreamUrl, {
        headers: { 'x-goog-api-key': apiKey }
      });

      if (!upstreamResp.ok) {
        const errText = await upstreamResp.text();
        return res.status(upstreamResp.status).json({
          source: 'upstream_error',
          error: `Voices API returned HTTP ${upstreamResp.status}`,
          details: errText.slice(0, 300),
          voices: QUICK_PRESET_VOICES
        });
      }

      const raw = await upstreamResp.json();
      const voices = (raw.voices || raw.items || []).map((v) => ({
        id: v.id || v.name || v.display_name || v.displayName,
        display_name: v.display_name || v.displayName || v.id || v.name,
        gender: (v.gender || '').toLowerCase(),
        language_code: v.language_code || v.languageCode || '',
        region_code: v.region_code || v.regionCode || '',
        accent: v.accent || '',
        persona: v.persona || v.description || '',
        context: v.context || '',
        type: 'prebuilt'
      }));

      const payload = {
        source: 'gemini_voices_api',
        voices,
        nextPageToken: raw.next_page_token || raw.nextPageToken || null,
        totalReturned: voices.length
      };
      voiceCache.set(cacheKey, { ts: Date.now(), data: payload });
      return res.json(payload);
    } catch (err) {
      return res.status(502).json({
        source: 'fallback_after_error',
        error: err.message,
        voices: QUICK_PRESET_VOICES,
        nextPageToken: null
      });
    }
  });

  app.get('/api/db-state', (req, res) => {
    res.json(getDatabaseSnapshot());
  });

  app.post('/api/reset-demo', (req, res) => {
    res.json(resetDemoPassengerRecord());
  });

  app.post('/api/execute-tool', async (req, res) => {
    try {
      const { name, args, latencyMs = 600 } = req.body || {};
      const result = await executeCrmTool(name, args, latencyMs);
      res.json({ ok: true, tool: name, result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---- HTTP Server + Multiplexed WebSocket Servers ----
  const server = http.createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });
  const translateWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;

    if (pathname === '/ws/live') {
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        liveWss.emit('connection', ws, req);
      });
    } else if (pathname === '/ws/translate') {
      translateWss.handleUpgrade(req, socket, head, (ws) => {
        translateWss.emit('connection', ws, req);
      });
    } else {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
    }
  });

  // ============================================================================
  // 1. `/ws/live` — Unified Gemini 4 Live (`gemini-4-live`) Bidirectional Proxy
  // ============================================================================
  liveWss.on('connection', (clientWs, req) => {
    const sendToClient = (payload) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    if (!isRequestAuthenticated(req)) {
      sendToClient({
        type: 'error',
        message: 'Unauthorized WebSocket session. Please sign in first.'
      });
      clientWs.close(1008, 'Unauthorized');
      return;
    }

    const urlParams = new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams;
    const apiKey = urlParams.get('apiKey') || getServerApiKey();
    if (!apiKey) {
      sendToClient({
        type: 'error',
        message: 'Missing Gemini API Key. Configure GEMINI_API_KEY in .env before starting a live stream.'
      });
      clientWs.close(1008, 'Missing API Key');
      return;
    }

    const modelName = urlParams.get('model') || DEFAULT_LIVE_MODEL;
    const thinkingLevel = urlParams.get('thinkingLevel') || 'HIGH';
    const includeThoughts = urlParams.get('includeThoughts') !== 'false';
    const voiceName = urlParams.get('voiceName') || 'Fola';
    const customVoiceId = urlParams.get('customVoiceId') || '';
    const languageCode = urlParams.get('languageCode') || '';
    const proactiveVideo = urlParams.get('proactiveVideo') === 'true';
    const strictEnglish = urlParams.get('strictEnglish') === 'true';
    const enableGoogleSearch = urlParams.get('googleSearch') !== 'false';
    const enableContextCompression = urlParams.get('contextCompression') !== 'false';
    const enableSessionResumption = urlParams.get('sessionResumption') !== 'false';
    const resumptionHandle = urlParams.get('resumptionHandle') || '';
    const requireApproval = urlParams.get('requireApproval') === 'true';
    const toolLatencyMs = Math.max(0, Number(urlParams.get('toolLatencyMs') ?? 1200));
    const phaseId = urlParams.get('phase') || 'full_concierge';
    const initialPhase = WORKFLOW_PHASES.find((p) => p.id === phaseId) || WORKFLOW_PHASES[0];
    const vad = resolveVadFromParams(urlParams);

    let setupBundle;
    try {
      const toolsList = getToolsForPhase(
        initialPhase.toolNames,
        enableGoogleSearch && initialPhase.enableGoogleSearch
      );
      const systemInstruction = buildConciergeSystemInstruction({
        baseInstruction: initialPhase.systemInstruction,
        proactiveVideo,
        strictEnglish
      });
      setupBundle = buildGemini4LiveSetup({
        model: modelName,
        thinkingLevel,
        includeThoughts,
        voiceName,
        customVoiceId,
        languageCode,
        proactiveVideo,
        systemInstruction,
        tools: toolsList,
        vad,
        enableContextCompression,
        enableSessionResumption,
        resumptionHandle
      });
    } catch (err) {
      sendToClient({ type: 'error', message: err.message });
      clientWs.close(1008, 'Invalid setup configuration');
      return;
    }

    const geminiWs = new WebSocket(buildUpstreamWsUrl(apiKey));
    let isSetupComplete = false;
    let latestVideoFrameBeforeSetup = null;
    let activePhaseId = initialPhase.id;
    let currentStrictEnglish = strictEnglish;
    let latestResumptionHandle = resumptionHandle || null;

    // Track canceled tool IDs and pending approval resolvers for barge-in & approval gate
    const canceledToolIds = new Set();
    const pendingApprovals = new Map(); // callId -> { resolve, call }

    const sendToolResponseToUpstream = (call, outputPayload) => {
      if (canceledToolIds.has(call.id)) {
        sendToClient({
          type: 'tool_execution_suppressed',
          id: call.id,
          name: call.name,
          reason: 'Canceled by upstream toolCallCancellation before response dispatch.',
          timestamp: new Date().toISOString()
        });
        return;
      }
      if (geminiWs.readyState === WebSocket.OPEN) {
        geminiWs.send(
          JSON.stringify({
            toolResponse: {
              functionResponses: [
                {
                  id: call.id,
                  name: call.name,
                  response: { output: outputPayload }
                }
              ]
            }
          })
        );
      }
    };

    geminiWs.on('open', () => {
      geminiWs.send(JSON.stringify(setupBundle.setupFrame));
      sendToClient({
        type: 'session_init',
        apiVersion,
        ...setupBundle.meta,
        phase: activePhaseId,
        enableGoogleSearch,
        requireApproval,
        vad,
        synthIdWatermarked: true,
        tools: initialPhase.toolNames,
        setupFrame: setupBundle.setupFrame
      });
    });

    geminiWs.on('message', async (rawData) => {
      try {
        const message = JSON.parse(rawData.toString('utf8'));

        if (message.setupComplete || message.setup_complete) {
          isSetupComplete = true;
          if (latestVideoFrameBeforeSetup && geminiWs.readyState === WebSocket.OPEN) {
            geminiWs.send(JSON.stringify(latestVideoFrameBeforeSetup));
            latestVideoFrameBeforeSetup = null;
          }
          sendToClient({
            type: 'gemini_setup_complete',
            model: setupBundle.meta.model,
            thinkingLevel: setupBundle.meta.thinkingLevel,
            proactiveVideo: setupBundle.meta.proactiveVideo,
            timestamp: new Date().toISOString()
          });
        }

        // Session resumption handle update (for unlimited session continuity beyond 2-min video limit)
        const resumptionUpdate =
          message.sessionResumptionUpdate || message.session_resumption_update;
        if (resumptionUpdate) {
          const newHandle = resumptionUpdate.newHandle || resumptionUpdate.new_handle;
          if (newHandle) latestResumptionHandle = newHandle;
          sendToClient({
            type: 'session_resumption_update',
            handle: latestResumptionHandle,
            resumable: Boolean(resumptionUpdate.resumable),
            timestamp: new Date().toISOString()
          });
        }

        // Upstream GoAway warning (triggers graceful reconnect with handle in UI)
        const goAway = message.goAway || message.go_away;
        if (goAway) {
          sendToClient({
            type: 'go_away',
            timeLeft: goAway.timeLeft || goAway.time_left || null,
            resumptionHandle: latestResumptionHandle,
            timestamp: new Date().toISOString()
          });
        }

        // Upstream toolCallCancellation on user barge-in
        const cancellation = message.toolCallCancellation || message.tool_call_cancellation;
        if (cancellation?.ids?.length) {
          for (const id of cancellation.ids) {
            canceledToolIds.add(id);
            const pending = pendingApprovals.get(id);
            if (pending) {
              pending.resolve({ approved: false, reason: 'canceled_by_barge_in' });
              pendingApprovals.delete(id);
            }
          }
          sendToClient({
            type: 'tool_call_cancellation',
            ids: cancellation.ids,
            timestamp: new Date().toISOString()
          });
        }

        const sc = message.serverContent || message.server_content;
        const interactionStatus =
          message.interactionStatus ||
          message.interaction_status ||
          sc?.interactionStatus ||
          sc?.interaction_status ||
          null;

        const groundingMetadata = sc?.groundingMetadata || sc?.grounding_metadata || null;

        sendToClient({
          type: 'gemini_message',
          interactionStatus,
          interrupted: Boolean(sc?.interrupted),
          turnComplete: Boolean(sc?.turnComplete || sc?.turn_complete),
          groundingMetadata,
          message
        });

        // Dispatch requested NON_BLOCKING tools concurrently (do NOT block message listener)
        const functionCalls =
          message.toolCall?.functionCalls || message.tool_call?.function_calls || [];

        for (const call of functionCalls) {
          (async () => {
            if (canceledToolIds.has(call.id)) return;

            const isMutating = MUTATING_TOOLS.has(call.name);

            if (requireApproval && isMutating) {
              sendToClient({
                type: 'tool_approval_required',
                id: call.id,
                name: call.name,
                args: call.args || {},
                timestamp: new Date().toISOString()
              });

              const decision = await new Promise((resolve) => {
                pendingApprovals.set(call.id, { resolve, call });
              });
              pendingApprovals.delete(call.id);

              if (decision.reason === 'canceled_by_barge_in' || canceledToolIds.has(call.id)) {
                return;
              }
              if (!decision.approved) {
                const rejectedPayload = {
                  status: 'DECLINED_BY_OPERATOR',
                  message:
                    decision.reason ||
                    'The operator declined to commit the rebooking transaction. Ask the passenger how they would like to proceed.'
                };
                sendToClient({
                  type: 'tool_execution_rejected',
                  id: call.id,
                  name: call.name,
                  args: call.args || {},
                  result: rejectedPayload,
                  timestamp: new Date().toISOString()
                });
                sendToolResponseToUpstream(call, rejectedPayload);
                return;
              }
            }

            sendToClient({
              type: 'tool_execution_start',
              id: call.id,
              name: call.name,
              args: call.args || {},
              behavior: 'NON_BLOCKING',
              mutating: isMutating,
              interactionStatus: interactionStatus || 'IN_PROGRESS',
              timestamp: new Date().toISOString()
            });

            const toolResult = await executeCrmTool(call.name, call.args || {}, toolLatencyMs);

            if (canceledToolIds.has(call.id)) {
              sendToClient({
                type: 'tool_execution_suppressed',
                id: call.id,
                name: call.name,
                reason: 'Canceled mid-flight by user barge-in (toolCallCancellation).',
                timestamp: new Date().toISOString()
              });
              return;
            }

            sendToClient({
              type: 'tool_execution_complete',
              id: call.id,
              name: call.name,
              args: call.args || {},
              result: toolResult,
              interactionStatus: interactionStatus || 'IN_PROGRESS',
              timestamp: new Date().toISOString()
            });

            sendToolResponseToUpstream(call, toolResult);
          })().catch((err) => {
            sendToClient({
              type: 'error',
              message: `Tool execution error (${call.name}): ${err.message}`
            });
          });
        }
      } catch (err) {
        sendToClient({
          type: 'error',
          message: `Failed parsing Gemini 4 Live frame: ${err.message}`
        });
      }
    });

    geminiWs.on('error', (err) => {
      sendToClient({
        type: 'error',
        message: `Gemini 4 Live WebSocket error: ${err.message}`
      });
    });

    geminiWs.on('close', (code, reason) => {
      for (const [, pending] of pendingApprovals) {
        pending.resolve({ approved: false, reason: 'session_closed' });
      }
      pendingApprovals.clear();
      sendToClient({
        type: 'session_closed',
        code,
        reason: reason?.toString() || 'Closed',
        resumptionHandle: latestResumptionHandle
      });
    });

    clientWs.on('message', (clientRaw) => {
      try {
        const parsed = JSON.parse(clientRaw.toString('utf8'));

        // Handle operator approval-gate decisions from browser UI
        if (parsed.type === 'tool_approval_decision' && parsed.id) {
          const pending = pendingApprovals.get(parsed.id);
          if (pending) {
            pending.resolve({
              approved: Boolean(parsed.approved),
              reason: parsed.reason || ''
            });
          }
          return;
        }

        // Handle high-level workflow phase hot-swap -> sends verified `BidiGenerateContentContextUpdate`
        if (parsed.type === 'switch_workflow_phase' && parsed.phaseId) {
          if (!isSetupComplete || geminiWs.readyState !== WebSocket.OPEN) {
            sendToClient({
              type: 'error',
              message: 'Cannot send contextUpdate before session setup completes.'
            });
            return;
          }
          const phase = WORKFLOW_PHASES.find((p) => p.id === parsed.phaseId);
          if (!phase) {
            sendToClient({ type: 'error', message: `Unknown workflow phase: ${parsed.phaseId}` });
            return;
          }
          if (typeof parsed.strictEnglish === 'boolean') {
            currentStrictEnglish = parsed.strictEnglish;
          }
          activePhaseId = phase.id;
          const updatedInstruction = buildConciergeSystemInstruction({
            baseInstruction: phase.systemInstruction,
            proactiveVideo,
            strictEnglish: currentStrictEnglish
          });
          const updatedTools = getToolsForPhase(
            phase.toolNames,
            enableGoogleSearch && phase.enableGoogleSearch
          );
          const frame = buildContextUpdateFrame({
            systemInstruction: updatedInstruction,
            tools: updatedTools
          });
          geminiWs.send(JSON.stringify(frame));
          sendToClient({
            type: 'context_update_sent',
            phase: {
              id: phase.id,
              step: phase.step,
              label: phase.label,
              badge: phase.badge,
              toolNames: phase.toolNames,
              enableGoogleSearch: enableGoogleSearch && phase.enableGoogleSearch
            },
            prefixCacheInvalidated: true,
            wireFrame: frame,
            timestamp: new Date().toISOString()
          });
          return;
        }

        // Gate frames until upstream setupComplete
        if (!isSetupComplete) {
          if (parsed.realtimeInput?.video) {
            latestVideoFrameBeforeSetup = parsed;
          }
          return;
        }

        // Normalize raw client contextUpdate frames if tools were passed as a bare array
        if (parsed.contextUpdate) {
          const rawTools = parsed.contextUpdate.tools;
          const normalizedFrame = buildContextUpdateFrame({
            systemInstruction: parsed.contextUpdate.systemInstruction,
            tools: Array.isArray(rawTools) ? rawTools : rawTools?.tools
          });
          if (geminiWs.readyState === WebSocket.OPEN) {
            geminiWs.send(JSON.stringify(normalizedFrame));
          }
          sendToClient({
            type: 'context_update_sent',
            prefixCacheInvalidated: true,
            wireFrame: normalizedFrame,
            timestamp: new Date().toISOString()
          });
          return;
        }

        if (geminiWs.readyState === WebSocket.OPEN) {
          geminiWs.send(JSON.stringify(parsed));
        }
      } catch (err) {
        sendToClient({
          type: 'error',
          message: `Invalid client frame: ${err.message}`
        });
      }
    });

    clientWs.on('close', () => {
      for (const [, pending] of pendingApprovals) {
        pending.resolve({ approved: false, reason: 'client_disconnected' });
      }
      pendingApprovals.clear();
      if (geminiWs.readyState === WebSocket.OPEN || geminiWs.readyState === WebSocket.CONNECTING) {
        geminiWs.close();
      }
    });
  });

  // ============================================================================
  // 2. `/ws/translate` — Gemini 4 Live Translate (`gemini-4-live-translate`)
  //    Strictly audio-only continuous speech-to-speech interpreter (70+ languages)
  // ============================================================================
  translateWss.on('connection', (clientWs, req) => {
    const sendToClient = (payload) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    if (!isRequestAuthenticated(req)) {
      sendToClient({
        type: 'error',
        message: 'Unauthorized WebSocket session. Please sign in first.'
      });
      clientWs.close(1008, 'Unauthorized');
      return;
    }

    const urlParams = new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams;
    const apiKey = urlParams.get('apiKey') || getServerApiKey();
    if (!apiKey) {
      sendToClient({
        type: 'error',
        message: 'Missing Gemini API Key. Configure GEMINI_API_KEY in .env before starting translation.'
      });
      clientWs.close(1008, 'Missing API Key');
      return;
    }

    const modelName = urlParams.get('model') || DEFAULT_TRANSLATE_MODEL;
    const targetLanguageCode = urlParams.get('targetLanguageCode') || 'de';
    const echoTargetLanguage = urlParams.get('echoTargetLanguage') === 'true';
    const voiceMode = urlParams.get('voiceMode') === 'preset' ? 'preset' : 'instant';
    const presetVoiceName = urlParams.get('voiceName') || '';
    const useGlossary = urlParams.get('useGlossary') !== 'false';
    const customGlossary = urlParams.get('glossary');
    const role = urlParams.get('role') || 'interpreter'; // 'interpreter' | 'sidecar'

    const glossaryText =
      customGlossary !== null
        ? customGlossary
        : useGlossary
          ? DEFAULT_TRANSLATION_GLOSSARY
          : '';

    let setupBundle;
    try {
      setupBundle = buildLiveTranslateSetup({
        model: modelName,
        targetLanguageCode,
        echoTargetLanguage,
        voiceMode,
        presetVoiceName,
        systemInstruction: glossaryText
      });
    } catch (err) {
      sendToClient({ type: 'error', message: err.message });
      clientWs.close(1008, 'Invalid translation setup');
      return;
    }

    const geminiWs = new WebSocket(buildUpstreamWsUrl(apiKey));
    let isSetupComplete = false;
    let firstAudioSentAt = null;
    let firstTranslatedAudioReceived = false;
    let droppedFrameCount = 0;

    geminiWs.on('open', () => {
      geminiWs.send(JSON.stringify(setupBundle.setupFrame));
      sendToClient({
        type: 'translate_session_init',
        apiVersion,
        role,
        ...setupBundle.meta,
        autoEchoReduction: true,
        synthIdWatermarked: true,
        recommendedChunkMs: 100,
        setupFrame: setupBundle.setupFrame
      });
    });

    geminiWs.on('message', (rawData) => {
      try {
        const message = JSON.parse(rawData.toString('utf8'));

        if (message.setupComplete || message.setup_complete) {
          isSetupComplete = true;
          sendToClient({
            type: 'translate_setup_complete',
            role,
            targetLanguageCode: setupBundle.meta.targetLanguageCode,
            voiceMode: setupBundle.meta.voiceMode,
            effectiveVoice: setupBundle.meta.effectiveVoice,
            timestamp: new Date().toISOString()
          });
        }

        const sc = message.serverContent || message.server_content;
        let startOffsetMs = null;
        if (sc && !firstTranslatedAudioReceived && firstAudioSentAt) {
          const parts = sc.modelTurn?.parts || sc.model_turn?.parts || [];
          const hasAudio = parts.some((p) => (p.inlineData || p.inline_data)?.data);
          if (hasAudio) {
            firstTranslatedAudioReceived = true;
            startOffsetMs = Date.now() - firstAudioSentAt;
          }
        }

        sendToClient({
          type: 'translate_message',
          role,
          startOffsetMs,
          message
        });
      } catch (err) {
        sendToClient({
          type: 'error',
          message: `Failed parsing Live Translate frame: ${err.message}`
        });
      }
    });

    geminiWs.on('error', (err) => {
      sendToClient({
        type: 'error',
        message: `Gemini 4 Live Translate WebSocket error: ${err.message}`
      });
    });

    geminiWs.on('close', (code, reason) => {
      sendToClient({
        type: 'translate_session_closed',
        role,
        code,
        reason: reason?.toString() || 'Closed',
        droppedFrameCount
      });
    });

    clientWs.on('message', (clientRaw) => {
      try {
        const parsed = JSON.parse(clientRaw.toString('utf8'));

        // Optional glossary update sent immediately before setupComplete is handled via setup; reject mid-stream
        const check = validateTranslateClientFrame(parsed);
        if (!check.allowed) {
          droppedFrameCount++;
          sendToClient({
            type: 'translate_frame_dropped',
            reason: check.reason,
            droppedFrameCount
          });
          return;
        }

        if (!isSetupComplete) return;

        if (!firstAudioSentAt && (parsed.realtimeInput?.audio || parsed.realtime_input?.audio)) {
          firstAudioSentAt = Date.now();
        }

        if (geminiWs.readyState === WebSocket.OPEN) {
          geminiWs.send(JSON.stringify(parsed));
        }
      } catch (err) {
        sendToClient({
          type: 'error',
          message: `Invalid Live Translate client frame: ${err.message}`
        });
      }
    });

    clientWs.on('close', () => {
      if (geminiWs.readyState === WebSocket.OPEN || geminiWs.readyState === WebSocket.CONNECTING) {
        geminiWs.close();
      }
    });
  });

  return { app, server, liveWss, translateWss };
}

const { app, server } = createAppServer();
export { app, server };

if (process.argv[1] === __filename) {
  server.listen(PORT, () => {
    console.log(
      `\nGemini 4 Live & Live Translate Concierge running at http://localhost:${PORT}`
    );
    console.log(`  Live Agent WS:      ws://localhost:${PORT}/ws/live (${DEFAULT_LIVE_MODEL})`);
    console.log(
      `  Live Translate WS:  ws://localhost:${PORT}/ws/translate (${DEFAULT_TRANSLATE_MODEL})`
    );
    console.log(`  API Version:        ${API_VERSION}`);
    console.log(`  Printable Demo Kit: http://localhost:${PORT}/samples/printable-demo-kit.html\n`);
  });
}
