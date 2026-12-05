/**
 * Gemini 4 Live & Gemini 4 Live Translate — Bidirectional WebSocket (`v1beta`)
 * Setup Frame Builders, Mid-Session `contextUpdate` Wrapper & Validators.
 *
 * Wire shapes match `@google/genai@3.7.0` (`BidiGenerateContent` `v1beta`):
 * - `gemini-4-live`: Unified endpoint; `thinkingConfig.thinkingLevel` switches between
 *   fast default mode (`MINIMAL` / omitted) and background reasoning (`LOW` | `MEDIUM` | `HIGH`).
 *   `thinkingBudget` and `XHIGH` are NOT supported.
 *   `proactiveAudio` is permanently enabled (never pass `proactiveAudio: false`).
 *   `enableAffectiveDialog` is NOT supported (always omitted).
 *   `proactivity: { proactiveVideo: true }` opts in to unprompted vision responses (max 1 FPS).
 *   `contextUpdate.tools` is wrapped as `{ tools: Tool[] }` (presence wrapper per protobuf schema).
 * - `gemini-4-live-translate`: Audio-only continuous speech-to-speech interpreter across 70+ languages.
 *   Uses `generationConfig.translationConfig` (`targetLanguageCode`, `echoTargetLanguage`).
 *   Omitting `speechConfig` enables default instant voice replication.
 *   Custom replicated voices (`voice_...`, `voicekey_...`) are rejected with `400 INVALID_ARGUMENT`.
 *   Tools, `thinkingConfig`, `proactivity`, video frames, text input, and `contextUpdate` are forbidden.
 */

export const VALID_THINKING_LEVELS = new Set(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);
export const DEEP_THINKING_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH']);
export const VALID_START_SENSITIVITIES = new Set([
  'START_SENSITIVITY_HIGH',
  'START_SENSITIVITY_LOW'
]);
export const VALID_END_SENSITIVITIES = new Set([
  'END_SENSITIVITY_HIGH',
  'END_SENSITIVITY_LOW'
]);

export function isCustomReplicatedVoice(voiceId = '') {
  const trimmed = String(voiceId || '').trim();
  return trimmed.startsWith('voice_') || trimmed.startsWith('voicekey_');
}

export function normalizeModelResource(modelName) {
  const clean = String(modelName || '').trim();
  return clean.startsWith('models/') ? clean : `models/${clean}`;
}

export function validateThinkingLevel(rawLevel = 'HIGH') {
  const upper = String(rawLevel || 'HIGH').trim().toUpperCase();
  if (upper === 'XHIGH') {
    throw new Error(
      'thinkingLevel "XHIGH" is not supported on gemini-4-live. Use MINIMAL, LOW, MEDIUM, or HIGH.'
    );
  }
  if (!VALID_THINKING_LEVELS.has(upper)) {
    throw new Error(
      `Invalid thinkingLevel "${rawLevel}". Supported values on gemini-4-live: MINIMAL, LOW, MEDIUM, HIGH.`
    );
  }
  return upper;
}

export function buildVoiceConfigForLive(voiceName = 'Fola', customVoiceId = '') {
  const custom = String(customVoiceId || '').trim();
  const candidate = custom || String(voiceName || 'Fola').trim() || 'Fola';

  if (isCustomReplicatedVoice(candidate)) {
    // Tier-3 stored replicated voice (`voice_...`) or 7-day stateless key (`voicekey_...`)
    return {
      voiceConfig: {
        voice: candidate
      },
      voiceKind: candidate.startsWith('voicekey_') ? 'replicated_stateless' : 'replicated_stored',
      effectiveVoice: candidate
    };
  }

  return {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: candidate
      }
    },
    voiceKind: 'prebuilt',
    effectiveVoice: candidate
  };
}

