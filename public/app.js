/* ============================================================================
   Gemini 4 Live & Gemini 4 Live Translate — Flagship Client Controller
   - /ws/live      -> `gemini-4-live` (unified thinking, Proactive Video, tools, contextUpdate)
   - /ws/translate -> `gemini-4-live-translate` (sidecar + Gate-Desk Interpreter)
   - Audio capture -> AudioWorkletNode emitting exact 100ms 16kHz mono PCM16 chunks
   - Audio playback -> Tracked 24kHz PCM buffer queue with instant barge-in flush
   ============================================================================ */

const state = {
  workspace: 'concierge', // 'concierge' | 'interpreter'
  config: null,

  // Concierge (`gemini-4-live`) session state
  ws: null,
  isConnected: false,
  isSetupComplete: false,
  thinkingLevel: 'HIGH',
  selectedVoice: 'Fola',
  customVoiceId: '',
  activePhaseId: 'full_concierge',
  resumptionHandle: '',
  pendingGoAwayReconnect: false,
  pendingApprovalCall: null,
  toolsRunCount: 0,
  framesSentCount: 0,
  streamIntervalMs: 1000,
  videoStreamTimer: null,
  videoSourceMode: 'webcam', // 'webcam' | 'prop_boarding' | 'prop_hotel'
  webcamStream: null,
  logFilter: 'all',

  // TTFA measurement
  turnPromptSentAt: null,
  awaitingFirstAudio: false,
  lastMicSpeechAt: null,
  wasUserSpeaking: false,

  // Transcript delta merging
  lastTranscriptRole: null,
  lastTranscriptEl: null,

  // Parallel Live Translation Sidecar (`gemini-4-live-translate`)
  sidecarEnabled: false,
  sidecarWs: null,
  sidecarReady: false,
  sidecarDownsampleBuf: [],
  sidecarCaptionText: '',

  // Dedicated Gate Interpreter (`gemini-4-live-translate`)
  interpWs: null,
  interpConnected: false,
  interpReady: false,
  interpTargetLang: 'de',
  interpVoiceMode: 'instant',
  interpPresetVoice: 'Fola',
  interpChunksSent: 0,
  interpDroppedCount: 0,
  interpMicMuted: false,
  interpActiveSourceEl: null,
  interpActiveTargetEl: null,
  interpSpeaking: false,

  // Audio contexts & tracked playback nodes (for clean barge-in stop)
  playbackCtx: null,
  nextPlayTime: 0,
  activeSources: new Set(),
  isModelSpeaking: false,

  sidecarCtx: null,
  sidecarNextPlayTime: 0,
  sidecarSources: new Set(),

  interpPlaybackCtx: null,
  interpNextPlayTime: 0,
  interpSources: new Set(),

  // Microphone capture (shared AudioWorklet pipeline routed to active workspace)
  micStream: null,
  micCtx: null,
  micNode: null,
  micMuted: false,
  micRms: 0,
  usingWorklet: false,

  // Voice library pagination
  voiceNextPageToken: null,
  allLanguages: []
};

// Preload sample airport prop images for camera-less / quick Proactive Video testing
const propImages = {
  prop_boarding: Object.assign(new Image(), { src: '/samples/sample-fra-boarding-pass-slip.jpg' }),
  prop_hotel: Object.assign(new Image(), { src: '/samples/sample-fra-hotel-pir-receipt.jpg' })
};

const webcamVideo = document.getElementById('webcamVideo');
const samplePropImg = document.getElementById('samplePropImg');
const captureCanvas = document.getElementById('captureCanvas');
const captureCtx = captureCanvas.getContext('2d');
const pipCanvas = document.getElementById('pipStreamCanvas');
const pipCtx = pipCanvas.getContext('2d');

// ---- Utilities ----
function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function nowStamp() {
  const d = new Date();
  return (
    d.toLocaleTimeString('en-US', { hour12: false }) +
    '.' +
    String(d.getMilliseconds()).padStart(3, '0')
  );
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToInt16(base64Data) {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

function wsUrlFor(routePath, queryObj) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const qs = new URLSearchParams();
  Object.entries(queryObj).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  });
  return `${proto}//${location.host}${routePath}?${qs.toString()}`;
}

function findLanguageLabel(code) {
  const match = state.allLanguages.find((l) => l.code === code);
  return match ? `${match.name} (${match.code})` : code;
}

// ---- Bootstrap ----
window.addEventListener('DOMContentLoaded', async () => {
  await loadServerConfig();
  await startCamera();
  startPipStandbyLoop();
  startWaveformLoop();
});

async function loadServerConfig() {
  try {
    const resp = await fetch('/api/config');
    if (!resp.ok) return;
    const cfg = await resp.json();
    state.config = cfg;
    state.allLanguages = cfg.translationLanguages || [];

    if (cfg.authProtected) {
      document.getElementById('logoutLink').classList.remove('hidden');
    }
    if (!cfg.hasServerApiKey) {
      document.getElementById('apiKeyNotice').classList.remove('hidden');
    }

    renderWorkflowPhases(cfg.workflowPhases || []);
    renderQuickVoices(cfg.quickVoices || []);
    renderVoiceCatalogRows(cfg.quickVoices || [], 'Quick studio presets (click Search for full 2,000+ catalog).');
    renderRegionalAccents(cfg.regionalAccents || []);
    renderVadPresets(cfg.vadPresets || []);
    renderInterpreterLanguages(state.allLanguages);

    const glossaryEl = document.getElementById('interpGlossary');
    glossaryEl.value = cfg.defaultTranslationGlossary || '';
  } catch (err) {
    logTerminal('error', 'protocol', `Failed to load /api/config: ${escapeHtml(err.message)}`);
  }
}

// ---- Workspace & Tab Switching ----
window.switchWorkspace = function switchWorkspace(mode) {
  state.workspace = mode;
  document.getElementById('workspace-concierge').classList.toggle('hidden', mode !== 'concierge');
  document.getElementById('workspace-interpreter').classList.toggle('hidden', mode !== 'interpreter');
  document.getElementById('modeConciergeBtn').classList.toggle('active', mode === 'concierge');
  document.getElementById('modeInterpreterBtn').classList.toggle('active', mode === 'interpreter');
};

window.switchTab = function switchTab(tabId, btnEl) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  document.getElementById(`tab-${tabId}`).classList.add('active');
  btnEl.classList.add('active');
};

window.syncToggleChip = function syncToggleChip(inputEl, chipId) {
  document.getElementById(chipId).classList.toggle('active', inputEl.checked);
  if (inputEl.id === 'proactiveVideoToggle') {
    document.getElementById('viewfinderHint').textContent = inputEl.checked
      ? 'Proactive Video ON — hold up boarding pass LH8942X silently or speak aloud'
      : 'Proactive Video OFF — hold up boarding pass and speak to trigger analysis';
  }
};

window.selectThinkingLevel = function selectThinkingLevel(level) {
  state.thinkingLevel = level;
  document.querySelectorAll('.level-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.level === level);
  });
  const modeHint =
    level === 'MINIMAL'
      ? 'Fast default mode (~0.39s TTFA, standard turnComplete)'
      : `Background reasoning (${level}, interactionStatus IN_PROGRESS → IDLE)`;
  logTerminal(
    'protocol',
    'protocol',
    `Selected <code>thinkingLevel: "${escapeHtml(level)}"</code> on unified <code>gemini-4-live</code> — ${escapeHtml(modeHint)}.${state.isConnected ? ' Reconnect session to apply.' : ''}`
  );
};

// ---- Settings Drawer & Extended Voice Library ----
window.openSettingsDrawer = function openSettingsDrawer() {
  document.getElementById('drawerBackdrop').classList.remove('hidden');
  document.getElementById('settingsDrawer').classList.remove('hidden');
};

window.closeSettingsDrawer = function closeSettingsDrawer() {
  document.getElementById('drawerBackdrop').classList.add('hidden');
  document.getElementById('settingsDrawer').classList.add('hidden');
};

function renderQuickVoices(voices) {
  const container = document.getElementById('quickVoiceChips');
  container.innerHTML = voices
    .map(
      (v) =>
        `<button type="button" class="lang-pill ${v.id === state.selectedVoice ? 'active' : ''}" data-voice="${escapeHtml(v.id)}" onclick="assignConciergeVoice('${escapeHtml(v.id)}')">${escapeHtml(v.display_name)}</button>`
    )
    .join('');
}

