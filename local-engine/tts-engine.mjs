
import { getGeminiApiKeyFor } from './secure-store.mjs';

// ============================================================
// ANIMACUAN TTS ENGINE 0.18.0
// Gemini TTS - PCM TO WAV
// ============================================================

const TTS_MODEL = 'gemini-3.8-flash-tts';

const TTS_API_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`;

const TTS_TIMEOUT = 180_000;
const MAX_TEXT_LENGTH = 30_000;
const MAX_TURNS = 80;
const MAX_STYLE_LENGTH = 1_000;
const MAX_AUDIO_BASE64_LENGTH = 30_000_000;

const DEFAULT_VOICE = 'Kore';

// Gemini TTS default audio format.
const DEFAULT_SAMPLE_RATE = 24_000;
const DEFAULT_CHANNELS = 1;
const DEFAULT_BITS_PER_SAMPLE = 16;

// ============================================================
// VALIDATION HELPERS
// ============================================================

function cleanText(value, maxLength = 5000) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function validateVoice(value) {
  const voice = cleanText(value, 100);

  if (!/^[a-zA-Z0-9_-]+$/.test(voice)) {
    throw new Error('Nama voice TTS tidak valid.');
  }

  return voice;
}

function validateLanguage(value) {
  const language = cleanText(value, 20);

  if (!language) return undefined;

  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(language)) {
    throw new Error('Kode bahasa TTS tidak valid.');
  }

  return language;
}

function validateStyle(value) {
  return cleanText(value, MAX_STYLE_LENGTH);
}

function validateScript(value) {
  const script = String(value ?? '').trim();

  if (!script) {
    throw new Error('Naskah VO tidak boleh kosong.');
  }

  if (script.length > MAX_TEXT_LENGTH) {
    throw new Error(
      `Naskah VO terlalu panjang. Batas ${MAX_TEXT_LENGTH} karakter per permintaan.`
    );
  }

  return script;
}

// ============================================================
// VOICE CONFIGURATION
// ============================================================

function buildVoiceConfig(voice) {
  return {
    prebuiltVoiceConfig: {
      voiceName: validateVoice(voice)
    }
  };
}

// ============================================================
// SPEECH CONFIGURATION
// ============================================================

function buildGenerationConfig(options) {
  const generationConfig = {
    responseModalities: ['AUDIO'],
    speechConfig: {}
  };

  const languageCode = validateLanguage(options.languageCode);

  if (languageCode) {
    generationConfig.speechConfig.languageCode = languageCode;
  }

  return generationConfig;
}

// ============================================================
// SINGLE SPEAKER REQUEST
// ============================================================

function buildSingleSpeakerRequest(options) {
  const script = validateScript(options.script);

  const voice = validateVoice(
    options.voice || DEFAULT_VOICE
  );

  const style = validateStyle(options.style);

  const generationConfig = buildGenerationConfig(options);

  generationConfig.speechConfig.voiceConfig =
    buildVoiceConfig(voice);

  const part = { text: script };

  if (style) {
    part.speechMetadata = { style };
  }

  return {
    contents: [{
      role: 'user',
      parts: [part]
    }],
    generationConfig
  };
}

// ============================================================
// MULTI SPEAKER REQUEST
// Native Gemini mode: exactly two speakers.
// ANIMACUAN multi-voice per-turn synthesis uses single mode.
// ============================================================

function buildMultiSpeakerRequest(options) {
  if (!Array.isArray(options.turns) || options.turns.length === 0) {
    throw new Error('Daftar dialog VO tidak boleh kosong.');
  }

  if (options.turns.length > MAX_TURNS) {
    throw new Error(
      `Jumlah dialog terlalu banyak. Maksimal ${MAX_TURNS} giliran per permintaan.`
    );
  }

  const speakers = options.speakers;

  if (
    !speakers ||
    typeof speakers !== 'object' ||
    Array.isArray(speakers)
  ) {
    throw new Error('Konfigurasi suara karakter tidak valid.');
  }

  const speakerNames = Object.keys(speakers);

  if (speakerNames.length !== 2) {
    throw new Error(
      'Mode Multi-Speaker asli Gemini memerlukan tepat dua pembicara. Gunakan sintesis per giliran untuk lebih dari dua pemeran.'
    );
  }

  const speakerVoiceConfigs = speakerNames.map(name => ({
    speaker: cleanText(name, 100),
    voiceConfig: buildVoiceConfig(speakers[name])
  }));

  const allowedSpeakers = new Set(speakerNames);

  let totalLength = 0;

  const parts = options.turns.map((turn, index) => {
    if (!turn || typeof turn !== 'object') {
      throw new Error(`Dialog nomor ${index + 1} tidak valid.`);
    }

    const speaker = cleanText(turn.speaker, 100);

    if (!allowedSpeakers.has(speaker)) {
      throw new Error(
        `Pembicara "${speaker}" pada dialog nomor ${index + 1} belum memiliki konfigurasi voice.`
      );
    }

    const text = String(turn.text ?? '').trim();

    if (!text) {
      throw new Error(
        `Teks dialog nomor ${index + 1} kosong.`
      );
    }

    totalLength += text.length;

    if (totalLength > MAX_TEXT_LENGTH) {
      throw new Error(
        `Total teks dialog terlalu panjang. Batas ${MAX_TEXT_LENGTH} karakter per permintaan.`
      );
    }

    const part = { text };

    const style = validateStyle(turn.style || '');

    part.speechMetadata = {
      speaker,
      ...(style ? { style } : {})
    };

    return part;
  });

  const generationConfig = buildGenerationConfig(options);

  generationConfig.speechConfig.multiSpeakerVoiceConfig = {
    speakerVoiceConfigs
  };

  return {
    contents: [{
      role: 'user',
      parts
    }],
    generationConfig
  };
}

// ============================================================
// AUDIO FORMAT HELPERS
// ============================================================

function readMimeParameter(mimeType, parameterNames) {
  for (const name of parameterNames) {
    const expression = new RegExp(
      `(?:^|;)\\s*${name}\\s*=\\s*"?([^;"\\s]+)`,
      'i'
    );

    const match = mimeType.match(expression);

    if (match) {
      const value = Number(match[1]);

      if (Number.isFinite(value) && value > 0) {
        return value;
      }
    }
  }

  return undefined;
}

function isWavBuffer(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.length >= 44 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE'
  );
}

function createWavBuffer(
  pcmBuffer,
  sampleRate = DEFAULT_SAMPLE_RATE,
  channels = DEFAULT_CHANNELS,
  bitsPerSample = DEFAULT_BITS_PER_SAMPLE
) {
  if (!Buffer.isBuffer(pcmBuffer) || pcmBuffer.length === 0) {
    throw new Error('Data PCM kosong atau tidak valid.');
  }

  if (
    !Number.isInteger(sampleRate) ||
    sampleRate < 8_000 ||
    sampleRate > 192_000
  ) {
    throw new Error('Sample rate audio PCM tidak valid.');
  }

  if (
    !Number.isInteger(channels) ||
    channels < 1 ||
    channels > 8
  ) {
    throw new Error('Jumlah channel audio PCM tidak valid.');
  }

  if (![16].includes(bitsPerSample)) {
    throw new Error(
      `Bit depth PCM ${bitsPerSample} belum didukung. ANIMACUAN memerlukan PCM 16-bit.`
    );
  }

  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;

  if (pcmBuffer.length % blockAlign !== 0) {
    throw new Error(
      'Ukuran data PCM tidak sesuai dengan jumlah channel dan bit depth.'
    );
  }

  const header = Buffer.alloc(44);

  // RIFF header
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8, 4, 'ascii');

  // fmt chunk
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);

  // data chunk
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function normalizeGeminiAudio(audioBase64, mimeType) {
  if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
    throw new Error('Data audio Gemini kosong.');
  }

  if (audioBase64.length > MAX_AUDIO_BASE64_LENGTH) {
    throw new Error(
      'Ukuran audio melebihi batas respons ANIMACUAN.'
    );
  }

  const normalizedMimeType = String(
    mimeType || 'audio/pcm'
  ).trim();

  if (!normalizedMimeType.toLowerCase().startsWith('audio/')) {
    throw new Error('Format hasil Gemini bukan data audio.');
  }

  const audioBuffer = Buffer.from(audioBase64, 'base64');

  if (!audioBuffer.length) {
    throw new Error('Data audio Gemini tidak dapat didekode.');
  }

  // If Gemini already returns WAV, preserve it.
  if (/audio\/(?:wav|wave|x-wav)/i.test(normalizedMimeType)) {
    if (!isWavBuffer(audioBuffer)) {
      throw new Error(
        'Gemini menyatakan format WAV, tetapi header audio tidak valid.'
      );
    }

    return {
      audioBase64: audioBuffer.toString('base64'),
      mimeType: 'audio/wav',
      sourceMimeType: normalizedMimeType,
      format: 'wav'
    };
  }

  // Gemini raw PCM output.
  const sampleRate =
    readMimeParameter(normalizedMimeType, [
      'rate',
      'samplerate',
      'sample-rate'
    ]) || DEFAULT_SAMPLE_RATE;

  const channels =
    readMimeParameter(normalizedMimeType, [
      'channels',
      'channel'
    ]) || DEFAULT_CHANNELS;

  const bitsPerSample =
    readMimeParameter(normalizedMimeType, [
      'bits',
      'bitspersample',
      'bit-depth'
    ]) || DEFAULT_BITS_PER_SAMPLE;

  const wavBuffer = createWavBuffer(
    audioBuffer,
    sampleRate,
    channels,
    bitsPerSample
  );

  const wavBase64 = wavBuffer.toString('base64');

  if (wavBase64.length > MAX_AUDIO_BASE64_LENGTH) {
    throw new Error(
      'Ukuran audio WAV hasil konversi melebihi batas ANIMACUAN.'
    );
  }

  return {
    audioBase64: wavBase64,
    mimeType: 'audio/wav',
    sourceMimeType: normalizedMimeType,
    format: 'wav',
    sampleRate,
    channels,
    bitsPerSample
  };
}

// ============================================================
// GEMINI TTS API
// ============================================================

async function requestGeminiTTS(requestBody) {
  const startedAt = Date.now();

  const apiKey = await getGeminiApiKeyFor('tts');

  if (!apiKey) {
    throw new Error(
      'API Key Gemini belum tersimpan. Simpan API Key terlebih dahulu.'
    );
  }

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    TTS_TIMEOUT
  );

  try {
    const response = await fetch(TTS_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });

    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error(
        'Respons Gemini TTS tidak dapat dibaca.'
      );
    }

    if (!response.ok) {
      const message = data?.error?.message ||
        `Gemini TTS API error: ${response.status}`;

      throw new Error(message);
    }

    const candidate = data?.candidates?.[0];

    const audioPart = candidate?.content?.parts?.find(
      part =>
        typeof part?.inlineData?.data === 'string' &&
        part.inlineData.data.length > 0
    );

    if (!audioPart) {
      const reason = candidate?.finishReason;

      const blockReason = data?.promptFeedback?.blockReason;

      if (blockReason) {
        throw new Error(
          `Permintaan audio diblokir oleh Gemini. Alasan: ${blockReason}`
        );
      }

      throw new Error(
        reason
          ? `Gemini TTS tidak menghasilkan audio. Status: ${reason}`
          : 'Gemini TTS tidak mengembalikan data audio.'
      );
    }

    const rawAudioBase64 = audioPart.inlineData.data;

    const sourceMimeType =
      audioPart.inlineData.mimeType || 'audio/pcm';

    const normalizedAudio = normalizeGeminiAudio(
      rawAudioBase64,
      sourceMimeType
    );

    console.log(
      `[ANIMACUAN TTS] ${TTS_MODEL}: ${Date.now() - startedAt} ms`
    );

    console.log('[ANIMACUAN TTS AUDIO]', {
      sourceMimeType: normalizedAudio.sourceMimeType,
      outputMimeType: normalizedAudio.mimeType,
      format: normalizedAudio.format,
      sampleRate: normalizedAudio.sampleRate ?? null,
      channels: normalizedAudio.channels ?? null,
      bitsPerSample: normalizedAudio.bitsPerSample ?? null
    });

    const usage = data?.usageMetadata || {};

    console.log('[ANIMACUAN TTS USAGE]', {
      model: TTS_MODEL,
      promptTokens: usage.promptTokenCount ?? null,
      outputTokens: usage.candidatesTokenCount ?? null,
      totalTokens: usage.totalTokenCount ?? null,
      finishReason: candidate?.finishReason ?? null
    });

    return {
      audioBase64: normalizedAudio.audioBase64,
      mimeType: normalizedAudio.mimeType,
      sourceMimeType: normalizedAudio.sourceMimeType,
      audioFormat: normalizedAudio.format,
      model: TTS_MODEL,
      usage: {
        promptTokens: usage.promptTokenCount ?? null,
        outputTokens: usage.candidatesTokenCount ?? null,
        totalTokens: usage.totalTokenCount ?? null
      },
      durationMs: Date.now() - startedAt
    };

  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Pembuatan audio melewati batas waktu. Coba gunakan teks yang lebih pendek.'
      );
    }

    console.error(
      `[ANIMACUAN TTS] Gagal setelah ${Date.now() - startedAt} ms:`,
      error.message
    );

    throw error;

  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// PUBLIC API
// ============================================================

export async function generateSpeech(options = {}) {
  const mode = cleanText(
    options.mode || 'single',
    20
  ).toLowerCase();

  let requestBody;

  if (mode === 'single') {
    requestBody = buildSingleSpeakerRequest(options);

  } else if (mode === 'multi') {
    requestBody = buildMultiSpeakerRequest(options);

  } else {
    throw new Error(
      'Mode TTS tidak dikenal. Gunakan single atau multi.'
    );
  }

  const result = await requestGeminiTTS(requestBody);

  return {
    success: true,
    mode,
    ...result
  };
}

// ============================================================
// ENGINE INFORMATION
// ============================================================

export function getTTSEngineInfo() {
  return {
    available: true,
    provider: 'gemini',
    model: TTS_MODEL,
    output: 'WAV PCM 16-bit',
    sourceAudioConversion: true,
    modes: ['single', 'multi'],
    multiSpeakerLimit: 2,
    maxTurns: MAX_TURNS,
    maxTextLength: MAX_TEXT_LENGTH
  };
}