export function buildGemini4LiveSetup({
  model = 'gemini-4-live',
  thinkingLevel = 'HIGH',
  includeThoughts = true,
  voiceName = 'Fola',
  customVoiceId = '',
  languageCode = '',
  proactiveVideo = false,
  systemInstruction,
  tools = [],
  vad = null,
  enableContextCompression = true,
  compressionTriggerTokens = '25000',
  compressionTargetTokens = '8000',
  enableSessionResumption = true,
  resumptionHandle = ''
} = {}) {
  const normalizedLevel = validateThinkingLevel(thinkingLevel);
  const isDeepThinking = DEEP_THINKING_LEVELS.has(normalizedLevel);

  const { voiceConfig, voiceKind, effectiveVoice } = buildVoiceConfigForLive(
    voiceName,
    customVoiceId
  );

  const speechConfig = { voiceConfig };
  const cleanLang = String(languageCode || '').trim();
  if (cleanLang) {
    speechConfig.languageCode = cleanLang;
  }

  const generationConfig = {
    responseModalities: ['AUDIO'],
    speechConfig
  };

  if (isDeepThinking) {
    generationConfig.thinkingConfig = {
      thinkingLevel: normalizedLevel,
      ...(includeThoughts ? { includeThoughts: true } : {})
    };
  } else {
    generationConfig.thinkingConfig = {
      thinkingLevel: 'MINIMAL'
    };
  }

  const setup = {
    model: normalizeModelResource(model),
    generationConfig,
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {}
  };

  if (Array.isArray(tools) && tools.length > 0) {
    setup.tools = tools;
  }

  // Proactive Audio is permanently enabled on gemini-4-live; never pass `proactiveAudio: false`.
  if (proactiveVideo) {
    setup.proactivity = {
      proactiveVideo: true
    };
  }

  // Configure automatic telephony VAD & turn coverage (required for continuous video/proactive video)
  const realtimeInputConfig = {
    turnCoverage: 'TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO',
    activityHandling: 'START_OF_ACTIVITY_INTERRUPTS'
  };

  if (vad && typeof vad === 'object') {
    const aad = {};
    if (VALID_START_SENSITIVITIES.has(vad.startOfSpeechSensitivity)) {
      aad.startOfSpeechSensitivity = vad.startOfSpeechSensitivity;
    }
    if (VALID_END_SENSITIVITIES.has(vad.endOfSpeechSensitivity)) {
      aad.endOfSpeechSensitivity = vad.endOfSpeechSensitivity;
    }
    const prefixMs = Number(vad.prefixPaddingMs);
    if (Number.isFinite(prefixMs) && prefixMs >= 0 && prefixMs <= 2000) {
      aad.prefixPaddingMs = Math.round(prefixMs);
    }
    const silenceMs = Number(vad.silenceDurationMs);
    if (Number.isFinite(silenceMs) && silenceMs >= 200 && silenceMs <= 5000) {
      aad.silenceDurationMs = Math.round(silenceMs);
    }
    if (Object.keys(aad).length > 0) {
      realtimeInputConfig.automaticActivityDetection = aad;
    }
  }
  setup.realtimeInputConfig = realtimeInputConfig;

  if (enableContextCompression) {
    setup.contextWindowCompression = {
      triggerTokens: String(compressionTriggerTokens),
      slidingWindow: {
        targetTokens: String(compressionTargetTokens)
      }
    };
  }

  if (enableSessionResumption) {
    const handle = String(resumptionHandle || '').trim();
    setup.sessionResumption = handle ? { handle } : {};
  }

  return {
    setupFrame: { setup },
    meta: {
      model,
      thinkingLevel: normalizedLevel,
      mode: isDeepThinking ? 'background_reasoning' : 'fast_default',
      includeThoughts: isDeepThinking && Boolean(includeThoughts),
      proactiveVideo: Boolean(proactiveVideo),
      voiceKind,
      effectiveVoice,
      languageCode: cleanLang || 'auto',
      enableContextCompression: Boolean(enableContextCompression),
      enableSessionResumption: Boolean(enableSessionResumption)
    }
  };
}

/**
 * Builds the simplified `setup` frame for `gemini-4-live-translate`.
 * Enforces API constraints: no tools, no thinkingConfig, no proactivity,
 * and rejects custom replicated voices (`voice_...` / `voicekey_...`).
 */