window.assignConciergeVoice = function assignConciergeVoice(voiceId) {
  state.selectedVoice = voiceId;
  state.customVoiceId = '';
  document.getElementById('customVoiceIdInput').value = '';
  document.getElementById('customVoiceTypeTag').textContent = 'Prebuilt active';
  document.getElementById('activeVoicePill').textContent = voiceId;
  document.querySelectorAll('#quickVoiceChips .lang-pill').forEach((el) => {
    el.classList.toggle('active', el.dataset.voice === voiceId);
  });
  logTerminal(
    'protocol',
    'protocol',
    `Concierge voice set to prebuilt <code>${escapeHtml(voiceId)}</code>.${state.isConnected ? ' Takes effect on next session.' : ''}`
  );
};

window.assignInterpreterVoice = function assignInterpreterVoice(voiceId) {
  state.interpPresetVoice = voiceId;
  document.getElementById('interpPresetVoiceInput').value = voiceId;
  document.getElementById('interpVoiceMode').value = 'preset';
  window.onInterpVoiceModeChange('preset');
  logTerminal(
    'translate',
    'translate',
    `Interpreter preset voice set to <code>${escapeHtml(voiceId)}</code> (<code>type=prebuilt</code>).`
  );
};

window.onCustomVoiceInput = function onCustomVoiceInput(val) {
  const trimmed = val.trim();
  state.customVoiceId = trimmed;
  const tag = document.getElementById('customVoiceTypeTag');
  if (!trimmed) {
    tag.textContent = 'Prebuilt active';
    document.getElementById('activeVoicePill').textContent = state.selectedVoice;
  } else if (trimmed.startsWith('voicekey_')) {
    tag.textContent = 'Stateless 7-day key';
    document.getElementById('activeVoicePill').textContent = trimmed.slice(0, 14) + '…';
  } else if (trimmed.startsWith('voice_')) {
    tag.textContent = 'Stored Tier-3 ID';
    document.getElementById('activeVoicePill').textContent = trimmed.slice(0, 12) + '…';
  } else {
    tag.textContent = 'Prebuilt name';
    document.getElementById('activeVoicePill').textContent = trimmed;
  }
};

function renderVoiceCatalogRows(voices, metaText, append = false) {
  const list = document.getElementById('voiceCatalogList');
  if (!append) list.innerHTML = '';
  if (!voices.length && !append) {
    list.innerHTML = '<div class="voice-item"><span class="voice-item-meta">No matching prebuilt voices found.</span></div>';
  } else {
    const html = voices
      .map((v) => {
        const id = escapeHtml(v.id || v.display_name);
        const name = escapeHtml(v.display_name || v.id);
        const bits = [v.gender, v.accent || v.language_code, v.persona].filter(Boolean).join(' · ');
        return `<div class="voice-item">
          <div>
            <div class="voice-item-name">${name}</div>
            <div class="voice-item-meta">${escapeHtml(bits || 'Prebuilt voice')}</div>
          </div>
          <div class="voice-item-actions">
            <button type="button" class="btn btn-sm btn-ghost" onclick="assignConciergeVoice('${id}')">Concierge</button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="assignInterpreterVoice('${id}')">Translate</button>
          </div>
        </div>`;
      })
      .join('');
    list.insertAdjacentHTML('beforeend', html);
  }
  document.getElementById('voiceCatalogMeta').textContent = metaText;
}

window.fetchVoiceCatalog = async function fetchVoiceCatalog(loadMore = false) {
  const search = document.getElementById('voiceSearchInput').value.trim();
  const gender = document.getElementById('voiceGenderFilter').value;
  const qs = new URLSearchParams({ page_size: '40' });
  if (search) qs.set('search', search);
  if (gender) qs.set('gender', gender);
  if (loadMore && state.voiceNextPageToken) qs.set('page_token', state.voiceNextPageToken);

  const metaEl = document.getElementById('voiceCatalogMeta');
  metaEl.textContent = 'Querying /api/voices (type=prebuilt)...';

  try {
    const resp = await fetch(`/api/voices?${qs.toString()}`);
    const data = await resp.json();
    state.voiceNextPageToken = data.nextPageToken || null;
    document
      .getElementById('voiceNextPageBtn')
      .classList.toggle('hidden', !state.voiceNextPageToken);

    const srcLabel =
      data.source === 'gemini_voices_api'
        ? `Live Gemini Voices API (${data.voices.length} loaded${data.cached ? ', cached' : ''})`
        : data.note || `Fallback catalog (${data.voices.length} presets)`;
    renderVoiceCatalogRows(data.voices || [], srcLabel, loadMore);
  } catch (err) {
    metaEl.textContent = `Voice catalog error: ${err.message}`;
  }
};

function renderRegionalAccents(accents) {
  const sel = document.getElementById('accentLangSelect');
  sel.innerHTML = accents
    .map((a) => `<option value="${escapeHtml(a.code)}">${escapeHtml(a.label)}</option>`)
    .join('');
}

function renderVadPresets(presets) {
  const row = document.getElementById('vadPresetRow');
  row.innerHTML = presets
    .map(
      (p) =>
        `<button type="button" class="btn btn-sm btn-ghost" title="${escapeHtml(p.description)}" onclick="applyVadPreset('${escapeHtml(p.id)}')">${escapeHtml(p.label.split(' ')[0])}</button>`
    )
    .join('');
}

window.applyVadPreset = function applyVadPreset(presetId) {
  const preset = (state.config?.vadPresets || []).find((p) => p.id === presetId);
  if (!preset) return;
  document.getElementById('vadStartSens').value = preset.startOfSpeechSensitivity;
  document.getElementById('vadEndSens').value = preset.endOfSpeechSensitivity;
  document.getElementById('vadPrefixSlider').value = preset.prefixPaddingMs;
  document.getElementById('vadPrefixVal').textContent = `${preset.prefixPaddingMs}ms`;
  document.getElementById('vadSilenceSlider').value = preset.silenceDurationMs;
  document.getElementById('vadSilenceVal').textContent = `${preset.silenceDurationMs}ms`;
  logTerminal('protocol', 'protocol', `Applied Telephony VAD preset: <strong>${escapeHtml(preset.label)}</strong> (silence=${preset.silenceDurationMs}ms, prefix=${preset.prefixPaddingMs}ms).`);
};

// ---- Workflow Phases (`BidiGenerateContentContextUpdate`) ----
function renderWorkflowPhases(phases) {
  const grid = document.getElementById('phasesGrid');
  grid.innerHTML = phases
    .map(
      (p) => `
      <button type="button" class="phase-card ${p.id === state.activePhaseId ? 'active' : ''}" data-phase="${escapeHtml(p.id)}" onclick="triggerWorkflowPhase('${escapeHtml(p.id)}')">
        <div class="phase-card-head">
          <span class="phase-step">PHASE ${escapeHtml(p.step)}</span>
          <span class="phase-badge">${escapeHtml(p.badge)}</span>
        </div>
        <h4>${escapeHtml(p.label)}</h4>
        <p>${escapeHtml(p.description)}</p>
      </button>`
    )
    .join('');
}

window.triggerWorkflowPhase = function triggerWorkflowPhase(phaseId) {
  const phase = (state.config?.workflowPhases || []).find((p) => p.id === phaseId);
  if (!phase) return;
  state.activePhaseId = phaseId;

  document.querySelectorAll('.phase-card').forEach((el) => {
    el.classList.toggle('active', el.dataset.phase === phaseId);
  });
  document.getElementById('activePhaseBadge').textContent = `${phase.step} · ${phase.shortLabel}`;

  if (state.isConnected && state.isSetupComplete && state.ws?.readyState === WebSocket.OPEN) {
    state.ws.send(
      JSON.stringify({
        type: 'switch_workflow_phase',
        phaseId,
        strictEnglish: state.sidecarEnabled
      })
    );
  } else {
    logTerminal(
      'protocol',
      'protocol',
      `Initial workflow phase set to <strong>${escapeHtml(phase.step)} · ${escapeHtml(phase.label)}</strong> (${escapeHtml(phase.badge)}). Connect to hot-swap mid-session via <code>contextUpdate</code>.`
    );
  }
};

// ---- Camera & Video Source Handling (Max 1 FPS per Live API spec) ----
async function populateCameraDevices(activeDeviceId) {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter((d) => d.kind === 'videoinput');
    const sel = document.getElementById('cameraDeviceSelect');
    if (videoDevices.length === 0) return;
    sel.innerHTML = '';
    videoDevices.forEach((dev, idx) => {
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = dev.label || `Camera ${idx + 1}`;
      if (activeDeviceId && dev.deviceId === activeDeviceId) opt.selected = true;
      sel.appendChild(opt);
    });
  } catch {
    // Ignore enumeration restrictions
  }
}

async function startCamera(deviceId = '') {
  const dot = document.getElementById('cameraDot');
  const txt = document.getElementById('cameraStateText');
  try {
    if (state.webcamStream) {
      state.webcamStream.getTracks().forEach((t) => t.stop());
    }
    const constraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 } }
    };
    state.webcamStream = await navigator.mediaDevices.getUserMedia(constraints);
    webcamVideo.srcObject = state.webcamStream;
    const track = state.webcamStream.getVideoTracks()[0];
    await populateCameraDevices(track?.getSettings()?.deviceId || deviceId);
    if (state.videoSourceMode === 'webcam') {
      dot.className = 'dot';
      txt.textContent = `Webcam Ready · ${track?.label ? track.label.slice(0, 28) : '720p'}`;
    }
    return true;
  } catch {
    // Clean automatic fallback to Sample Boarding Pass prop when camera is absent/blocked
    state.videoSourceMode = 'prop_boarding';
    document.getElementById('videoSourceMode').value = 'prop_boarding';
    document.getElementById('cameraDeviceSelect').classList.add('hidden');
    applyVideoSourceView();
    return false;
  }
}

window.switchCameraDevice = async function switchCameraDevice(deviceId) {
  state.videoSourceMode = 'webcam';
  document.getElementById('videoSourceMode').value = 'webcam';
  applyVideoSourceView();
  await startCamera(deviceId);
};

window.onVideoSourceModeChange = function onVideoSourceModeChange(mode) {
  state.videoSourceMode = mode;
  applyVideoSourceView();
  // When switching props mid-session with Proactive Video ON, immediately send a frame & start TTFA timer
  if (state.isConnected && state.isSetupComplete) {
    if (document.getElementById('proactiveVideoToggle').checked) {
      markTurnStart('Proactive video frame changed');
    }
    streamNextVideoFrame();
  }
};

function applyVideoSourceView() {
  const dot = document.getElementById('cameraDot');
  const txt = document.getElementById('cameraStateText');
  if (state.videoSourceMode === 'webcam' && state.webcamStream) {
    webcamVideo.classList.remove('hidden');
    samplePropImg.classList.add('hidden');
    dot.className = state.isSetupComplete ? 'dot live' : 'dot';
    txt.textContent = state.isSetupComplete ? 'LIVE · Webcam → gemini-4-live' : 'Webcam Ready';
  } else {
    const key = state.videoSourceMode === 'prop_hotel' ? 'prop_hotel' : 'prop_boarding';
    samplePropImg.src = propImages[key].src;
    samplePropImg.classList.remove('hidden');
    webcamVideo.classList.add('hidden');
    dot.className = state.isSetupComplete ? 'dot live' : 'dot gold';
    const label = key === 'prop_hotel' ? 'Hotel Receipt (€245)' : 'Boarding Pass (LH8942X)';
    txt.textContent = state.isSetupComplete ? `LIVE · Prop: ${label}` : `Sample Prop: ${label}`;
  }
}

window.updateStreamFps = function updateStreamFps(intervalMs) {
  state.streamIntervalMs = Math.max(1000, Number(intervalMs) || 1000);
  const fpsLabel = state.streamIntervalMs === 1000 ? '1 FPS' : '0.5 FPS';
  document.getElementById('pipStreamLabel').textContent = `${fpsLabel} · ${state.framesSentCount} frames`;
  if (state.videoStreamTimer) {
    clearInterval(state.videoStreamTimer);
    state.videoStreamTimer = setInterval(streamNextVideoFrame, state.streamIntervalMs);
  }
};

function drawActiveVideoToCanvases() {
  if (state.videoSourceMode === 'webcam' && state.webcamStream && webcamVideo.readyState >= 2) {
    captureCtx.drawImage(webcamVideo, 0, 0, captureCanvas.width, captureCanvas.height);
    pipCtx.drawImage(webcamVideo, 0, 0, pipCanvas.width, pipCanvas.height);
    return true;
  }
  const key = state.videoSourceMode === 'prop_hotel' ? 'prop_hotel' : 'prop_boarding';
  const img = propImages[key];
  if (img.complete && img.naturalWidth > 0) {
    captureCtx.fillStyle = '#060a10';
    captureCtx.fillRect(0, 0, captureCanvas.width, captureCanvas.height);
    captureCtx.drawImage(img, 0, 0, captureCanvas.width, captureCanvas.height);
    pipCtx.drawImage(img, 0, 0, pipCanvas.width, pipCanvas.height);
    return true;
  }
  return false;
}

function startPipStandbyLoop() {
  setInterval(() => {
    if (!state.isConnected) {
      drawActiveVideoToCanvases();
    }
  }, 600);
}

function streamNextVideoFrame() {
  if (!drawActiveVideoToCanvases()) return;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN || !state.isSetupComplete) return;

  const dataUrl = captureCanvas.toDataURL('image/jpeg', 0.82);
  const base64Jpeg = dataUrl.split(',')[1];
  state.ws.send(
    JSON.stringify({
      realtimeInput: {
        video: {
          mimeType: 'image/jpeg',
          data: base64Jpeg
        }
      }
    })
  );
  state.framesSentCount++;
  const fpsLabel = state.streamIntervalMs === 1000 ? '1 FPS' : '0.5 FPS';
  document.getElementById('pipStreamLabel').textContent = `${fpsLabel} · ${state.framesSentCount} frames`;
  document.getElementById('metricFrames').textContent = String(state.framesSentCount);
}

// ---- Audio Playback (24kHz PCM16) with Tracked Barge-In Queue ----
async function ensureAudioCtx(kind) {
  const key = kind === 'sidecar' ? 'sidecarCtx' : kind === 'interp' ? 'interpPlaybackCtx' : 'playbackCtx';
  const timeKey =
    kind === 'sidecar' ? 'sidecarNextPlayTime' : kind === 'interp' ? 'interpNextPlayTime' : 'nextPlayTime';

  if (!state[key]) {
    state[key] = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
    state[timeKey] = state[key].currentTime;
  }
  if (state[key].state === 'suspended') {
    await state[key].resume();
  }
  return state[key];
}

function flushPlaybackQueue(kind) {
  const setKey = kind === 'sidecar' ? 'sidecarSources' : kind === 'interp' ? 'interpSources' : 'activeSources';
  const ctxKey = kind === 'sidecar' ? 'sidecarCtx' : kind === 'interp' ? 'interpPlaybackCtx' : 'playbackCtx';
  const timeKey =
    kind === 'sidecar' ? 'sidecarNextPlayTime' : kind === 'interp' ? 'interpNextPlayTime' : 'nextPlayTime';

  for (const src of state[setKey]) {
    try {
      src.onended = null;
      src.stop(0);
      src.disconnect();
    } catch {
      // Already stopped
    }
  }
  state[setKey].clear();
  if (state[ctxKey]) {
    state[timeKey] = state[ctxKey].currentTime;
  }
  if (kind === 'concierge') state.isModelSpeaking = false;
  if (kind === 'interp') state.interpSpeaking = false;
}

function playPcm24k(base64Data, kind = 'concierge') {
  const int16 = base64ToInt16(base64Data);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768.0;
  }

  // Forward Aria's 24kHz PCM to the parallel Live Translation Sidecar (downsampled to 16kHz / 100ms)
  if (kind === 'concierge' && state.sidecarEnabled && state.sidecarReady) {
    feedAudioToSidecar(float32);
  }

  // Respect audio route toggle when sidecar is active
  if (state.sidecarEnabled) {
    const route = document.getElementById('sidecarAudioRoute').value;
    if (kind === 'concierge' && route === 'translated') return;
    if (kind === 'sidecar' && route === 'original') return;
  }

  ensureAudioCtx(kind).then((ctx) => {
    const timeKey =
      kind === 'sidecar' ? 'sidecarNextPlayTime' : kind === 'interp' ? 'interpNextPlayTime' : 'nextPlayTime';
    const setKey =
      kind === 'sidecar' ? 'sidecarSources' : kind === 'interp' ? 'interpSources' : 'activeSources';

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (state[timeKey] < now) state[timeKey] = now;
    source.start(state[timeKey]);
    state[timeKey] += buffer.duration;

    state[setKey].add(source);
    if (kind === 'concierge') {
      state.isModelSpeaking = true;
      document.getElementById('audioStateLabel').textContent = 'Aria speaking (24kHz native audio · SynthID)';
    } else if (kind === 'interp') {
      state.interpSpeaking = true;
      document.getElementById('interpStatusLabel').textContent = 'Streaming translated audio (24kHz PCM · SynthID)';
    }

    source.onended = () => {
      state[setKey].delete(source);
      if (state[setKey].size === 0) {
        if (kind === 'concierge') {
          state.isModelSpeaking = false;
          if (state.isSetupComplete) {
            document.getElementById('audioStateLabel').textContent =
              'Listening — live video + 100ms PCM audio streaming';
          }
        } else if (kind === 'interp') {
          state.interpSpeaking = false;
          if (state.interpReady) {
            document.getElementById('interpStatusLabel').textContent =
              'Listening — continuous simultaneous translation active';
          }
        }
      }
    };
  });
}