export function buildLiveTranslateSetup({
  model = 'gemini-4-live-translate',
  targetLanguageCode = 'de',
  echoTargetLanguage = false,
  voiceMode = 'instant',
  presetVoiceName = '',
  systemInstruction = ''
} = {}) {
  const cleanTarget = String(targetLanguageCode || 'en').trim();
  if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(cleanTarget)) {
    throw new Error(`Invalid BCP-47 targetLanguageCode "${targetLanguageCode}".`);
  }

  const generationConfig = {
    responseModalities: ['AUDIO'],
    translationConfig: {
      targetLanguageCode: cleanTarget,
      echoTargetLanguage: Boolean(echoTargetLanguage)
    }
  };

  let effectiveVoice = 'instant_replication';
  if (voiceMode === 'preset' && String(presetVoiceName || '').trim()) {
    const cleanVoice = String(presetVoiceName).trim();
    if (isCustomReplicatedVoice(cleanVoice)) {
      throw new Error(
        `Custom replicated voice "${cleanVoice}" is not supported on gemini-4-live-translate (returns 400 INVALID_ARGUMENT). Choose a prebuilt voice or use instant voice replication.`
      );
    }
    generationConfig.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: cleanVoice
        }
      }
    };
    effectiveVoice = cleanVoice;
  }

  const setup = {
    model: normalizeModelResource(model),
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    generationConfig
  };

  const cleanGlossary = String(systemInstruction || '').trim();
  if (cleanGlossary) {
    setup.systemInstruction = {
      parts: [{ text: cleanGlossary }]
    };
  }

  return {
    setupFrame: { setup },
    meta: {
      model,
      targetLanguageCode: cleanTarget,
      echoTargetLanguage: Boolean(echoTargetLanguage),
      voiceMode: effectiveVoice === 'instant_replication' ? 'instant' : 'preset',
      effectiveVoice,
      hasGlossary: Boolean(cleanGlossary)
    }
  };
}

/**
 * Builds a `BidiGenerateContentContextUpdate` client frame for `gemini-4-live`.
 * Per `@google/genai@3.7.0` (`liveClientContextUpdateToolsToMldev`), `tools` MUST be
 * wrapped in `{ tools: Tool[] }` so the server can distinguish "omit tools" from "clear all tools".
 */
export function buildContextUpdateFrame({ systemInstruction, tools } = {}) {
  const contextUpdate = {};

  if (typeof systemInstruction === 'string' && systemInstruction.trim().length > 0) {
    contextUpdate.systemInstruction = {
      parts: [{ text: systemInstruction }]
    };
  } else if (systemInstruction && Array.isArray(systemInstruction.parts)) {
    contextUpdate.systemInstruction = systemInstruction;
  }

  if (Array.isArray(tools)) {
    contextUpdate.tools = { tools };
  }

  if (Object.keys(contextUpdate).length === 0) {
    throw new Error('contextUpdate must specify systemInstruction, tools, or both.');
  }

  return { contextUpdate };
}

/**
 * Validates client frames sent to `/ws/translate`.
 * `gemini-4-live-translate` is strictly audio-only — drop video, text, clientContent,
 * toolResponse, and mid-session contextUpdate frames so upstream sessions never error out.
 */
export function validateTranslateClientFrame(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return { allowed: false, reason: 'Frame must be a JSON object.' };
  }
  if (parsed.contextUpdate || parsed.context_update) {
    return {
      allowed: false,
      reason: 'gemini-4-live-translate does not support mid-session contextUpdate.'
    };
  }
  if (parsed.clientContent || parsed.client_content) {
    return {
      allowed: false,
      reason: 'gemini-4-live-translate does not support clientContent or text input.'
    };
  }
  if (parsed.toolResponse || parsed.tool_response) {
    return {
      allowed: false,
      reason: 'gemini-4-live-translate does not support tools or toolResponse.'
    };
  }
  const rt = parsed.realtimeInput || parsed.realtime_input;
  if (rt) {
    if (rt.video) {
      return {
        allowed: false,
        reason: 'gemini-4-live-translate is audio-only; video frames are dropped.'
      };
    }
    if (rt.text) {
      return {
        allowed: false,
        reason: 'gemini-4-live-translate is audio-only; text input is not supported.'
      };
    }
    if (rt.audio || rt.audioStreamEnd || rt.audio_stream_end) {
      return { allowed: true };
    }
  }
  return {
    allowed: false,
    reason: 'Only realtimeInput.audio (16kHz PCM) and audioStreamEnd frames are supported on /ws/translate.'
  };
}