// Downsample 24kHz float32 audio -> 16kHz Int16 PCM emitted in exact 100ms (1,600-sample) chunks
function feedAudioToSidecar(float32At24k) {
  const ratio = 24000 / 16000; // 1.5
  for (let pos = 0; pos < float32At24k.length; pos += ratio) {
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = float32At24k[idx];
    const s1 = idx + 1 < float32At24k.length ? float32At24k[idx + 1] : s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    state.sidecarDownsampleBuf.push(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
  }

  const CHUNK_SAMPLES = 1600; // 100ms @ 16kHz
  while (state.sidecarDownsampleBuf.length >= CHUNK_SAMPLES) {
    const chunk = new Int16Array(state.sidecarDownsampleBuf.splice(0, CHUNK_SAMPLES));
    if (state.sidecarWs?.readyState === WebSocket.OPEN && state.sidecarReady) {
      state.sidecarWs.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: 'audio/pcm;rate=16000',
              data: arrayBufferToBase64(chunk.buffer)
            }
          }
        })
      );
    }
  }
}

// ---- Microphone Capture (100ms 16kHz PCM16 via AudioWorklet with fallback) ----
async function ensureMicCapture() {
  if (state.micStream) return;
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 16000,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    state.micCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    const source = state.micCtx.createMediaStreamSource(state.micStream);

    if (state.micCtx.audioWorklet) {
      await state.micCtx.audioWorklet.addModule('/pcm-capture-worklet.js');
      const workletNode = new AudioWorkletNode(state.micCtx, 'pcm-16k-chunk-processor', {
        processorOptions: { targetSampleRate: 16000, chunkDurationMs: 100 }
      });
      workletNode.port.onmessage = (evt) => {
        const { pcmBuffer, rms } = evt.data;
        handleMicPcmChunk(pcmBuffer, rms);
      };
      source.connect(workletNode);
      workletNode.connect(state.micCtx.destination);
      state.micNode = workletNode;
      state.usingWorklet = true;
    } else {
      // Fallback when AudioWorklet is unavailable (e.g. non-secure remote HTTP origin)
      const processor = state.micCtx.createScriptProcessor(2048, 1, 1);
      processor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(input.length);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          const s = Math.max(-1, Math.min(1, input[i]));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
          sumSq += s * s;
        }
        handleMicPcmChunk(pcm16.buffer, Math.sqrt(sumSq / input.length));
      };
      source.connect(processor);
      processor.connect(state.micCtx.destination);
      state.micNode = processor;
      state.usingWorklet = false;
      document.getElementById('audioPipelineLabel').textContent =
        '16kHz PCM (128ms fallback) → 24kHz Native Audio';
    }
  } catch (err) {
    logTerminal('tool', 'protocol', `Microphone unavailable (${escapeHtml(err.message)}). You can still stream video props and send text turns.`);
  }
}

function handleMicPcmChunk(pcmBuffer, rms) {
  state.micRms = rms || 0;

  // Approximate end-of-speech timestamp for live TTFA stopwatch
  const isSpeech = state.micRms > 0.02;
  if (isSpeech) {
    state.wasUserSpeaking = true;
    state.lastMicSpeechAt = performance.now();
  } else if (state.wasUserSpeaking && state.lastMicSpeechAt && performance.now() - state.lastMicSpeechAt > 550) {
    state.wasUserSpeaking = false;
    if (state.isSetupComplete && !state.awaitingFirstAudio) {
      state.turnPromptSentAt = performance.now();
      state.awaitingFirstAudio = true;
    }
  }

  const base64Audio = arrayBufferToBase64(pcmBuffer);
  const frame = JSON.stringify({
    realtimeInput: {
      audio: {
        mimeType: 'audio/pcm;rate=16000',
        data: base64Audio
      }
    }
  });

  if (state.workspace === 'concierge') {
    if (!state.micMuted && state.ws?.readyState === WebSocket.OPEN && state.isSetupComplete) {
      state.ws.send(frame);
    }
  } else if (state.workspace === 'interpreter') {
    if (!state.interpMicMuted && state.interpWs?.readyState === WebSocket.OPEN && state.interpReady) {
      state.interpWs.send(frame);
      state.interpChunksSent++;
      document.getElementById('interpChunks').textContent = String(state.interpChunksSent);
    }
  }
}

window.toggleMic = function toggleMic() {
  state.micMuted = !state.micMuted;
  document.getElementById('micBtn').textContent = state.micMuted ? 'Unmute Mic' : 'Mute Mic';
  if (state.micMuted && state.ws?.readyState === WebSocket.OPEN && state.isSetupComplete) {
    state.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
  }
};

window.toggleInterpMic = function toggleInterpMic() {
  state.interpMicMuted = !state.interpMicMuted;
  document.getElementById('interpMuteBtn').textContent = state.interpMicMuted ? 'Unmute' : 'Mute';
};

// ---- Dual Waveform Canvas Renderer ----
function startWaveformLoop() {
  const c1 = document.getElementById('waveformCanvas');
  const ctx1 = c1.getContext('2d');
  const c2 = document.getElementById('interpWaveformCanvas');
  const ctx2 = c2.getContext('2d');

  function renderBars(ctx, w, h, activeModel, micRms, modelColor, micColor) {
    ctx.clearRect(0, 0, w, h);
    const bars = 28;
    const gap = 3;
    const bw = (w - bars * gap) / bars;
    const t = Date.now();
    for (let i = 0; i < bars; i++) {
      let amp = 3;
      let fill = '#263244';
      if (activeModel) {
        amp = Math.max(5, (Math.sin(t / 80 + i * 0.45) * 0.5 + 0.5) * (h - 10) + 4);
        fill = modelColor;
      } else if (micRms > 0.012) {
        const wave = Math.sin(t / 95 + i * 0.55) * 0.5 + 0.5;
        amp = Math.max(4, Math.min(h - 6, micRms * 180 * wave + 4));
        fill = micColor;
      }
      const x = i * (bw + gap) + 1;
      const y = (h - amp) / 2;
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, bw, amp);
    }
  }

  function tick() {
    renderBars(
      ctx1,
      c1.width,
      c1.height,
      state.isModelSpeaking,
      state.isSetupComplete && !state.micMuted ? state.micRms : 0,
      '#e5a93c',
      '#60a5fa'
    );
    renderBars(
      ctx2,
      c2.width,
      c2.height,
      state.interpSpeaking,
      state.interpReady && !state.interpMicMuted ? state.micRms : 0,
      '#10b981',
      '#60a5fa'
    );
    requestAnimationFrame(tick);
  }
  tick();
}

// ---- TTFA Stopwatch ----
function markTurnStart() {
  state.turnPromptSentAt = performance.now();
  state.awaitingFirstAudio = true;
}

function recordFirstAudioIfWaiting() {
  if (state.awaitingFirstAudio && state.turnPromptSentAt) {
    const ms = Math.round(performance.now() - state.turnPromptSentAt);
    state.awaitingFirstAudio = false;
    state.turnPromptSentAt = null;
    document.getElementById('ttfaValue').textContent = `${ms} ms`;
    document.getElementById('metricTtfa').textContent = `${ms}ms`;
  }
}

// ---- VIP Concierge Session Lifecycle (`/ws/live` -> `gemini-4-live`) ----
window.toggleLiveSession = async function toggleLiveSession() {
  if (state.isConnected && state.ws) {
    state.pendingGoAwayReconnect = false;
    stopSidecarSession();
    if (state.videoStreamTimer) clearInterval(state.videoStreamTimer);
    flushPlaybackQueue('concierge');
    state.ws.close();
    return;
  }
  await openConciergeSession(false);
};

async function openConciergeSession(isResume = false) {
  const btn = document.getElementById('startSessionBtn');
  const micBtn = document.getElementById('micBtn');
  const sendTextBtn = document.getElementById('sendTextBtn');

  await ensureAudioCtx('concierge');
  await ensureMicCapture();

  state.isSetupComplete = false;
  if (!isResume) {
    state.framesSentCount = 0;
    state.toolsRunCount = 0;
    document.getElementById('metricFrames').textContent = '0';
    document.getElementById('metricTools').textContent = '0';
  }

  const proactiveVideo = document.getElementById('proactiveVideoToggle').checked;
  const requireApproval = document.getElementById('approvalGateToggle').checked;
  const includeThoughts = document.getElementById('includeThoughtsToggle').checked;
  const googleSearch = document.getElementById('googleSearchToggle').checked;
  const contextCompression = document.getElementById('compressionToggle').checked;
  const sessionResumption = document.getElementById('resumptionToggle').checked;
  const languageCode = document.getElementById('accentLangSelect').value;
  const toolLatencyMs = document.getElementById('toolLatencySlider').value;

  const url = wsUrlFor('/ws/live', {
    model: 'gemini-4-live',
    thinkingLevel: state.thinkingLevel,
    includeThoughts,
    voiceName: state.selectedVoice,
    customVoiceId: state.customVoiceId,
    languageCode,
    proactiveVideo,
    strictEnglish: state.sidecarEnabled,
    googleSearch,
    contextCompression,
    sessionResumption,
    resumptionHandle: isResume ? state.resumptionHandle : '',
    requireApproval,
    toolLatencyMs,
    phase: state.activePhaseId,
    vadStartSensitivity: document.getElementById('vadStartSens').value,
    vadEndSensitivity: document.getElementById('vadEndSens').value,
    vadPrefixMs: document.getElementById('vadPrefixSlider').value,
    vadSilenceMs: document.getElementById('vadSilenceSlider').value
  });

  state.ws = new WebSocket(url);

  state.ws.onopen = () => {
    state.isConnected = true;
    btn.textContent = 'Stop Live Stream';
    btn.className = 'btn btn-danger';
    micBtn.disabled = false;
    sendTextBtn.disabled = false;
    document.getElementById('audioStateLabel').textContent = isResume
      ? 'Resuming session with saved handle...'
      : 'Connecting gemini-4-live (v1beta)...';
    document.getElementById('metricResume').textContent = sessionResumption ? 'Armed' : 'Off';
  };

  state.ws.onmessage = (evt) => {
    const data = JSON.parse(evt.data);

    if (data.type === 'error') {
      logTerminal('error', 'protocol', `<strong>[Error]</strong> ${escapeHtml(data.message)}`);
      document.getElementById('audioStateLabel').textContent = `Error: ${data.message}`;
      return;
    }

    if (data.type === 'session_init') {
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[Session Init · ${escapeHtml(data.apiVersion)}]</strong> <code>${escapeHtml(data.model)}</code> · <code>thinkingLevel=${escapeHtml(data.thinkingLevel)}</code> · voice=<code>${escapeHtml(data.effectiveVoice)}</code> (${escapeHtml(data.voiceKind)}) · proactiveVideo=<code>${data.proactiveVideo}</code> · SynthID=<code>true</code>` +
          `<details><summary>Inspect BidiGenerateContentSetup JSON</summary><pre>${escapeHtml(JSON.stringify(data.setupFrame, null, 2))}</pre></details>`
      );
      return;
    }

    if (data.type === 'gemini_setup_complete') {
      state.isSetupComplete = true;
      applyVideoSourceView();
      document.getElementById('audioStateLabel').textContent =
        'Listening — live video + 100ms PCM audio streaming';
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[setupComplete]</strong> Bidirectional stream live (<code>${escapeHtml(data.model)}</code>, <code>${escapeHtml(data.thinkingLevel)}</code>).`
      );

      if (proactiveVideo) {
        markTurnStart();
      }
      streamNextVideoFrame();
      if (state.videoStreamTimer) clearInterval(state.videoStreamTimer);
      state.videoStreamTimer = setInterval(streamNextVideoFrame, state.streamIntervalMs);

      if (state.sidecarEnabled) {
        startSidecarSession();
      }
      return;
    }

    if (data.type === 'session_resumption_update') {
      if (data.handle) state.resumptionHandle = data.handle;
      document.getElementById('metricResume').textContent = data.resumable ? 'Active' : 'Saved';
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[sessionResumptionUpdate]</strong> resumable=<code>${data.resumable}</code> · handle=<code>${escapeHtml((data.handle || '').slice(0, 18))}…</code>`
      );
      return;
    }

    if (data.type === 'go_away') {
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[goAway]</strong> Server closing soon (timeLeft=${escapeHtml(data.timeLeft || 'unknown')}). Auto-reconnecting with session handle...`
      );
      if (document.getElementById('resumptionToggle').checked && (data.resumptionHandle || state.resumptionHandle)) {
        state.resumptionHandle = data.resumptionHandle || state.resumptionHandle;
        state.pendingGoAwayReconnect = true;
        state.ws.close();
      }
      return;
    }

    if (data.type === 'context_update_sent') {
      const label = data.phase ? `${data.phase.step} · ${data.phase.label}` : 'Custom context';
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[contextUpdate]</strong> Hot-swapped to <strong>${escapeHtml(label)}</strong> without reconnecting (prefix cache invalidated).` +
          `<details><summary>Inspect BidiGenerateContentContextUpdate Frame</summary><pre>${escapeHtml(JSON.stringify(data.wireFrame, null, 2))}</pre></details>`
      );
      appendSystemTranscript(`Switched live workflow phase to ${label} via contextUpdate (no reconnect).`);
      return;
    }

    if (data.type === 'tool_call_cancellation') {
      hideApprovalCard();
      logTerminal(
        'tool',
        'tool',
        `<strong>[toolCallCancellation]</strong> Barge-in canceled in-flight call IDs: <code>${escapeHtml((data.ids || []).join(', '))}</code>.`
      );
      return;
    }

    if (data.type === 'tool_execution_suppressed') {
      logTerminal(
        'tool',
        'tool',
        `<strong>[Suppressed]</strong> Skipped stale <code>toolResponse</code> for <code>${escapeHtml(data.name)}</code> (${escapeHtml(data.reason)}).`
      );
      return;
    }

    if (data.type === 'tool_approval_required') {
      showApprovalCard(data);
      logTerminal(
        'tool',
        'tool',
        `<strong>[Approval Gate]</strong> Paused mutating tool <code>${escapeHtml(data.name)}</code> awaiting operator confirmation.`
      );
      return;
    }

    if (data.type === 'tool_execution_rejected') {
      hideApprovalCard();
      logTerminal(
        'error',
        'tool',
        `<strong>[Declined]</strong> Operator declined <code>${escapeHtml(data.name)}</code>; returned <code>DECLINED_BY_OPERATOR</code> to model.`
      );
      return;
    }

    if (data.type === 'tool_execution_start') {
      setInteractionStatus('IN_PROGRESS');
      logTerminal(
        'tool',
        'tool',
        `<strong>[Tool Call · NON_BLOCKING]</strong> <code>${escapeHtml(data.name)}(${escapeHtml(JSON.stringify(data.args))})</code>`
      );
      return;
    }

    if (data.type === 'tool_execution_complete') {
      state.toolsRunCount++;
      document.getElementById('metricTools').textContent = String(state.toolsRunCount);
      const sqlHtml = data.result?.sql_executed
        ? `<div class="log-sql">${escapeHtml(data.result.sql_executed)}</div>`
        : '';
      logTerminal(
        'db',
        'tool',
        `<strong>[DB Result · ${escapeHtml(data.result?.status || 'OK')}]</strong> <code>${escapeHtml(data.name)}</code> (${data.result?._execution_time_ms ?? 0}ms)${sqlHtml}` +
          `<details><summary>Inspect JSON Payload</summary><pre>${escapeHtml(JSON.stringify(data.result, null, 2))}</pre></details>`
      );
      updateResolutionCardsFromTool(data.name, data.result);
      return;
    }

    if (data.type === 'session_closed') {
      logTerminal(
        'protocol',
        'protocol',
        `<strong>[sessionClosed]</strong> code=<code>${data.code}</code> reason=<code>${escapeHtml(data.reason)}</code>`
      );
      return;
    }

    if (data.type === 'gemini_message') {
      if (data.interrupted) {
        flushPlaybackQueue('concierge');
        flushPlaybackQueue('sidecar');
        setInteractionStatus('INTERRUPTED');
        state.lastTranscriptRole = null;
        logTerminal('protocol', 'protocol', '<strong>[interrupted]</strong> User barge-in detected — flushed queued 24kHz audio playback.');
      }

      if (data.interactionStatus) {
        setInteractionStatus(data.interactionStatus);
        logTerminal(
          'protocol',
          'protocol',
          `<strong>[interactionStatus]</strong> <code>${escapeHtml(data.interactionStatus)}</code>`
        );
      }

      if (data.groundingMetadata) {
        renderGroundingChips(data.groundingMetadata);
      }

      const sc = data.message?.serverContent || data.message?.server_content;
      if (sc) {
        const parts = sc.modelTurn?.parts || sc.model_turn?.parts || [];
        for (const part of parts) {
          if (part.thought && part.text) {
            logTerminal('thought', 'thought', `<strong>[Thought]</strong> ${escapeHtml(part.text)}`);
          } else if (part.text && !part.inlineData && !part.inline_data) {
            logTerminal('thought', 'thought', `<strong>[Model Text]</strong> ${escapeHtml(part.text)}`);
          }
          const inline = part.inlineData || part.inline_data;
          if (inline?.data) {
            recordFirstAudioIfWaiting();
            playPcm24k(inline.data, 'concierge');
          }
        }

        const outTr = sc.outputTranscription || sc.output_transcription;
        if (outTr?.text) {
          appendStreamingTranscript('aria', outTr.text);
          if (data.interactionStatus === 'IN_PROGRESS') {
            logTerminal('tool', 'thought', `<strong>[Spoken Filler]</strong> "${escapeHtml(outTr.text)}"`);
          }
        }

        const inTr = sc.inputTranscription || sc.input_transcription;
        if (inTr?.text) {
          appendStreamingTranscript('user', inTr.text);
        }

        if (data.turnComplete) {
          state.lastTranscriptRole = null;
        }
      }
    }
  };

  state.ws.onclose = () => {
    const shouldResume = state.pendingGoAwayReconnect;
    state.pendingGoAwayReconnect = false;
    state.isConnected = false;
    state.isSetupComplete = false;
    if (state.videoStreamTimer) clearInterval(state.videoStreamTimer);
    hideApprovalCard();

    if (shouldResume) {
      setTimeout(() => openConciergeSession(true), 250);
      return;
    }

    stopSidecarSession();
    btn.textContent = 'Start Live Stream';
    btn.className = 'btn btn-primary';
    micBtn.disabled = true;
    sendTextBtn.disabled = true;
    applyVideoSourceView();
    setInteractionStatus('IDLE');
    document.getElementById('audioStateLabel').textContent =
      'Disconnected — click Start Live Stream to reconnect';
  };
}

// ---- Text Turn Submission (`realtimeInput.text`) ----
window.sendQuickTextPrompt = function sendQuickTextPrompt(event) {
  event.preventDefault();
  const input = document.getElementById('textPromptInput');
  const text = input.value.trim();
  if (!text || !state.isSetupComplete || state.ws?.readyState !== WebSocket.OPEN) return;
  input.value = '';
  sendTextTurnToAria(text);
};

function sendTextTurnToAria(text) {
  if (!state.isSetupComplete || state.ws?.readyState !== WebSocket.OPEN) return;
  markTurnStart();
  state.lastTranscriptRole = null;
  appendStreamingTranscript('user', text);
  state.lastTranscriptRole = null;
  state.ws.send(JSON.stringify({ realtimeInput: { text } }));
  logTerminal('protocol', 'protocol', `<strong>[realtimeInput.text]</strong> "${escapeHtml(text)}"`);
}

// ---- Approval Gate Controls ----
function showApprovalCard(data) {
  state.pendingApprovalCall = data;
  const a = data.args || {};
  document.getElementById('approvalCallId').textContent = `call_id: ${data.id || 'pending'}`;
  document.getElementById('approvalDetails').innerHTML = `
    <div><span>PNR</span><strong>${escapeHtml(a.pnr || 'LH8942X')}</strong></div>
    <div><span>Flight</span><strong>${escapeHtml(a.selected_flight_number || 'LH400')}</strong></div>
    <div><span>Seat</span><strong>${escapeHtml(a.assigned_seat || '04A')}</strong></div>
    <div><span>Package</span><strong>€245 + €45 + $350</strong></div>
  `;
  document.getElementById('approvalCard').classList.remove('hidden');
}

function hideApprovalCard() {
  state.pendingApprovalCall = null;
  document.getElementById('approvalCard').classList.add('hidden');
}

window.resolveApproval = function resolveApproval(approved) {
  if (!state.pendingApprovalCall || state.ws?.readyState !== WebSocket.OPEN) return;
  state.ws.send(
    JSON.stringify({
      type: 'tool_approval_decision',
      id: state.pendingApprovalCall.id,
      approved
    })
  );
  hideApprovalCard();
};

// ---- Glanceable Visual Cards (Search Live-inspired) ----
function updateResolutionCardsFromTool(name, res) {
  if (!res) return;

  if (name === 'scan_boarding_pass_and_bag_tag' && res.passenger) {
    document.getElementById('crmPassenger').textContent = res.passenger.name;
    document.getElementById('crmPnr').textContent = `${res.pnr} · ${res.disrupted_segment?.flight || ''}`;
    document.getElementById('crmBagTag').textContent = res.worldtracer_baggage?.bag_tag_number || '—';
    document.getElementById('crmBagLoc').textContent =
      res.worldtracer_baggage?.current_location?.slice(0, 38) || '—';
  }

  if (name === 'search_star_alliance_partner_flights' && Array.isArray(res.partner_options)) {
    const section = document.getElementById('flightsSection');
    const grid = document.getElementById('flightsGrid');
    grid.innerHTML = res.partner_options
      .map((f) => {
        const shortNum = (f.flight_number || '').split(' ')[0];
        const seats = (f.available_business_seats || [])
          .map((s) => {
            const seatCode = s.split(' ')[0];
            return `<button type="button" class="seat-chip" onclick="selectFlightSeat('${escapeHtml(shortNum)}', '${escapeHtml(f.window)}', '${escapeHtml(seatCode)}')">${escapeHtml(seatCode)}</button>`;
          })
          .join('');
        return `<div class="flight-card" data-flight="${escapeHtml(shortNum)}">
          <div class="flight-top">
            <span class="flight-num">${escapeHtml(shortNum)}</span>
            <span class="window-tag">${escapeHtml(f.window)}</span>
          </div>
          <div class="flight-op">${escapeHtml(f.operator)}</div>
          <div class="flight-times">${escapeHtml((f.departure || '').split(' ')[0])} → ${escapeHtml((f.arrival || '').split(' ')[0])} · ${f.seats_remaining} left</div>
          <div class="seat-chips">${seats}</div>
        </div>`;
      })
      .join('');
    section.classList.remove('hidden');
  }

  if (name === 'evaluate_eu261_and_vip_entitlement' && res.legal_and_policy_determination) {
    const det = res.legal_and_policy_determination;
    const art7El = document.getElementById('crmArt7');
    if (det.eu261_article_7_statutory_cash_eur_600?.eligible) {
      art7El.textContent = 'ELIGIBLE (€600 · MX12)';
      art7El.className = 'val-emerald';
    } else {
      art7El.textContent = 'EXEMPT (Art. 5(3) WX84)';
      art7El.className = 'val-crimson';
    }
    const care = det.eu261_article_9_right_to_care?.approved_reimbursements || {};
    document.getElementById('crmArt9').textContent = `APPROVED (€${care.hotel_folio_reimbursement_eur ?? 245} + €${care.meal_voucher_eur ?? 45})`;
    const vip = det.star_alliance_gold_1k_vip_override || {};
    document.getElementById('crmVip').textContent = `$${vip.goodwill_compensation_voucher_usd ?? 350} + ${(vip.goodwill_bonus_miles ?? 25000).toLocaleString()} mi`;
  }

  if (name === 'issue_rebooking_and_compensation_package' && res.rebooked_itinerary) {
    document.getElementById('crmRebooked').textContent = `${res.database_transaction_id} · ${res.rebooked_itinerary.flight_number}`;
    const chosen = (res.rebooked_itinerary.flight_number || '').split(' ')[0];
    document.querySelectorAll('.flight-card').forEach((card) => {
      card.classList.toggle('selected', card.dataset.flight === chosen);
    });
  }
}

window.selectFlightSeat = function selectFlightSeat(flightNum, windowName, seatCode) {
  const prompt = `Please book me on the ${windowName.toLowerCase()} departure, flight ${flightNum}, Business Class seat ${seatCode}, and confirm my priority bag transfer and Sheraton €245 hotel reimbursement.`;
  if (state.isSetupComplete) {
    sendTextTurnToAria(prompt);
  } else {
    document.getElementById('textPromptInput').value = prompt;
  }
};

function renderGroundingChips(meta) {
  const chunks = meta.groundingChunks || meta.grounding_chunks || [];
  const queries = meta.webSearchQueries || meta.web_search_queries || [];
  if (!chunks.length && !queries.length) return;

  const strip = document.getElementById('groundingStrip');
  const items = [];
  if (queries.length) {
    items.push(`<span class="control-label">Google Search Grounding:</span>`);
  }
  for (const ch of chunks.slice(0, 5)) {
    const web = ch.web;
    if (web?.uri) {
      items.push(
        `<a class="grounding-link" href="${escapeHtml(web.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(web.title || web.uri)}</a>`
      );
    }
  }
  if (items.length === 1 && queries.length) {
    items.push(`<code>${escapeHtml(queries.join(' · '))}</code>`);
  }
  strip.innerHTML = items.join('');
  strip.classList.remove('hidden');
}

// ---- Parallel Live Translation Sidecar (`/ws/translate?role=sidecar`) ----
window.onSidecarToggle = function onSidecarToggle(enabled) {
  state.sidecarEnabled = enabled;
  document.getElementById('sidecarChip').classList.toggle('active', enabled);
  document.getElementById('sidecarRibbon').classList.toggle('hidden', !enabled);
  const lang = document.getElementById('sidecarLangSelect').value;
  document.getElementById('sidecarLangLabel').textContent = findLanguageLabel(lang);

  if (enabled && state.isSetupComplete) {
    startSidecarSession();
  } else if (!enabled) {
    stopSidecarSession();
  }
};

window.onSidecarLangChange = function onSidecarLangChange() {
  const lang = document.getElementById('sidecarLangSelect').value;
  document.getElementById('sidecarLangLabel').textContent = findLanguageLabel(lang);
  if (state.sidecarEnabled && state.isSetupComplete) {
    stopSidecarSession();
    startSidecarSession();
  }
};

function startSidecarSession() {
  stopSidecarSession();
  const targetLanguageCode = document.getElementById('sidecarLangSelect').value;
  state.sidecarDownsampleBuf = [];
  state.sidecarCaptionText = '';
  document.getElementById('sidecarOffsetVal').textContent = '—';
  document.getElementById('sidecarStatusMeta').textContent = 'Connecting…';

  const url = wsUrlFor('/ws/translate', {
    role: 'sidecar',
    targetLanguageCode,
    echoTargetLanguage: 'false',
    voiceMode: 'instant',
    useGlossary: 'true'
  });

  state.sidecarWs = new WebSocket(url);
  state.sidecarWs.onmessage = (evt) => {
    const data = JSON.parse(evt.data);
    if (data.type === 'translate_setup_complete') {
      state.sidecarReady = true;
      document.getElementById('sidecarStatusMeta').textContent =
        'Live · Instant Voice Replication (mirrors Aria)';
      logTerminal(
        'translate',
        'translate',
        `<strong>[Sidecar Live]</strong> Streaming Aria's audio → <code>gemini-4-live-translate</code> (<code>${escapeHtml(targetLanguageCode)}</code>, instant voice replication).`
      );
    } else if (data.type === 'translate_message') {
      if (data.startOffsetMs !== null && data.startOffsetMs !== undefined) {
        document.getElementById('sidecarOffsetVal').textContent = `${data.startOffsetMs} ms`;
      }
      const sc = data.message?.serverContent || data.message?.server_content;
      const parts = sc?.modelTurn?.parts || sc?.model_turn?.parts || [];
      for (const p of parts) {
        const inline = p.inlineData || p.inline_data;
        if (inline?.data) {
          playPcm24k(inline.data, 'sidecar');
        }
      }
      const outTr = sc?.outputTranscription || sc?.output_transcription;
      if (outTr?.text) {
        state.sidecarCaptionText += outTr.text;
        document.getElementById('sidecarCaptionBox').textContent = state.sidecarCaptionText.trim();
      }
    } else if (data.type === 'error') {
      document.getElementById('sidecarStatusMeta').textContent = `Error: ${data.message}`;
      logTerminal('error', 'translate', `<strong>[Sidecar Error]</strong> ${escapeHtml(data.message)}`);
    }
  };
  state.sidecarWs.onclose = () => {
    state.sidecarReady = false;
    if (state.sidecarEnabled) {
      document.getElementById('sidecarStatusMeta').textContent = 'Standby · Instant Voice Replication';
    }
  };
}

function stopSidecarSession() {
  state.sidecarReady = false;
  state.sidecarDownsampleBuf = [];
  flushPlaybackQueue('sidecar');
  if (state.sidecarWs) {
    try {
      state.sidecarWs.close();
    } catch {
      // Ignore
    }
    state.sidecarWs = null;
  }
}

// ---- Dedicated Gate Interpreter Workspace (`/ws/translate?role=interpreter`) ----
function renderInterpreterLanguages(languages) {
  const quick = document.getElementById('interpQuickLangs');
  const featured = languages.filter((l) => l.featured).slice(0, 9);
  quick.innerHTML = featured
    .map(
      (l) =>
        `<button type="button" class="lang-pill ${l.code === state.interpTargetLang ? 'active' : ''}" data-lang="${escapeHtml(l.code)}" onclick="selectInterpreterLang('${escapeHtml(l.code)}')">${escapeHtml(l.name)}</button>`
    )
    .join('');
  populateInterpSelect(languages);
}

function populateInterpSelect(languages) {
  const sel = document.getElementById('interpTargetLang');
  sel.innerHTML = languages
    .map(
      (l) =>
        `<option value="${escapeHtml(l.code)}" ${l.code === state.interpTargetLang ? 'selected' : ''}>${escapeHtml(l.name)} — ${escapeHtml(l.native)} (${escapeHtml(l.code)})</option>`
    )
    .join('');
}

window.filterInterpreterLanguages = function filterInterpreterLanguages(query) {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? state.allLanguages.filter((l) =>
        `${l.name} ${l.native} ${l.code}`.toLowerCase().includes(q)
      )
    : state.allLanguages;
  populateInterpSelect(filtered);
  if (filtered.length > 0 && !filtered.some((l) => l.code === state.interpTargetLang)) {
    window.selectInterpreterLang(filtered[0].code);
  }
};

window.selectInterpreterLang = function selectInterpreterLang(code) {
  state.interpTargetLang = code;
  document.getElementById('interpTargetLang').value = code;
  window.onInterpLangSelect(code);
};

window.onInterpLangSelect = function onInterpLangSelect(code) {
  state.interpTargetLang = code;
  const label = findLanguageLabel(code);
  document.getElementById('interpLangCodeBadge').textContent = code;
  document.getElementById('interpOutLangHeading').textContent = label;
  document.querySelectorAll('#interpQuickLangs .lang-pill').forEach((el) => {
    el.classList.toggle('active', el.dataset.lang === code);
  });
};

window.onInterpVoiceModeChange = function onInterpVoiceModeChange(mode) {
  state.interpVoiceMode = mode;
  document.getElementById('interpPresetVoiceRow').classList.toggle('hidden', mode !== 'preset');
  document.getElementById('interpVoiceBadge').textContent =
    mode === 'preset' ? state.interpPresetVoice : 'Instant';
};

window.resetInterpreterGlossary = function resetInterpreterGlossary() {
  document.getElementById('interpGlossary').value = state.config?.defaultTranslationGlossary || '';
};

window.clearInterpreterFeeds = function clearInterpreterFeeds() {
  document.getElementById('interpSourceFeed').innerHTML = '';
  document.getElementById('interpTargetFeed').innerHTML = '';
  state.interpActiveSourceEl = null;
  state.interpActiveTargetEl = null;
};

window.toggleInterpreterSession = async function toggleInterpreterSession() {
  const btn = document.getElementById('interpStartBtn');
  if (state.interpConnected && state.interpWs) {
    flushPlaybackQueue('interp');
    state.interpWs.close();
    return;
  }

  await ensureAudioCtx('interp');
  await ensureMicCapture();

  state.interpChunksSent = 0;
  state.interpDroppedCount = 0;
  state.interpActiveSourceEl = null;
  state.interpActiveTargetEl = null;
  document.getElementById('interpChunks').textContent = '0';
  document.getElementById('interpDropped').textContent = '0';
  document.getElementById('interpOffset').textContent = '—';

  const glossaryEl = document.getElementById('interpGlossary');
  const defaultGlossary = state.config?.defaultTranslationGlossary || '';
  const isCustomGlossary = glossaryEl.value.trim() !== defaultGlossary.trim();

  const url = wsUrlFor('/ws/translate', {
    role: 'interpreter',
    targetLanguageCode: state.interpTargetLang,
    echoTargetLanguage: document.getElementById('echoTargetLangToggle').checked,
    voiceMode: state.interpVoiceMode,
    voiceName: state.interpVoiceMode === 'preset' ? state.interpPresetVoice : '',
    useGlossary: Boolean(glossaryEl.value.trim()),
    glossary: isCustomGlossary ? glossaryEl.value.trim() : ''
  });

  state.interpWs = new WebSocket(url);

  state.interpWs.onopen = () => {
    state.interpConnected = true;
    btn.textContent = 'Stop Live Interpreter';
    btn.className = 'btn btn-danger';
    document.getElementById('interpMuteBtn').disabled = false;
    document.getElementById('testDropGuardBtn').disabled = false;
    glossaryEl.disabled = true;
    document.getElementById('interpStatusLabel').textContent = 'Connecting gemini-4-live-translate (v1beta)...';
  };

  state.interpWs.onmessage = (evt) => {
    const data = JSON.parse(evt.data);
    if (data.type === 'translate_setup_complete') {
      state.interpReady = true;
      document.getElementById('interpStatusLabel').textContent =
        `Live → ${findLanguageLabel(data.targetLanguageCode)} (auto echo reduction active)`;
      document.getElementById('interpSourceFeed').innerHTML = '';
      document.getElementById('interpTargetFeed').innerHTML = '';
      return;
    }

    if (data.type === 'translate_frame_dropped') {
      state.interpDroppedCount = data.droppedFrameCount;
      document.getElementById('interpDropped').textContent = String(state.interpDroppedCount);
      appendInterpSystemNote('interpSourceFeed', `[Guard Dropped] ${data.reason}`);
      return;
    }

    if (data.type === 'translate_message') {
      if (data.startOffsetMs !== null && data.startOffsetMs !== undefined) {
        document.getElementById('interpOffset').textContent = `${data.startOffsetMs}ms`;
      }
      const sc = data.message?.serverContent || data.message?.server_content;
      const parts = sc?.modelTurn?.parts || sc?.model_turn?.parts || [];
      for (const p of parts) {
        const inline = p.inlineData || p.inline_data;
        if (inline?.data) {
          playPcm24k(inline.data, 'interp');
        }
      }
      const inTr = sc?.inputTranscription || sc?.input_transcription;
      if (inTr?.text) {
        appendInterpDelta('source', inTr.text);
      }
      const outTr = sc?.outputTranscription || sc?.output_transcription;
      if (outTr?.text) {
        appendInterpDelta('target', outTr.text);
      }
      if (sc?.turnComplete || sc?.turn_complete) {
        state.interpActiveSourceEl = null;
        state.interpActiveTargetEl = null;
      }
      return;
    }

    if (data.type === 'error') {
      document.getElementById('interpStatusLabel').textContent = `Error: ${data.message}`;
      appendInterpSystemNote('interpTargetFeed', `Error: ${data.message}`);
    }
  };

  state.interpWs.onclose = () => {
    state.interpConnected = false;
    state.interpReady = false;
    btn.textContent = 'Start Live Interpreter';
    btn.className = 'btn btn-primary';
    document.getElementById('interpMuteBtn').disabled = true;
    document.getElementById('testDropGuardBtn').disabled = true;
    glossaryEl.disabled = false;
    document.getElementById('interpStatusLabel').textContent =
      'Disconnected — select target language and click Start Live Interpreter';
  };
};

function appendInterpDelta(side, text) {
  const feedId = side === 'source' ? 'interpSourceFeed' : 'interpTargetFeed';
  const key = side === 'source' ? 'interpActiveSourceEl' : 'interpActiveTargetEl';
  const feed = document.getElementById(feedId);
  if (!state[key]) {
    const div = document.createElement('div');
    div.className = side === 'source' ? 't-msg user' : 't-msg aria';
    feed.appendChild(div);
    state[key] = div;
  }
  state[key].textContent += text;
  feed.scrollTop = feed.scrollHeight;
}

function appendInterpSystemNote(feedId, msg) {
  const feed = document.getElementById(feedId);
  const div = document.createElement('div');
  div.className = 't-msg system';
  div.textContent = msg;
  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
}

window.testTranslateNonAudioGuard = function testTranslateNonAudioGuard() {
  if (state.interpWs?.readyState === WebSocket.OPEN) {
    state.interpWs.send(
      JSON.stringify({
        realtimeInput: { video: { mimeType: 'image/jpeg', data: 'AAAA' } }
      })
    );
  }
};

// ---- Status Badge, Merged Transcript & Telemetry Terminal ----
function setInteractionStatus(status) {
  const badge = document.getElementById('interactionStatusBadge');
  if (status === 'IN_PROGRESS') {
    badge.className = 'state-pill state-progress';
    badge.textContent = 'IN_PROGRESS';
  } else if (status === 'INTERRUPTED') {
    badge.className = 'state-pill state-interrupted';
    badge.textContent = 'INTERRUPTED';
  } else {
    badge.className = 'state-pill state-idle';
    badge.textContent = 'IDLE';
  }
}

function appendStreamingTranscript(role, textDelta) {
  const box = document.getElementById('transcriptBox');
  if (state.lastTranscriptRole === role && state.lastTranscriptEl) {
    state.lastTranscriptEl.querySelector('.t-body').textContent += textDelta;
  } else {
    const div = document.createElement('div');
    div.className = `t-msg ${role}`;
    const label = role === 'user' ? 'Passenger' : 'Aria';
    div.innerHTML = `<span class="t-speaker">${label}</span><span class="t-body"></span>`;
    div.querySelector('.t-body').textContent = textDelta;
    box.appendChild(div);
    state.lastTranscriptRole = role;
    state.lastTranscriptEl = div;
  }
  box.scrollTop = box.scrollHeight;
}

function appendSystemTranscript(message) {
  const box = document.getElementById('transcriptBox');
  const div = document.createElement('div');
  div.className = 't-msg system';
  div.innerHTML = `<span class="t-speaker">System</span>${escapeHtml(message)}`;
  box.appendChild(div);
  state.lastTranscriptRole = null;
  state.lastTranscriptEl = null;
  box.scrollTop = box.scrollHeight;
}

function logTerminal(styleType, category, html) {
  const term = document.getElementById('thinkingTerminal');
  const div = document.createElement('div');
  div.className = `log-entry log-${styleType}`;
  div.dataset.cat = category;
  div.innerHTML = `<span class="log-time">[${nowStamp()}]</span>${html}`;
  if (state.logFilter !== 'all' && state.logFilter !== category) {
    div.classList.add('hidden');
  }
  term.appendChild(div);
  term.scrollTop = term.scrollHeight;
}

window.setLogFilter = function setLogFilter(cat, btnEl) {
  state.logFilter = cat;
  document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
  btnEl.classList.add('active');
  document.querySelectorAll('#thinkingTerminal .log-entry').forEach((entry) => {
    entry.classList.toggle('hidden', cat !== 'all' && entry.dataset.cat !== cat);
  });
};

window.clearTerminal = function clearTerminal() {
  document.getElementById('thinkingTerminal').innerHTML = '';
};

window.resetDemoPnr = async function resetDemoPnr() {
  try {
    const resp = await fetch('/api/reset-demo', { method: 'POST' });
    const data = await resp.json();
    document.getElementById('crmRebooked').textContent = '—';
    document.querySelectorAll('.flight-card').forEach((c) => c.classList.remove('selected'));
    logTerminal(
      'db',
      'tool',
      `<strong>[Demo Reset]</strong> Restored <code>${escapeHtml(data.pnr)}</code> back to <code>${escapeHtml(data.flight_status)}</code> in SQLite.`
    );
  } catch (err) {
    logTerminal('error', 'tool', `Reset failed: ${escapeHtml(err.message)}`);
  }
};
