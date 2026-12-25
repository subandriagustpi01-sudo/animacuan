
import http from 'node:http';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import pathModule from 'node:path';

import {
  createProject,
  listProjects,
  getProject,
  saveProject,
  deleteProject,
  saveProjectAsset,
  getProjectAsset,
  deleteProjectAsset
} from './projects-store.mjs';

import {
  saveApiKey,
  getApiKey,
  deleteApiKey,
  listGeminiAccounts,
  saveGeminiAccount,
  setActiveGeminiAccount,
  getGeminiApiKeyFor,
  deleteGeminiAccount
} from './secure-store.mjs';

import {
  getOrCreate,
  getCacheStats,
  clearCache
} from './smart-cache.mjs';

import {
  analyzeScript,
  splitScriptIntoScenes
} from './local-story-engine.mjs';

import {
  generateSpeech,
  getTTSEngineInfo
} from './tts-engine.mjs';

import {
  createSeries,
  listSeries,
  getSeries,
  updateSeries,
  getVoiceProfile,
  saveVoiceProfile,
  saveEpisode,
  getEpisode
} from './series-store.mjs';

// ============================================================
// ANIMACUAN LOCAL ENGINE 0.18.3
// ============================================================

const HOST = '127.0.0.1';
const PORT = 8765;

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const VERSION = '0.18.9';
const EXTENSION_ID = 'iheagobdobifmmhnkidfhhpcelaegebm';

const MAX_BODY = 500_000;
const MAX_PROJECT_BODY = 20_000_000;
const MAX_PROJECT_ASSET_BODY = 40_000_000;
const MAX_SCRIPT_LENGTH = 120_000;
const MAX_DIRECTION_LENGTH = 5_000;
const MAX_CHARACTER_GUIDE_LENGTH = 30_000;
const MAX_VOICE_STYLE_LENGTH = 10_000;
const AI_TIMEOUT = 180_000;

const VALID_PROVIDERS = ['gemini'];

const VALID_DURATIONS = [
  60, 90, 120, 180, 300, 480, 600, 900, 1200, 1800
];

const GENRES = [
  'Drama keluarga', 'Horor', 'Misteri / Thriller',
  'Kisah nyata', 'Sejarah', 'Romansa', 'Komedi',
  'Inspiratif', 'Petualangan', 'Fantasi', 'Tips dan Trik'
];

const STORYTELLING_STYLES = [
  'auto', 'emotional', 'dramatic', 'natural',
  'mystery', 'comedy', 'inspirational'
];

const MAX_SYNOPSIS_WORDS = 30;
const IDEA_REPAIR_ATTEMPTS = 1;

// ============================================================
// HTTP HELPERS
// ============================================================

function send(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;

  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });

  res.end(JSON.stringify(payload));
}

function jsonResponse(res, status, data = {}) {
  send(res, status, {
    ok: status >= 200 && status < 300,
    ...data
  });
}

function handleError(res, error, status = 400) {
  console.error('[ANIMACUAN ERROR]', error);

  jsonResponse(res, status, {
    message: error?.message ||
      'Terjadi kesalahan pada ANIMACUAN Local Bridge.'
  });
}

function readBody(req, maxBytes = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let body = '';
    let rejected = false;

    req.on('data', chunk => {
      if (rejected) return;

      body += chunk;

      if (body.length > maxBytes) {
        rejected = true;
        reject(new Error('Ukuran request terlalu besar.'));
        req.destroy();
      }
    });

    req.on('end', () => {
      if (rejected) return;

      if (!body.trim()) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Format JSON tidak valid.'));
      }
    });

    req.on('error', error => {
      if (!rejected) reject(error);
    });
  });
}

function getText(value, maxLength = 5000) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function getScript(body) {
  const original = String(body?.script || '');
  const script = getText(original, MAX_SCRIPT_LENGTH);

  if (!script) throw new Error('Naskah tidak boleh kosong.');

  if (original.length > MAX_SCRIPT_LENGTH) {
    throw new Error('Naskah terlalu panjang.');
  }

  return script;
}

function getNumber(value, fallback, min, max) {
  const number = Number(value);

  if (!Number.isFinite(number)) return fallback;

  return Math.min(max, Math.max(min, number));
}

function getDuration(value, fallback = 180) {
  const duration = Number(value);

  return VALID_DURATIONS.includes(duration)
    ? duration
    : fallback;
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function isAllowedRequest(req) {
  const origin = req.headers.origin;

  if (!origin) return true;

  return (
    origin === `chrome-extension://${EXTENSION_ID}` ||
    origin.startsWith('http://127.0.0.1:') ||
    origin.startsWith('http://localhost:')
  );
}

// ============================================================
// AI PROVIDER
// ============================================================

function getProvider(body = {}) {
  const provider = getText(body.provider, 30).toLowerCase();

  if (!provider) return 'gemini';

  if (provider === 'chatgpt') {
    throw new Error(
      'ChatGPT Web tidak diproses melalui Local Engine. Gunakan jalur ChatGPT Web pada ANIMACUAN.'
    );
  }

  if (!VALID_PROVIDERS.includes(provider)) {
    throw new Error(
      'Provider AI tidak dikenal. Local Engine hanya mendukung Gemini.'
    );
  }

  return 'gemini';
}

function providerName() {
  return 'Gemini';
}

function getThinkingMode(model) {
  if (model === 'gemini-3.8-flash') {
    return 'LOW';
  }

  return 'DEFAULT';
}

// ============================================================
// GEMINI API
// ============================================================

function isRetryableGeminiError(error) {
  const status = Number(error?.status || 0);
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;

  const code = String(error?.code || error?.cause?.code || '').toUpperCase();
  const message = String(error?.message || '').toLowerCase();

  if (error?.name === 'TypeError' && /fetch failed|network|connect/i.test(message)) return true;

  if (['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return true;
  }

  return /\b(unavailable|resource_exhausted|internal|deadline_exceeded|temporarily unavailable|high demand|overloaded|connection reset|network error)\b/i.test(message);
}

function waitForGeminiRetry(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function callGemini(prompt, options = {}) {
  const startedAt = Date.now();
  const apiKey = await getGeminiApiKeyFor('text');

  if (!apiKey) {
    throw new Error(
      'API Key Gemini belum tersedia. Simpan API Key Gemini terlebih dahulu.'
    );
  }

  const model = options.model || GEMINI_MODEL;
  const totalTimeout = options.timeout || AI_TIMEOUT;
  const maxAttempts = 3;
  const generationConfig = {
    maxOutputTokens: options.maxOutputTokens ?? 8192,
    responseMimeType: options.responseMimeType || 'application/json'
  };

  if (options.thinkingLevel) {
    generationConfig.thinkingConfig = {
      thinkingLevel: options.thinkingLevel
    };
  }

  const requestBody = {
    contents: [{
      role: 'user',
      parts: [{ text: prompt }]
    }],
    generationConfig
  };

  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const elapsed = Date.now() - startedAt;
    const remaining = totalTimeout - elapsed;

    if (remaining <= 0) {
      throw new Error(
        'Batas waktu total permintaan Gemini habis setelah beberapa percobaan. Silakan coba kembali.'
      );
    }

    const controller = new AbortController();
    const attemptTimeout = Math.min(remaining, Math.max(45000, Math.floor(totalTimeout * 0.65)));
    const timer = setTimeout(() => controller.abort(), attemptTimeout);

    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal
        }
      );

      let data;
      try {
        data = await response.json();
      } catch {
        const parseError = new Error('Respons Gemini tidak dapat dibaca.');
        parseError.status = response.status;
        throw parseError;
      }

      if (!response.ok) {
        const apiError = new Error(
          data?.error?.message || `Gemini API error: ${response.status}`
        );
        apiError.status = response.status;
        apiError.code = data?.error?.status || data?.error?.code;
        throw apiError;
      }

      const candidate = data?.candidates?.[0];
      const result = candidate?.content?.parts
        ?.map(part => part.text || '')
        .join('')
        .trim();

      if (!result) {
        throw new Error(
          candidate?.finishReason
            ? `Gemini tidak menghasilkan teks. Status: ${candidate.finishReason}`
            : 'Gemini tidak menghasilkan teks.'
        );
      }

      const usage = data?.usageMetadata || {};
      console.log(
        `[ANIMACUAN TIMING] Gemini ${model}: ${Date.now() - startedAt} ms (percobaan ${attempt}/${maxAttempts})`
      );
      console.log('[ANIMACUAN TOKENS]', {
        model,
        promptTokens: usage.promptTokenCount ?? null,
        outputTokens: usage.candidatesTokenCount ?? null,
        thinkingTokens: usage.thoughtsTokenCount ?? null,
        totalTokens: usage.totalTokenCount ?? null,
        finishReason: candidate?.finishReason ?? null
      });

      return result;

    } catch (error) {
      lastError = error;

      if (error?.name === 'AbortError') {
        lastError = new Error('Permintaan ke Gemini melewati batas waktu percobaan.');
        lastError.code = 'ETIMEDOUT';
      }

      const retryable = isRetryableGeminiError(lastError);
      const hasAttemptsLeft = attempt < maxAttempts;
      const timeLeft = totalTimeout - (Date.now() - startedAt);

      if (!retryable || !hasAttemptsLeft || timeLeft <= 1500) {
        console.error(
          `[ANIMACUAN TIMING] Gemini gagal setelah ${Date.now() - startedAt} ms (percobaan ${attempt}/${maxAttempts}): ${lastError.message}`
        );

        if (retryable && hasAttemptsLeft) {
          throw new Error(
            `Gemini sedang sibuk atau koneksi terganggu. Percobaan ulang tidak dapat dilakukan karena batas waktu hampir habis. Detail: ${lastError.message}`
          );
        }

        if ([401, 403].includes(Number(lastError.status))) {
          throw new Error(
            `Gemini menolak API Key atau akses akun (HTTP ${lastError.status}). Periksa API Key dan izin proyek. Detail: ${lastError.message}`
          );
        }

        if (Number(lastError.status) === 429) {
          throw new Error(
            `Kuota atau batas permintaan Gemini sedang tercapai (HTTP 429). Ini berbeda dari gangguan kapasitas sementara. Detail: ${lastError.message}`
          );
        }

        throw lastError;
      }

      const delayMs = attempt === 1 ? 1200 : 2400;
      console.warn(
        `[ANIMACUAN GEMINI RETRY] Gangguan sementara pada percobaan ${attempt}/${maxAttempts}: ${lastError.message}. Mencoba ulang dalam ${delayMs} ms.`
      );

      await waitForGeminiRetry(Math.min(delayMs, Math.max(0, timeLeft - 1000)));

    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('Gemini gagal memberikan respons.');
}

async function callAI(prompt, body = {}, options = {}) {
  getProvider(body);

  const model = options.model || GEMINI_MODEL;

  const thinkingLevel = options.thinkingLevel ??
    (model === 'gemini-3.8-flash' ? 'LOW' : undefined);

  return callGemini(prompt, {
    ...options,
    model,
    ...(thinkingLevel ? { thinkingLevel } : {})
  });
}

// ============================================================
// JSON HELPERS
// ============================================================

function extractJson(text) {
  const source = String(text || '').trim();

  try {
    return JSON.parse(source);
  } catch {}

  const cleaned = source
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {}

  const firstObject = cleaned.indexOf('{');
  const lastObject = cleaned.lastIndexOf('}');

  if (firstObject !== -1 && lastObject > firstObject) {
    try {
      return JSON.parse(
        cleaned.slice(firstObject, lastObject + 1)
      );
    } catch {}
  }

  const firstArray = cleaned.indexOf('[');
  const lastArray = cleaned.lastIndexOf(']');

  if (firstArray !== -1 && lastArray > firstArray) {
    try {
      return JSON.parse(
        cleaned.slice(firstArray, lastArray + 1)
      );
    } catch {}
  }

  throw new Error(
    'Respons AI tidak memiliki format JSON yang valid.'
  );
}

async function callAIJson(prompt, body = {}, options = {}) {
  return extractJson(await callAI(prompt, body, options));
}

// ============================================================
// CACHE HELPERS
// ============================================================

function createCacheKey(prefix, body) {
  const provider = getProvider(body);

  const { apiKey, ...safeBody } = body || {};

  return `${provider}:${prefix}:${JSON.stringify(safeBody)}`;
}

async function cachedResult(prefix, body, producer) {
  const key = createCacheKey(prefix, body);

  const value = await getOrCreate(key, async () => {
    const result = await producer();

    if (
      result === null ||
      result === undefined ||
      typeof result !== 'object'
    ) {
      throw new Error(
        'Hasil AI tidak valid dan tidak disimpan ke cache.'
      );
    }

    return JSON.stringify(result);
  });

  if (typeof value !== 'string') {
    throw new Error('Data cache tidak valid.');
  }

  return JSON.parse(value);
}

// ============================================================
// PROMPT HELPERS
// ============================================================

function buildGenre(value) {
  const genre = getText(value, 100);

  return GENRES.includes(genre) ? genre : 'Drama keluarga';
}

function buildDirection(value) {
  return getText(value, MAX_DIRECTION_LENGTH);
}

function buildCharacterGuide(value) {
  const guide = getText(value, MAX_CHARACTER_GUIDE_LENGTH);

  return guide || 'Belum ada panduan karakter khusus.';
}

function buildStorytellingStyle(value) {
  const style = getText(value, 50).toLowerCase();

  return STORYTELLING_STYLES.includes(style) ? style : 'auto';
}

function getIdeaText(body) {
  const idea = body.idea;

  if (typeof idea === 'string') {
    return getText(idea, 10000);
  }

  if (idea && typeof idea === 'object') {
    return [
      `Judul: ${getText(idea.title, 300)}`,
      `Sinopsis: ${getText(idea.synopsis, 5000)}`,
      `Pengembangan: ${getText(idea.development, 5000)}`,
      `Emosi: ${getText(idea.emotion, 500)}`,
      `Hook: ${getText(idea.hook, 1000)}`
    ].join('\n');
  }

  const selected = body.selectedIdea;

  if (selected && typeof selected === 'object') {
    return [
      `Judul: ${getText(selected.title, 300)}`,
      `Sinopsis: ${getText(selected.synopsis, 5000)}`,
      `Pengembangan: ${getText(selected.development, 5000)}`,
      `Emosi: ${getText(selected.emotion, 500)}`,
      `Hook: ${getText(selected.hook, 1000)}`
    ].join('\n');
  }

  return '';
}

function getStoryDirection(body) {
  return buildDirection(body.storyDirection || body.direction);
}

function getEpisodeSettings(body) {
  const format = body.storyFormat === 'serial' ? 'serial' : 'single';

  const episodeCount = format === 'serial'
    ? getNumber(body.episodeCount ?? body.episodes, 3, 2, 30)
    : 1;

  const episodeDuration = getNumber(body.episodeDuration, 300, 60, 3600);

  const episodeDurations = Array.isArray(body.episodeDurations)
    ? body.episodeDurations.slice(0, 30).map(
        value => getNumber(value, episodeDuration, 60, 3600)
      )
    : [];

  return {
    format,
    episodeCount,
    episodeDuration,
    episodeDurations
  };
}

// ============================================================
// STORY IDEA VALIDATION
// ============================================================

function countWords(value) {
  const text = String(value || '').trim();

  if (!text) return 0;

  return text.split(/\s+/u).filter(Boolean).length;
}

function validateStoryIdeas(result) {
  if (
    !result ||
    !Array.isArray(result.ideas) ||
    result.ideas.length !== 6
  ) {
    throw new Error('Gemini harus menghasilkan tepat 6 ide cerita.');
  }

  const problems = [];

  result.ideas.forEach((idea, index) => {
    const number = index + 1;

    if (!idea || typeof idea !== 'object') {
      problems.push(`Ide nomor ${number} tidak valid.`);
      return;
    }

    for (const field of ['title', 'synopsis', 'emotion', 'hook']) {
      if (
        typeof idea[field] !== 'string' ||
        !idea[field].trim()
      ) {
        problems.push(
          `Properti ${field} pada ide nomor ${number} kosong.`
        );
      }
    }

    const words = countWords(idea.synopsis);

    if (words > MAX_SYNOPSIS_WORDS) {
      problems.push(
        `Sinopsis ide nomor ${number} memiliki ${words} kata. Batas maksimal adalah ${MAX_SYNOPSIS_WORDS} kata.`
      );
    }
  });

  if (problems.length) {
    const error = new Error(problems.join('\n'));
    error.validationProblems = problems;
    throw error;
  }

  return {
    ideas: result.ideas.map(idea => ({
      title: idea.title.trim(),
      synopsis: idea.synopsis.trim(),
      emotion: idea.emotion.trim(),
      hook: idea.hook.trim()
    }))
  };
}

// ============================================================
// STORY IDEA GENERATOR
// ============================================================

function buildStoryIdeasPrompt(body) {
  const genre = buildGenre(body.genre);

  const direction = buildDirection(
    body.storyDirection || body.direction || body.idea
  );

  return `
Kamu adalah penulis naskah profesional untuk produksi video animasi dan storytelling.

TUGAS:
Buat tepat ENAM ide cerita yang berbeda, menarik, dan layak dikembangkan menjadi video.

GENRE:
${genre}

ARAHAN CERITA:
${direction || 'Buat konsep cerita orisinal yang menarik.'}

ATURAN:
1. Hasil harus tepat enam ide dengan premis dan konflik berbeda.
2. Jangan hanya mengganti judul dari ide yang sama.
3. Gunakan bahasa Indonesia yang alami.
4. Jangan membuat bagian development atau pengembangan cerita.
5. Setiap ide hanya memiliki title, synopsis, emotion, dan hook.
6. Setiap synopsis maksimal 30 kata.
7. Hitung kata setiap sinopsis sebelum mengirim hasil.
8. Jika lebih dari 30 kata, ringkas terlebih dahulu.
9. Hook harus menarik perhatian penonton.
10. Jangan menambahkan pengantar atau komentar.

Kembalikan hanya JSON valid:

{
  "ideas": [
    {
      "title": "Judul",
      "synopsis": "Sinopsis maksimal 30 kata",
      "emotion": "Emosi utama",
      "hook": "Hook pembuka"
    }
  ]
}
`;
}

async function generateStoryIdeas(body) {
  const prompt = buildStoryIdeasPrompt(body);
  const startedAt = Date.now();

  let lastError;
  let previousResult = null;

  for (let attempt = 0; attempt <= IDEA_REPAIR_ATTEMPTS; attempt++) {
    try {
      let result;

      if (attempt === 0) {
        result = await callAIJson(prompt, body, {
          temperature: 0.65,
          maxOutputTokens: 4096
        });
      } else {
        console.warn(
          '[ANIMACUAN] Menjalankan satu kali perbaikan ide.'
        );

        const repairPrompt = `
Perbaiki hasil JSON berikut agar lolos validasi.

HASIL SEBELUMNYA:
${JSON.stringify(previousResult)}

KESALAHAN:
${lastError?.validationProblems?.join('\n') || lastError?.message}

ATURAN:
- Tepat enam ide.
- Setiap ide memiliki title, synopsis, emotion, dan hook.
- Setiap synopsis maksimal 30 kata.
- Pertahankan premis dan konflik setiap ide.
- Gunakan bahasa Indonesia.
- Jangan menambahkan properti lain.
- Keluarkan hanya JSON valid.

{
  "ideas": [
    {
      "title": "Judul",
      "synopsis": "Maksimal 30 kata",
      "emotion": "Emosi utama",
      "hook": "Hook pembuka"
    }
  ]
}
`;

        result = await callAIJson(repairPrompt, body, {
          maxOutputTokens: 4096
        });
      }

      previousResult = result;

      const validated = validateStoryIdeas(result);

      console.log(
        `[ANIMACUAN TIMING] Pembuatan enam ide: ${Date.now() - startedAt} ms`
      );

      return validated;

    } catch (error) {
      lastError = error;

      console.warn(
        `[ANIMACUAN] Validasi ide percobaan ${attempt + 1} gagal:`,
        error.message
      );
    }
  }

  throw new Error(
    `Gemini belum berhasil menghasilkan enam ide dengan sinopsis maksimal 30 kata. ${lastError?.message || ''}`
  );
}

// ============================================================
// SCRIPT GENERATOR
// ============================================================

function cleanNarrativeReadAloud(value) {
  const source = String(value ?? '').replace(/\r/g, '');
  const productionLine = /^\s*(?:(?:SCENE|SCEN|ADEGAN|SHOT|CUT|INT\.?|EXT\.?|OPENING|CLOSING|TRANSISI|VISUAL|ARAHAN VISUAL|KAMERA|CAMERA|ANGLE|CLOSE.?UP|MEDIUM.?SHOT|WIDE.?SHOT|MUSIK|MUSIC|SFX|SOUND EFFECT|AMBIENCE|DURASI|TIMESTAMP|TIME CODE|CATATAN PRODUKSI|INSTRUKSI PRODUKSI)\b|\[.*\]$)/i;
  const headingLine = /^\s*(?:EPISODE\s+\d+|BAB\s+\d+|SCENE\s+\d+|ADEGAN\s+\d+|(?:JUDUL|TITLE)\s*:).*/i;
  const timePrefix = /^\s*(?:\[?\d{1,2}:\d{2}(?::\d{2})?\]?)\s*(?:[-–—|:]\s*)?/;
  const output = [];
  for (let line of source.split(/\n+/)) {
    line = line.trim();
    if (!line || headingLine.test(line) || productionLine.test(line)) continue;
    line = line.replace(timePrefix, '').replace(/^[-*•]+\s*/, '');
    line = line.replace(/^([A-ZÀ-Ü][A-ZÀ-Ü0-9 _.'-]{0,35})\s*:\s*/, '');
    line = line.replace(/\[(?:[^\]]*(?:visual|kamera|camera|shot|musik|music|sfx|ambience|transisi|ekspresi|gerakan)[^\]]*)\]/gi, '');
    line = line.replace(/\((?:[^)]*(?:visual|kamera|camera|shot|musik|music|sfx|ambience|transisi|ekspresi|gerakan|jeda panjang)[^)]*)\)/gi, '').trim();
    if (!line || /^(?:NARATOR|DIALOG|NASKAH|SCRIPT|FULL SCRIPT)\s*:??$/i.test(line)) continue;
    output.push(line);
  }
  return output.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function buildScriptPrompt(body) {
  const idea = getIdeaText(body);

  if (!idea) {
    throw new Error(
      'Pilih salah satu ide atau tulis gambaran cerita terlebih dahulu.'
    );
  }

  const genre = buildGenre(body.genre);
  const direction = getStoryDirection(body);
  const characterGuide = buildCharacterGuide(body.characterGuide);
  const storytellingStyle = buildStorytellingStyle(body.storytellingStyle);
  const settings = getEpisodeSettings(body);
  // Mode DIALOG ditunda. Video Narasi selalu menghasilkan naskah siap dibacakan.
  const scriptMode = 'narrative';

  const narrativeOnlyInstructions = `
MODE NARASI — ATURAN MUTLAK, BUKAN OPSIONAL:
Hasil di properti script/fullScript HARUS berupa naskah bersih yang siap langsung dibacakan oleh satu narator.
JANGAN menulis atau menyertakan:
- Timestamp atau rentang waktu dalam format apa pun.
- Judul scene, nomor scene, heading adegan, babak, shot, atau urutan visual.
- Arahan visual, deskripsi gambar/adegan, lokasi visual, ekspresi visual, gerakan tubuh, blocking, atau aksi yang hanya untuk dilihat.
- Arahan kamera, angle, close-up, medium shot, framing, pencahayaan, transisi, dan animasi.
- Musik, SFX, ambience, efek suara, catatan editor, instruksi produksi, atau label teknis.
- Label pembicara seperti NARATOR:, LARAS:, IBU:, dan sejenisnya.
- Heading seperti SCENE 1, ADEGAN 1, OPENING, INT./EXT., atau teks selain ucapan.
PERTAHANKAN seluruh kalimat narasi dan dialog yang memang dimaksudkan untuk diucapkan. Jangan mengubah arahan visual menjadi kalimat narasi. Jangan meringkas cerita.
Jangan memberi judul atau pengantar di dalam isi naskah. Judul cerita dan judul episode hanya boleh berada pada properti title masing-masing, bukan di dalam script.
Setiap paragraf script harus berisi kata-kata yang akan terdengar saat dibacakan.
`;

  const dialogProductionInstructions = `
MODE DIALOG:
Buat naskah produksi lengkap. Boleh menyertakan judul/nomor scene, timestamp, arahan visual/kamera, narasi, dialog berlabel pembicara, serta catatan produksi yang relevan. Pisahkan arahan produksi dari teks yang diucapkan secara jelas.
`;

  const modeInstructions = scriptMode === 'narrative'
    ? narrativeOnlyInstructions
    : dialogProductionInstructions;

  const durationInstructions = settings.format === 'serial'
    ? `
JUMLAH EPISODE:
${settings.episodeCount}

DURASI PER EPISODE:
${settings.episodeDuration} detik

DURASI KHUSUS SETIAP EPISODE:
${Array.from({ length: settings.episodeCount }, (_, index) => {
  const seconds = settings.episodeDurations[index] || settings.episodeDuration;
  const minimumWords = Math.round(seconds / 60 * 120);
  const maximumWords = Math.round(seconds / 60 * 140);
  return `Episode ${index + 1}: ${seconds} detik — WAJIB ${minimumWords}-${maximumWords} kata yang benar-benar diucapkan.`;
}).join('\n')}

ATURAN DURASI SERIAL:
- Acuan kecepatan narasi 120-140 kata per menit.
- Target 3 menit wajib 360-420 kata terucap untuk SETIAP episode.
- Jangan menganggap durasi episode terpenuhi hanya karena ada jeda, musik, atau visual.
- Setiap episode harus mencapai batas kata minimal sesuai durasinya.
`
    : (() => {
        const seconds = getDuration(body.duration, 300);
        const targetWords = Math.round(seconds * 140 / 60);
        const minimumWords = Math.floor(targetWords * 0.9);
        const maximumWords = Math.ceil(targetWords * 1.1);
        return `
DURASI NASKAH SATU VIDEO:
Target durasi: ${seconds} detik (${(seconds / 60).toFixed(1)} menit).
Target panjang naskah: sekitar ${targetWords} kata.
Batas minimal wajib: ${minimumWords} kata.
Rentang ideal: ${minimumWords}–${maximumWords} kata.
Gunakan patokan kecepatan narasi Bahasa Indonesia sekitar 140 kata per menit.
JANGAN membuat naskah pendek lalu mengandalkan jeda, gambar, atau musik untuk memenuhi durasi.
Hitung hanya kata yang benar-benar diucapkan. Pastikan naskah mendekati target durasi.
`;
      })();

  return `
Kamu adalah penulis naskah profesional sekaligus editor senior untuk produksi video animasi dan storytelling.

TUGAS:
Buat naskah final yang siap diproduksi. Lakukan perencanaan, pemeriksaan alur, konsistensi karakter, penyuntingan dialog, dan pemeriksaan kualitas secara internal sebelum memberikan hasil. Jangan mengirim draf atau proses berpikirmu.

IDE CERITA:
${idea}

GENRE:
${genre}

ARAHAN TAMBAHAN:
${direction || 'Tidak ada arahan tambahan.'}

PANDUAN KARAKTER:
${characterGuide}

GAYA STORYTELLING:
${storytellingStyle}

FORMAT CERITA:
${settings.format}

MODE NASKAH:
${scriptMode === 'narrative' ? 'NARASI — HANYA TEKS YANG DIBACAKAN' : 'DIALOG — NASKAH PRODUKSI LENGKAP'}

${modeInstructions}
${durationInstructions}

KETENTUAN PENULISAN:
1. Alur harus logis dan mudah diikuti.
2. Pembukaan harus menarik perhatian penonton.
3. Konflik berkembang secara bertahap.
4. Karakter konsisten dengan panduan.
5. Dialog alami dan tidak kaku.
6. Hindari pengulangan yang tidak perlu.
7. Jangan membuat cerita terasa terburu-buru.
8. Buat klimaks yang kuat.
9. Akhiri dengan penutup memuaskan atau cliffhanger sesuai format.
10. Gunakan bahasa Indonesia natural.
11. Sesuaikan panjang naskah dengan durasi.
12. Jangan mengubah identitas karakter.
13. Jangan menambahkan tokoh yang tidak diperlukan.
14. Untuk format serial, setiap episode harus memiliki perkembangan cerita.
15. Jaga kesinambungan antar episode.
16. Periksa kembali hasil akhir sebelum mengirim.
17. Jangan menampilkan analisis atau catatan internal.
18. Dalam MODE NARASI, hitung target durasi hanya dari kata-kata yang benar-benar diucapkan.
19. Dalam MODE NARASI, jangan membuat struktur scene atau arahan visual dalam bentuk apa pun.
20. Dalam MODE NARASI SERIAL, judul episode tetap di properti title, tetapi properti script hanya berisi ucapan.

Keluarkan JSON:
{
  "title": "Judul naskah",
  "format": "${settings.format}",
  "genre": "${genre}",
  "episodes": [
    {
      "episode": 1,
      "title": "Judul episode (metadata, bukan bagian dari isi script)",
      "script": "${scriptMode === 'narrative' ? 'HANYA narasi/dialog yang diucapkan; tanpa timestamp, judul/nomor scene, arahan visual, SFX, musik, atau catatan produksi' : 'Naskah produksi lengkap sesuai mode dialog'}"
    }
  ],
  "fullScript": "Naskah lengkap keseluruhan"
}

Hanya keluarkan JSON valid. Jangan gunakan markdown atau code fence.
`;
}

function getFullScript(result) {
  if (
    typeof result?.fullScript === 'string' &&
    result.fullScript.trim()
  ) {
    return result.fullScript.trim();
  }

  if (Array.isArray(result?.episodes)) {
    return result.episodes
      .map(item => {
        const title = getText(item.title, 300);
        const script = getText(item.script, MAX_SCRIPT_LENGTH);

        return [
          item.episode ? `EPISODE ${item.episode}` : '',
          title,
          script        ].filter(Boolean).join('\n\n');
      })
      .filter(Boolean)
      .join('\n\n');
  }

  return '';
}

function countSpokenWords(script) {
  return String(script || '').trim().split(/\s+/).filter(Boolean).length;
}

async function repairSingleVideoDuration(script, body) {
  const seconds = getDuration(body.duration, 300);
  const targetWords = Math.round(seconds * 140 / 60);
  const minimumWords = Math.floor(targetWords * 0.9);
  const currentWords = countSpokenWords(script);
  if (currentWords >= minimumWords) return script;

  const prompt = `
Kamu adalah editor naskah voice-over profesional.
Naskah berikut terlalu pendek untuk durasi target. Kembangkan naskah yang sama secara organik tanpa mengubah inti cerita, tokoh, konflik, urutan peristiwa, atau akhir cerita.
Jangan mengulang kalimat untuk mengejar jumlah kata. Tambahkan detail narasi, reaksi, transisi, motivasi, dan perkembangan emosi yang relevan.
Hasil harus berupa teks narasi siap dibacakan, tanpa judul scene, timestamp, arahan visual, musik, SFX, atau catatan produksi.
Durasi target: ${seconds} detik.
Target sekitar ${targetWords} kata; minimal ${minimumWords} kata.
Jumlah kata saat ini: ${currentWords}.
Keluarkan JSON valid dengan bentuk {"fullScript":"naskah lengkap"}.
NASKAH:
${script}
`;
  const repaired = await callAIJson(prompt, body, { maxOutputTokens: 16384 });
  const expanded = cleanNarrativeReadAloud(getFullScript(repaired) || repaired?.fullScript || '');
  if (countSpokenWords(expanded) < minimumWords) {
    throw new Error(`Naskah masih terlalu pendek untuk target ${seconds} detik. Hasil ${countSpokenWords(expanded)} kata, minimal ${minimumWords} kata. Coba buat ulang naskah.`);
  }
  return expanded;
}

async function repairSerialEpisodeDurations(episodes, body) {
  const settings = getEpisodeSettings(body);

  if (!Array.isArray(episodes) || episodes.length !== settings.episodeCount) {
    throw new Error(
      `Jumlah episode tidak sesuai. Diminta ${settings.episodeCount}, diterima ${Array.isArray(episodes) ? episodes.length : 0}.`
    );
  }

  const repairedEpisodes = [];
  // Lima percobaan memberi ruang bagi model untuk memperbaiki naskah
  // yang sulit, tanpa pernah menimpa versi terbaik dengan hasil lebih buruk.
  const MAX_REPAIR_ATTEMPTS = 5;

  for (let index = 0; index < episodes.length; index++) {
    const episode = episodes[index] || {};
    const seconds = settings.episodeDurations[index] || settings.episodeDuration;
    const minimumWords = Math.round(seconds / 60 * 120);
    const maximumWords = Math.round(seconds / 60 * 140);
    const acceptedMinimumWords = Math.max(1, minimumWords - Math.max(10, Math.ceil(minimumWords * 0.03)));
    // Arahkan hasil perbaikan ke dekat batas atas rentang agar ada jarak aman
    // dari batas minimum, tanpa melewati durasi maksimal.
    const targetWords = Math.max(minimumWords + 20, maximumWords - 20);
    const title = getText(episode.title, 300) || `Episode ${index + 1}`;
    let script = cleanNarrativeReadAloud(episode.script || '');
    let words = countSpokenWords(script);

    if (!script) {
      throw new Error(`Naskah episode ${index + 1} kosong.`);
    }

    for (
      let attempt = 1;
      (words < acceptedMinimumWords || words > maximumWords) && attempt <= MAX_REPAIR_ATTEMPTS;
      attempt++
    ) {
      const isShort = words < acceptedMinimumWords;
      const difference = targetWords - words;
      // Saat kurang, minta tambahan dengan cadangan 25 kata. Ini mengatasi
      // kecenderungan model menambah terlalu sedikit pada perbaikan sebelumnya.
      const requestedExpansion = isShort
        ? Math.min(maximumWords - words, Math.max(difference, minimumWords - words + 25))
        : 0;

      console.warn(
        `[ANIMACUAN DURATION] Episode ${index + 1}, perbaikan ${attempt}/${MAX_REPAIR_ATTEMPTS}: ${words} kata; target ${minimumWords}-${maximumWords}.`
      );

      const prompt = `
Kamu adalah editor naskah voice-over profesional untuk serial berbahasa Indonesia.

TUGAS UTAMA:
${isShort
  ? 'KEMBANGKAN naskah yang terlalu pendek. Jangan hanya memperbaiki beberapa kalimat. Tulis ulang SELURUH naskah dengan tambahan materi cerita yang relevan dan cukup panjang.'
  : 'RINGKAS naskah yang terlalu panjang tanpa menghilangkan kejadian penting.'}

TARGET DURASI:
${seconds} detik (${(seconds / 60).toFixed(1)} menit).
RENTANG WAJIB: ${minimumWords}-${maximumWords} kata yang benar-benar diucapkan.
TARGET HASIL KALI INI: sekitar ${targetWords} kata.
JUMLAH KATA NASKAH SAAT INI: ${words}.
${isShort
  ? `WAJIB menambahkan sekurang-kurangnya ${requestedExpansion} kata bermakna dari naskah saat ini. Naskah hasil harus sekurang-kurangnya ${minimumWords} kata dan idealnya mendekati ${targetWords} kata. Jangan berhenti pada 326 atau angka lain yang masih di bawah 360.`
  : `Kurangi sekitar ${Math.abs(difference)} kata. Hasil akhir wajib tidak lebih dari ${maximumWords} kata.`}

CARA MENGEMBANGKAN JIKA NASKAH TERLALU PENDEK:
- Perkaya percakapan dan respons emosional yang memang sesuai dengan karakter.
- Perjelas alasan, akibat, keraguan, keputusan, dan perubahan perasaan yang sudah tersirat dalam kejadian.
- Tambahkan transisi yang membuat perpindahan peristiwa terasa alami.
- Kembangkan ketegangan secara bertahap, bukan dengan kejadian baru yang mengubah plot.
- Pertahankan ritme tutur yang enak dibacakan.
- Jangan mengulang informasi, memakai kalimat berputar, atau menambahkan basa-basi.
- KHUSUS JIKA TERLALU PANJANG: lakukan pemadatan nyata, bukan sekadar mengganti kata.
- Hapus pengulangan emosi, penjelasan yang sudah tersampaikan, basa-basi, dan dialog yang mengulang maksud sama.
- Padatkan dialog dan monolog batin; gabungkan kalimat pendek yang menyampaikan satu gagasan.
- Pertahankan hook, pemicu konflik, keputusan tokoh, perubahan penting, klimaks, dan penutup. Detail pengulangan boleh dipangkas.
- Jangan mempertahankan panjang naskah lama. Jumlah kata hasil wajib turun sampai rentang target.

ATURAN KONTINUITAS:
- Pertahankan inti cerita, karakter, hubungan, konflik, urutan kejadian, kesinambungan, sudut pandang, dan akhir episode.
- Jangan membuat kejadian baru yang bertentangan dengan naskah atau episode lain.
- Jangan mengubah identitas, latar belakang, atau sifat karakter.
- Jangan menghapus informasi penting yang sudah ada.

FORMAT NASKAH:
- Hanya kata-kata yang benar-benar diucapkan narator.
- DILARANG menulis judul scene, nomor scene, timestamp, arahan visual, musik, SFX, label pembicara, atau catatan produksi.
- Keluarkan seluruh naskah episode, bukan ringkasan atau potongan tambahan.
- Hitung ulang kata sebelum mengirim. Pastikan hasil memenuhi rentang wajib.

JUDUL EPISODE:
${title}

NASKAH TERKINI:
${script}

Keluarkan hanya JSON valid:
{ "script": "naskah episode lengkap hasil perbaikan" }
`;

      const repaired = await callAIJson(prompt, body, {
        maxOutputTokens: 12288
      });

      const repairedText = repaired?.script ||
        repaired?.fullScript ||
        repaired?.episode?.script ||
        repaired?.result?.script ||
        repaired?.data?.script ||
        repaired?.text ||
        repaired?.episodes?.[index]?.script ||
        repaired?.episodes?.[0]?.script ||
        '';

      const candidate = cleanNarrativeReadAloud(repairedText);
      const candidateWords = countSpokenWords(candidate);

      if (!candidate) {
        console.warn(`[ANIMACUAN DURATION] Episode ${index + 1}, percobaan ${attempt}: AI mengembalikan naskah kosong; versi terbaik dipertahankan.`);
        continue;
      }

      // Simpan hanya hasil yang lebih dekat ke target atau sudah lolos.
      const currentDistance = Math.abs(targetWords - words);
      const candidateDistance = Math.abs(targetWords - candidateWords);
      if (
        (candidateDistance < currentDistance && candidateWords > 0) ||
        (candidateWords >= minimumWords && candidateWords <= maximumWords)
      ) {
        script = candidate;
        words = candidateWords;
      } else {
        console.warn(
          `[ANIMACUAN DURATION] Episode ${index + 1}, percobaan ${attempt}: hasil ${candidateWords} kata tidak lebih baik; versi terbaik ${words} kata dipertahankan.`
        );
      }

      if (words >= minimumWords && words <= maximumWords) break;
    }

    if (words < acceptedMinimumWords || words > maximumWords) {
      throw new Error(
        `Durasi Episode ${index + 1} belum sesuai setelah ${MAX_REPAIR_ATTEMPTS} tahap perbaikan: ${words} kata; target ideal ${minimumWords}-${maximumWords} kata (${seconds} detik), batas toleransi minimum ${acceptedMinimumWords} kata. Versi terbaik tetap dipertahankan. Silakan coba ulangi penyusunan naskah.`
      );
    }

    console.log(
      `[ANIMACUAN DURATION] Episode ${index + 1} diterima: ${words} kata; target ideal ${minimumWords}-${maximumWords}, batas toleransi ${acceptedMinimumWords}.`
    );

    repairedEpisodes.push({
      ...episode,
      episode: index + 1,
      title,
      duration: seconds,
      script
    });
  }

  return repairedEpisodes;
}

async function generateScript(body) {
  const startedAt = Date.now();
  const prompt = buildScriptPrompt(body);

  const result = await callAIJson(prompt, body, {
    maxOutputTokens: 16384
  });

  let finalScript = getFullScript(result);
  {
    if (Array.isArray(result.episodes)) {
      result.episodes = result.episodes.map(episode => ({ ...episode, script: cleanNarrativeReadAloud(episode.script) }));
      finalScript = result.episodes.map(episode => episode.script).filter(Boolean).join('\n\n');
    } else {
      finalScript = cleanNarrativeReadAloud(finalScript);
    }
    result.fullScript = finalScript;
  }

  if (!finalScript) {
    throw new Error(
      'Gemini tidak menghasilkan naskah final.'
    );
  }

  const episodeSettings = getEpisodeSettings(body);

  if (episodeSettings.format === 'serial') {
    result.episodes = await repairSerialEpisodeDurations(result.episodes, body);
    finalScript = result.episodes
      .map(episode => episode.script)
      .filter(Boolean)
      .join('\n\n');
    result.fullScript = finalScript;
  } else if (body.scriptMode !== 'dialog') {
    finalScript = await repairSingleVideoDuration(finalScript, body);
    result.fullScript = finalScript;
    if (Array.isArray(result.episodes) && result.episodes.length) {
      result.episodes[0].script = finalScript;
    }
  }

  console.log(
    `[ANIMACUAN TIMING] Total pembuatan naskah: ${Date.now() - startedAt} ms`
  );

  return {
    ...result,
    text: finalScript,
    originalScript: finalScript,
    improvedScript: finalScript,
    activeVersion: 'improved'
  };
}

// ============================================================
// SCRIPT IMPROVEMENT
// ============================================================

async function improveScript(body) {
  const script = getScript(body);

  const direction = buildDirection(
    body.storyDirection || body.direction
  );

  const prompt = `
Kamu adalah editor naskah profesional.

Perbaiki naskah berikut tanpa menghilangkan inti cerita.

NASKAH ASLI:
${script}

ARAHAN:
${direction || 'Perbaiki kualitas narasi, alur, emosi, dan dialog.'}

ATURAN:
1. Pertahankan inti cerita.
2. Pertahankan tokoh dan hubungan antar tokoh.
3. Jangan menghapus kejadian penting.
4. Perkuat emosi dan konflik.
5. Perbaiki dialog yang kaku.
6. Perbaiki transisi antar paragraf.
7. Jangan menambahkan kejadian yang bertentangan.
8. Gunakan bahasa Indonesia natural.
9. Pertahankan urutan kejadian.
10. Jangan mempersingkat naskah secara berlebihan.
11. MODE NASKAH: ${body.scriptMode === 'dialog' ? 'DIALOG — pertahankan naskah produksi lengkap beserta arahan produksi yang relevan.' : 'NARASI — keluarkan HANYA kata-kata yang benar-benar diucapkan. Hapus semua timestamp, rentang waktu, judul/nomor scene, heading adegan, arahan visual/kamera, deskripsi aksi non-ucapan, musik, SFX, transisi, catatan editor, label teknis, dan label pembicara. Jangan mengubah arahan visual menjadi narasi. Jangan menambahkan judul atau pengantar.'}
12. Jika MODE NARASI, setiap paragraf hasil harus siap langsung dibacakan.

Keluarkan JSON:
{
  "improvedScript": "Naskah hasil perbaikan",
  "notes": ["Catatan perubahan"]
}

Hanya keluarkan JSON valid.
`;

  const result = await callAIJson(prompt, body, {
    maxOutputTokens: 16384
  });

  const improved = getText(
    result.improvedScript,
    MAX_SCRIPT_LENGTH
  );

  if (!improved) {
    throw new Error(
      `${providerName()} tidak menghasilkan naskah perbaikan.`
    );
  }

  return {
    text: improved,
    originalScript: script,
    improvedScript: improved,
    notes: Array.isArray(result.notes) ? result.notes : [],
    activeVersion: 'improved'
  };
}

// ============================================================
// VOICE OVER: STYLE ANALYSIS
// ============================================================

function buildVoiceStylePrompt(body) {
  const script = getScript(body);
  const language = getText(body.language || 'Bahasa Indonesia', 100);
  const context = getText(body.context || body.genre || '', 2000);
  const singleVoice = getText(body.voiceMode || body.mode || 'single', 30).toLowerCase() !== 'multi';
  const modeRules = singleVoice
    ? 'SINGLE VOICE: hanya satu identitas suara NARATOR. Semua narasi dan dialog dibacakan oleh narator yang sama. Jangan merekomendasikan suara berbeda untuk tokoh, jangan membuat pemetaan suara per karakter, jangan menyarankan pergantian suara. Speakers wajib []. Variasikan hanya emosi, intonasi, tempo, jeda, dan penekanan.'
    : 'MULTI VOICE: identifikasi karakter yang berbicara dan kebutuhan suara masing-masing hanya jika benar-benar ada dalam naskah.';
  return `
Kamu adalah voice director profesional untuk audiobook dan video storytelling.
MODE: ${singleVoice ? 'SINGLE VOICE — SATU NARATOR' : 'MULTI VOICE'}
ATURAN WAJIB: ${modeRules}
BAHASA: ${language}
KONTEKS: ${context || 'Tentukan berdasarkan naskah.'}
NASKAH:
${script}

Analisis karakter vokal utama, aksen/dialek yang didukung naskah, emosi, intonasi, tempo, artikulasi, jeda, penekanan, dan instruksi delivery TTS. Jangan menulis ulang naskah.
Keluarkan JSON valid:
{
 "voiceStyle": {
  "voiceType": "${singleVoice ? 'Satu suara narator' : 'Jenis suara'}",
  "ageRange": "Rentang usia",
  "voiceCharacter": "Karakter vokal",
  "accent": "Aksen/dialek dan alasan",
  "emotion": "Emosi",
  "intonation": "Intonasi",
  "pace": "Tempo",
  "articulation": "Artikulasi",
  "pauses": "Jeda",
  "emphasis": "Penekanan",
  "delivery": "Arahan pembawaan",
  "narrator": "Deskripsi narator",
  "speakers": ${singleVoice ? '[]' : '[{"name":"Nama tokoh","role":"Peran","voiceDescription":"Deskripsi"}]'},
  "ttsInstruction": "Arahan delivery TTS. ${singleVoice ? 'Satu identitas narator yang sama sepanjang naskah; jangan menirukan suara tokoh.' : 'Arahan suara untuk tiap pembicara.'}"
 },
 "summary": "Ringkasan"
}
Hanya JSON valid tanpa markdown.
`;
}

async function analyzeVoiceStyle(body) {
  const prompt = buildVoiceStylePrompt(body);

  const result = await callAIJson(prompt, body, {
    maxOutputTokens: 8192
  });

  const style = result?.voiceStyle;

  if (!style || typeof style !== 'object') {
    throw new Error(
      'Gemini tidak menghasilkan analisis gaya suara yang valid.'
    );
  }

  const requiredFields = [
    'voiceType',
    'voiceCharacter',
    'emotion',
    'delivery',
    'ttsInstruction'
  ];

  for (const field of requiredFields) {
    if (
      typeof style[field] !== 'string' ||
      !style[field].trim()
    ) {
      throw new Error(
        `Hasil analisis gaya suara tidak memiliki bagian ${field}.`
      );
    }
  }

  const singleVoice = getText(body.voiceMode || body.mode || 'single', 30).toLowerCase() !== 'multi';

  return {
    voiceStyle: {
      voiceType: singleVoice ? 'Satu suara narator' : getText(style.voiceType, 300),
      ageRange: getText(style.ageRange, 200),
      voiceCharacter: getText(style.voiceCharacter, 1000),
      accent: getText(style.accent, 1000),
      emotion: getText(style.emotion, 1500),
      intonation: getText(style.intonation, 1500),
      pace: getText(style.pace, 1000),
      articulation: getText(style.articulation, 1000),
      pauses: getText(style.pauses, 1000),
      emphasis: getText(style.emphasis, 1000),
      delivery: getText(style.delivery, 2000),
      narrator: getText(style.narrator, 1500),
      speakers: !singleVoice && Array.isArray(style.speakers)
        ? style.speakers.slice(0, 50).map(speaker => ({
            name: getText(speaker?.name, 200),
            role: getText(speaker?.role, 300),
            voiceDescription: getText(
              speaker?.voiceDescription,
              1000
            )
          }))
        : [],
      ttsInstruction: getText(
        style.ttsInstruction,
        MAX_VOICE_STYLE_LENGTH
      )
    },
    summary: getText(result.summary, 2000)
  };
}

// ============================================================
// VOICE OVER: SCRIPT CLEANING
// ============================================================

function buildCleanVoiceScriptPrompt(body) {
  const script = getScript(body);
  const language = getText(body.language || 'Bahasa Indonesia', 100);
  const mode = getText(body.voiceMode || body.mode || 'single', 30).toLowerCase();
  const isMulti = mode === 'multi';

  const multiVoiceRules = isMulti ? `
ATURAN KHUSUS MULTI VOICE — WAJIB DIIKUTI:
1. Naskah ini akan dibacakan oleh DUA suara berbeda. Nama pembicara adalah data penting dan tidak boleh dihapus.
2. Pertahankan setiap nama pembicara yang sudah ada di naskah sumber dengan ejaan dan penulisan yang sama.
3. Setiap bagian ucapan harus memiliki label pembicara dengan format persis: NAMA PEMBICARA: kalimat yang diucapkan.
4. Jika sebuah label pembicara muncul setelah timestamp, hapus timestamp tetapi WAJIB pertahankan label pembicaranya.
5. Jika beberapa paragraf narasi berurutan berasal dari pembicara yang sama, pertahankan label pembicara tersebut. Jangan mengubahnya menjadi teks tanpa identitas.
6. Jangan pernah menggabungkan dialog dari dua pembicara berbeda ke dalam satu label.
7. Jangan mengganti nama tokoh dengan sebutan umum seperti NARATOR, DIA, TOKOH, SPEAKER 1, SPEAKER 2, atau VOICE 1 jika nama aslinya tersedia.
8. Narasi orang pertama yang jelas diucapkan oleh tokoh bernama harus tetap menggunakan nama tokoh tersebut sebagai label. Contoh: RAKA: Kenalin, gue Raka...
9. Jika satu bagian ucapan tidak memiliki label tetapi jelas merupakan kelanjutan dari pembicara sebelumnya, gunakan label pembicara sebelumnya.
10. Jika pembicara benar-benar tidak dapat dikenali dari naskah, gunakan label NARATOR. Jangan menebak nama tokoh.
11. Hasil akhir harus mempertahankan semua dialog dan narasi yang diucapkan, dengan urutan yang sama seperti sumber.
12. Jangan menghapus label pembicara hanya karena satu karakter memiliki banyak kalimat atau paragraf.
` : `
ATURAN KHUSUS SINGLE VOICE:
1. Hasil akhir berupa teks ucapan bersih tanpa label nama pembicara.
2. Gabungkan narasi dan dialog yang memang perlu dibacakan menjadi naskah satu suara tanpa mengubah kata-katanya.
`;

  return `
Kamu adalah editor naskah VO profesional yang sangat teliti.

TUGAS:
Ubah naskah produksi menjadi naskah bersih yang siap dibacakan atau diproses oleh Text-to-Speech.

BAHASA:
${language}

MODE VO:
${isMulti ? 'MULTI VOICE' : 'SINGLE VOICE'}

NASKAH SUMBER:
${script}

ATURAN PEMBERSIHAN UMUM:
1. Pertahankan seluruh narasi yang memang harus dibacakan.
2. Pertahankan seluruh dialog yang diucapkan karakter.
3. Jangan mengubah inti cerita, fakta, urutan kejadian, atau maksud kalimat.
4. Hapus judul episode, judul bagian, label adegan, nomor scene, dan heading produksi yang tidak perlu dibacakan.
5. Hapus arahan visual seperti kamera, angle, close-up, medium shot, gerakan kamera, komposisi, pencahayaan, warna, dan deskripsi gambar.
6. Hapus instruksi teknis animasi, prompt gambar, prompt video, serta catatan editor.
7. Hapus keterangan suara atau musik yang bukan bagian dari dialog yang diucapkan.
8. Hapus timestamp seperti [00:00 - 00:10], tetapi jangan menghapus nama pembicara yang berada setelah timestamp.
9. Hapus catatan dalam tanda kurung atau kurung siku jika hanya berupa petunjuk produksi atau ekspresi visual.
10. Jangan mengubah dialog menjadi narasi atau sebaliknya.
11. Jangan menambahkan kalimat, adegan, atau dialog baru.
12. Jangan meringkas naskah.
13. Perbaiki tanda baca seperlunya agar nyaman dibacakan, tanpa mengganti pilihan kata.
14. Atur paragraf agar mudah dibaca oleh pengisi suara.
15. Jangan menghapus kata sapaan, ungkapan daerah, atau dialek yang memang diucapkan.
16. Jika ada kalimat yang ambigu, pertahankan sedekat mungkin dengan naskah asli.
17. Jangan menambahkan intro, outro, CTA, atau kesimpulan baru.
${multiVoiceRules}
FORMAT HASIL:
- Hanya berisi teks yang benar-benar diucapkan.
- Pisahkan paragraf secara wajar.
- Untuk Multi Voice, setiap pergantian pembicara harus terlihat jelas melalui label NAMA: dialog pada barisnya.
- Jangan sertakan penjelasan tentang perubahan.
- Jangan sertakan markdown atau code fence.

KELUARKAN JSON VALID:
{
  "cleanedScript": "Naskah VO bersih lengkap",
  "notes": [
    "Catatan singkat mengenai jenis elemen produksi yang dibuang"
  ]
}

Pastikan cleanedScript berisi naskah lengkap, bukan ringkasan. Periksa kembali bahwa tidak ada dialog, narasi, atau label pembicara yang hilang.
`;
}

async function cleanVoiceScript(body) {
  const prompt = buildCleanVoiceScriptPrompt(body);

  const result = await callAIJson(prompt, body, {
    maxOutputTokens: 16384
  });

  const cleanedScript = getText(
    result.cleanedScript,
    MAX_SCRIPT_LENGTH
  );

  if (!cleanedScript) {
    throw new Error(
      'Gemini tidak menghasilkan naskah VO yang sudah dibersihkan.'
    );
  }

  return {
    cleanedScript,
    text: cleanedScript,
    notes: Array.isArray(result.notes)
      ? result.notes.slice(0, 30).map(note => getText(note, 500))
      : []
  };
}

// ============================================================
// CHARACTER GENERATOR
// ============================================================

async function generateCharacterDetails(body) {
  const description = getText(
    body.script ||
    body.idea ||
    body.description ||
    body.character ||
    body.prompt,
    20000
  );

  const existingGuide = buildCharacterGuide(body.characterGuide);

  if (
    !description &&
    existingGuide === 'Belum ada panduan karakter khusus.'
  ) {
    throw new Error(
      'Isi gambaran cerita atau panduan karakter terlebih dahulu.'
    );
  }

  const prompt = `
Kamu adalah Character Designer dan penulis cerita profesional.

Tugasmu membaca bahan cerita dan menyusun Character Guide yang dapat digunakan secara konsisten dalam produksi animasi AI.

BAHAN CERITA:
${description || 'Tidak ada naskah tambahan.'}

GENRE:
${buildGenre(body.genre)}

GAYA VISUAL YANG SUDAH DIPILIH PENGGUNA:
${body.visualStyle ? `Keluarga: ${getText(body.visualStyle.family, 200)}\nNama gaya: ${getText(body.visualStyle.name, 200)}\nArah visual: ${getText(body.visualStyle.prompt, 3000)}` : "Belum dipilih."}

ARAHAN CERITA:
${getStoryDirection(body) || 'Tidak ada arahan tambahan.'}

PANDUAN KARAKTER YANG SUDAH ADA:
${existingGuide}

PETUNJUK:
1. Identifikasi karakter utama dan karakter pendukung penting.
2. Jangan menghilangkan karakter yang sudah ada.
3. Pertahankan nama, hubungan, dan peran karakter.
4. Buat detail fisik yang konkret.
5. Tetapkan pakaian permanen setiap karakter.
6. Tetapkan ciri fisik yang mudah dikenali. Deskripsikan bentuk fisik, bukan gaya atau teknik visual animasi.
7. Jelaskan kepribadian dan cara bicara.
8. Jangan membuat detail yang saling bertentangan.
9. Jika informasi tidak tersedia, buat detail yang masuk akal dan konsisten.
10. Gunakan bahasa Indonesia.
11. Susun hasil sebagai panduan yang mudah disalin dan diedit.
12. Gunakan gaya visual yang sudah dipilih sebagai acuan cara karakter akan diterjemahkan ke dalam gambar.
13. Jangan mengubah identitas fisik, nama, usia, pakaian permanen, warna, ciri khas, atau relasi karakter demi gaya visual.
14. Pisahkan identitas karakter yang wajib tetap dari arahan rendering visual; gaya visual hanya mengatur cara menggambar, bukan mengganti desain atau identitas karakter.
15. Jika gaya visual belum dipilih, jangan mengarang pilihan gaya; susun identitas karakter secara netral.

Keluarkan JSON:
{
  "characterGuide": "Panduan lengkap seluruh karakter dalam format teks."
}

Hanya keluarkan JSON valid.
`;

  const result = await callAIJson(prompt, body, {
    maxOutputTokens: 8192
  });

  const characterGuide = getText(
    result.characterGuide,
    MAX_CHARACTER_GUIDE_LENGTH
  );

  if (!characterGuide) {
    throw new Error(
      `${providerName()} belum menghasilkan panduan karakter.`
    );
  }

  return { characterGuide };
}

// ============================================================
// GEMINI API KEY MANAGEMENT
// ============================================================

async function testGeminiApiKey(apiKey = null) {
  apiKey = apiKey || await getGeminiApiKeyFor('text');

  if (!apiKey) {
    throw new Error('API Key Gemini belum tersimpan.');
  }

  // Validasi kunci secara umum. Jangan mewajibkan setiap akun mendukung
  // kedua model, karena akun Text dan TTS memang dapat dipisahkan.
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models',
    {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(30000)
    }
  );

  let data = {};

  try {
    data = await response.json();
  } catch {}

  if (!response.ok) {
    throw new Error(
      data?.error?.message ||
      `Pengujian Gemini gagal: ${response.status}`
    );
  }

  return {
    message: 'API Key berhasil diautentikasi ke Gemini API.',
    provider: 'gemini'
  };
}

// ============================================================
// TTS HELPERS
// ============================================================

function getTTSStatus() {
  return {
    ...getTTSEngineInfo(),
    configured: false
  };
}

async function getTTSStatusWithKey() {
  const apiKey = await getGeminiApiKeyFor('tts');

  return {
    ...getTTSEngineInfo(),
    configured: Boolean(apiKey)
  };
}

async function handleTTSGenerate(req, res) {
  try {
    const body = await readBody(req);

    const mode = getText(body.mode || 'single', 20).toLowerCase();

    if (!['single', 'multi'].includes(mode)) {
      throw new Error(
        'Mode TTS tidak dikenal. Gunakan single atau multi.'
      );
    }

    if (mode === 'single') {
      const script = String(body.script ?? '').trim();

      if (!script) {
        throw new Error('Naskah VO tidak boleh kosong.');
      }

      if (script.length > 30000) {
        throw new Error(
          'Naskah VO terlalu panjang. Maksimal 30.000 karakter.'
        );
      }
    }

    const result = await generateSpeech({
      ...body,
      mode
    });

    jsonResponse(res, 200, {
      ...result,
      provider: 'gemini',
      audio: {
        base64: result.audioBase64,
        mimeType: result.mimeType
      }
    });

  } catch (error) {
    handleError(res, error, 500);
  }
}

// ============================================================
// LOCAL STORY ENGINE
// ============================================================

async function handleLocalStoryAnalyze(req, res) {
  try {
    const body = await readBody(req);
    const script = getScript(body);

    const result = analyzeScript(script, {
      wordsPerMinute: body.wordsPerMinute
    });

    jsonResponse(res, 200, {
      result,
      processedLocally: true,
      usedGemini: false,
      usedOpenAI: false
    });

  } catch (error) {
    handleError(res, error);
  }
}

async function handleLocalStoryScenes(req, res) {
  try {
    const body = await readBody(req);
    const script = getScript(body);

    const result = splitScriptIntoScenes(script, {
      wordsPerMinute: body.wordsPerMinute
    });

    jsonResponse(res, 200, {
      result,
      processedLocally: true,
      usedGemini: false,
      usedOpenAI: false
    });

  } catch (error) {
    handleError(res, error);
  }
}


const AUDIO_LIBRARY_ROOT = pathModule.resolve(process.cwd(), '..', 'library', 'audio');
const AUDIO_EXTENSIONS = new Set(['.mp3','.wav','.ogg','.oga','.m4a','.flac','.aac','.opus']);
async function scanAudioLibrary(type) {
  if (!['music','sfx'].includes(type)) throw new Error('Jenis Library audio tidak valid.');
  const folder = pathModule.join(AUDIO_LIBRARY_ROOT, type);
  await fs.mkdir(folder, { recursive:true });
  const entries = await fs.readdir(folder, { withFileTypes:true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = pathModule.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) continue;
    const fullPath = pathModule.join(folder, entry.name);
    const info = await fs.stat(fullPath);
    let license = null;
    try { license = JSON.parse(await fs.readFile(fullPath + '.license.json','utf8')); } catch {}
    files.push({
      fileName:entry.name, size:info.size, extension:ext,
      license:license?.license || 'Belum dicatat',
      sourceUrl:license?.sourceUrl || '',
      attribution:license?.attribution || ''
    });
  }
  return files.sort((a,b)=>a.fileName.localeCompare(b.fileName,'id'));
}

async function importMixkitAudio(body) {
  const type = getText(body.type, 10).toLowerCase();
  if (!['music', 'sfx'].includes(type)) throw new Error('Jenis audio tidak valid.');
  if (body.licenseConfirmed !== true) throw new Error('Konfirmasi Mixkit Free License wajib diberikan.');
  const sourceUrl = getText(body.sourceUrl, 1000);
  if (!/^https:\/\/mixkit\.co\//i.test(sourceUrl)) throw new Error('Sumber harus berasal dari halaman resmi Mixkit.');
  const originalName = getText(body.fileName, 240);
  const ext = pathModule.extname(originalName).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) throw new Error('Format audio tidak didukung.');
  const encoded = String(body.dataBase64 || '');
  if (!encoded || encoded.length > 56 * 1024 * 1024) throw new Error('Data audio kosong atau melebihi batas 40 MB.');
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > 40 * 1024 * 1024) throw new Error('Ukuran audio harus antara 1 byte dan 40 MB.');
  const head = bytes.subarray(0, 16);
  const isAudioSignature =
    (ext === '.wav' && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') ||
    (['.ogg', '.oga', '.opus'].includes(ext) && head.toString('ascii', 0, 4) === 'OggS') ||
    (ext === '.flac' && head.toString('ascii', 0, 4) === 'fLaC') ||
    (ext === '.m4a' && head.toString('ascii', 4, 8) === 'ftyp') ||
    (ext === '.mp3' && (head.toString('ascii', 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0))) ||
    (ext === '.aac' && head[0] === 0xff && (head[1] & 0xf6) === 0xf0);
  if (!isAudioSignature) throw new Error('Isi file tidak cocok dengan format audio yang dipilih.');
  const folder = pathModule.join(AUDIO_LIBRARY_ROOT, type);
  await fs.mkdir(folder, { recursive: true });
  const title = getText(body.title || originalName.replace(/\.[^.]+$/, ''), 120);
  const safe = (title || 'mixkit-audio').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'mixkit-audio';
  const fileName = safe + '-' + Date.now().toString(36) + ext;
  const filePath = pathModule.join(folder, fileName);
  const tempPath = filePath + '.download';
  const metadata = {
    title, source: 'Mixkit', sourceUrl, pageUrl: sourceUrl,
    license: 'Mixkit Free License',
    licenseUrl: type === 'music' ? 'https://mixkit.co/license/modal/musicFree/' : 'https://mixkit.co/license/modal/sfxFree/',
    artist: getText(body.artist, 160), attribution: getText(body.artist, 160),
    downloadedAt: new Date().toISOString(), importedByUser: true
  };
  try {
    await fs.writeFile(tempPath, bytes);
    await fs.rename(tempPath, filePath);
    await fs.writeFile(filePath + '.license.json', JSON.stringify(metadata, null, 2), 'utf8');
  } catch (error) {
    try { await fs.unlink(tempPath); } catch {}
    try { await fs.unlink(filePath); } catch {}
    throw error;
  }
  return { fileName, size: bytes.length, extension: ext, license: metadata.license, sourceUrl, attribution: metadata.attribution, library: await scanAudioLibrary(type) };
}

async function findAndDownloadWikimediaAudio(type, searchTerms) {
  const terms = getText(searchTerms,240).trim();
  if (!terms || !['music','sfx'].includes(type)) return null;
  const folder = pathModule.join(AUDIO_LIBRARY_ROOT,type);
  await fs.mkdir(folder,{recursive:true});
  const stop = new Set(['musik','music','audio','sound','effect','effects','efek','background','suara','untuk','dengan','yang','dan','the','from','into','cinematic','instrumental','ambience','ambient','gentle','soft','emotional']);
  const words = [...new Set(terms.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').split(/\s+/).filter(w=>w.length>=3&&!stop.has(w)))];
  const shortTerms = words.slice(0,5).join(' ');
  const queries = [...new Set([shortTerms || terms, type==='sfx' ? 'ambient sound effect' : 'instrumental music'].filter(Boolean))];
  const seen = new Set();
  let lastError = null;
  let totalResults = 0, rejectedLicense = 0, rejectedFormat = 0;
  for (const searchQuery of queries) {
    const params = new URLSearchParams({
      action:'query', generator:'search', gsrsearch:searchQuery,
      gsrnamespace:'6', gsrlimit:'30', prop:'imageinfo',
      iiprop:'url|extmetadata|mime|size', format:'json', origin:'*'
    });
    const apiUrl = 'https://commons.wikimedia.org/w/api.php?'+params.toString();
    let data;
    try {
      const response = await fetch(apiUrl,{
        headers:{'User-Agent':'ANIMACUAN/1.0 (local audio library; license-aware downloader)'},
        signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error('Pencarian Wikimedia Commons gagal (HTTP '+response.status+').');
      data = await response.json();
    } catch(error) { lastError=error; continue; }

    const pages = Object.values(data?.query?.pages || {});
    totalResults += pages.length;
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info?.url || seen.has(info.url)) continue;
      seen.add(info.url);
      const meta = info.extmetadata || {};
      const license = String(meta.LicenseShortName?.value || '').replace(/<[^>]+>/g,'').trim();
      const licenseUrl = String(meta.LicenseUrl?.value || '').trim();
      const allowed = /^(CC0|Public domain|PD|CC BY(?:-SA)?(?: [0-9.]+)?)$/i.test(license);
      if (!allowed) { rejectedLicense++; continue; }
      const fileUrl = info.url;
      let ext;
      try { ext=pathModule.extname(new URL(fileUrl).pathname).toLowerCase(); } catch { continue; }
      if (!AUDIO_EXTENSIONS.has(ext)) { rejectedFormat++; continue; }
      const mime=String(info.mime||'').toLowerCase();
      if (mime && !mime.startsWith('audio/') && !['.oga','.ogg','.opus'].includes(ext)) { rejectedFormat++; continue; }
      if (Number(info.size)>40*1024*1024) continue;

      let audioResponse;
      try {
        audioResponse=await fetch(fileUrl,{
          headers:{'User-Agent':'ANIMACUAN/1.0 (local audio library downloader)','Accept':'audio/*,application/octet-stream,*/*'},
          signal:AbortSignal.timeout(20000),redirect:'follow'
        });
      } catch(error) { lastError=error; continue; }
      if (!audioResponse.ok) { lastError=new Error('Unduhan Wikimedia HTTP '+audioResponse.status); continue; }
      const bytes=Buffer.from(await audioResponse.arrayBuffer());
      if (!bytes.length || bytes.length>40*1024*1024) continue;
      const head=bytes.subarray(0,16);
      const valid =
        (ext==='.wav' && head.toString('ascii',0,4)==='RIFF' && head.toString('ascii',8,12)==='WAVE') ||
        (['.ogg','.oga','.opus'].includes(ext) && head.toString('ascii',0,4)==='OggS') ||
        (ext==='.flac' && head.toString('ascii',0,4)==='fLaC') ||
        (ext==='.m4a' && head.toString('ascii',4,8)==='ftyp') ||
        (ext==='.mp3' && (head.toString('ascii',0,3)==='ID3' || (head[0]===0xff && (head[1]&0xe0)===0xe0))) ||
        (ext==='.aac' && head[0]===0xff && (head[1]&0xf6)===0xf0);
      if (!valid) continue;
      const base=String(page.title||'audio').replace(/^File:/i,'').replace(/\.[^.]+$/,'')
        .normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'audio';
      const fileName=base+'-'+Date.now().toString(36)+ext;
      const filePath=pathModule.join(folder,fileName);
      const tempPath=filePath+'.download';
      const metadata={
        title:page.title||fileName,source:'Wikimedia Commons',sourceUrl:fileUrl,
        pageUrl:'https://commons.wikimedia.org/wiki/'+encodeURIComponent(page.title||''),
        license,licenseUrl,
        artist:String(meta.Artist?.value||'').replace(/<[^>]+>/g,'').trim(),
        attribution:String(meta.Attribution?.value||meta.Credit?.value||'').replace(/<[^>]+>/g,'').trim(),
        downloadedAt:new Date().toISOString(),searchTerms:terms
      };
      try {
        await fs.writeFile(tempPath,bytes);
        await fs.rename(tempPath,filePath);
        await fs.writeFile(filePath+'.license.json',JSON.stringify(metadata,null,2),'utf8');
      } catch(error) {
        try { await fs.unlink(tempPath); } catch {}
        try { await fs.unlink(filePath); } catch {}
        throw error;
      }
      console.log('[ANIMACUAN WIKIMEDIA] Berhasil:',{type,query:searchQuery,license,fileName,size:bytes.length});
      return {fileName,size:bytes.length,extension:ext,license,sourceUrl:fileUrl,attribution:metadata.attribution};
    }
  }
  console.warn('[ANIMACUAN WIKIMEDIA] Tidak ada file lolos:',{type,totalResults,rejectedLicense,rejectedFormat,lastError:lastError?.message||null,queries});
  if(lastError && totalResults===0) throw new Error('Wikimedia Commons: '+lastError.message);
  return null;
}
async function findAndDownloadOpenverseAudio(type, searchTerms) {
  const rawTerms = getText(searchTerms,240).trim();
  if (!rawTerms || !['music','sfx'].includes(type)) return null;
  const folder = pathModule.join(AUDIO_LIBRARY_ROOT,type);
  await fs.mkdir(folder,{recursive:true});
  const normalized = rawTerms.toLowerCase();
  const translated = normalized
    .replace(/misterius|misteri/g,'mysterious').replace(/tegang|ketegangan/g,'suspense')
    .replace(/sedih|kesedihan/g,'sad').replace(/haru|mengharukan/g,'emotional')
    .replace(/hangat/g,'warm').replace(/riang|ceria/g,'cheerful').replace(/gelap/g,'dark')
    .replace(/hujan/g,'rain').replace(/angin/g,'wind').replace(/burung/g,'birds')
    .replace(/langkah kaki/g,'footsteps').replace(/pintu/g,'door').replace(/dapur/g,'kitchen')
    .replace(/malam/g,'night').replace(/pagi/g,'morning').replace(/rumah/g,'home')
    .replace(/kampung/g,'village').replace(/sedang berjalan/g,'walking');
  const stop = new Set(['musik','music','audio','sound','effect','effects','efek','background','suara','untuk','dengan','yang','dan','the','from','into','cinematic','instrumental','ambience','ambient','gentle','soft','emotional','story','scene']);
  const words = [...new Set(translated.normalize('NFKD').replace(/[^a-z0-9]+/g,' ').split(/\s+/).filter(w=>w.length>=3&&!stop.has(w)))];
  const keywordQuery = words.slice(0,6).join(' ');
  const shortQuery = words.slice(0,3).join(' ');
  const queries = [...new Set([keywordQuery || translated, type === 'music' ? 'instrumental music '+shortQuery : 'sound effect '+shortQuery].filter(Boolean))];
  const token = String(process.env.OPENVERSE_API_TOKEN || '').trim();
  const headers = {'Accept':'application/json','User-Agent':'ANIMACUAN/1.0 (licensed audio library)'};
  if (token) headers.Authorization = 'Bearer '+token;
  let lastApiError = null;
  let rateLimited = false;
  const rejected = {license:0,format:0,size:0,download:0,content:0};
  let totalResults=0;
  const searchStartedAt=Date.now();
  for (const query of queries) {
    if (Date.now()-searchStartedAt>65000) break;
    const params = new URLSearchParams({q:query,license:'cc0,by,by-sa',page_size:'20',mature:'false',filter_dead:'true'});
    params.set('category',type==='music'?'music':'sound_effect');
    const endpoint='https://api.openverse.org/v1/audio/?'+params.toString();
    let data = null;
    for (let attempt=0; attempt<2; attempt++) {
      try {
        const response=await fetch(endpoint,{headers,signal:AbortSignal.timeout(12000)});
        if (response.status===429) {
          const detail=(await response.text().catch(()=>'' )).slice(0,500);
          lastApiError='HTTP 429'+(detail?' — '+detail:'');
          rateLimited = true;
          break;
        }
        if (response.status>=500) {
          lastApiError='HTTP '+response.status;
          if (attempt<1) { await new Promise(resolve=>setTimeout(resolve,1000)); continue; }
        }
        if (!response.ok) {
          const detail=(await response.text().catch(()=>'' )).slice(0,300);
          lastApiError='HTTP '+response.status+(detail?' — '+detail:'');
          break;
        }
        data=await response.json(); break;
      } catch(error) {
        lastApiError=error?.name==='TimeoutError'?'koneksi API timeout':error.message;
        if (attempt<1) await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }
    if (!data) {
      if (rateLimited) break;
      continue;
    }
    const results=Array.isArray(data.results)?data.results:[];
    totalResults+=results.length;
    for (const item of results) {
      const license=String(item.license||'').toLowerCase().trim();
      if (!['cc0','by','by-sa'].includes(license)) { rejected.license++; continue; }
      const rawExt=String(item.filetype||'').toLowerCase().replace(/^\./,'');
      const mimeExt=({'audio/mpeg':'mp3','audio/mp3':'mp3','audio/wav':'wav','audio/x-wav':'wav','audio/ogg':'ogg','audio/flac':'flac','audio/mp4':'m4a','audio/aac':'aac'})[rawExt] || rawExt;
      const altFiles=Array.isArray(item.alt_files)?item.alt_files:[];
      const urls=[item.url,...altFiles.map(x=>x?.url)].filter(Boolean);
      let selected=null;
      for (const candidateUrl of urls) {
        let ext=mimeExt;
        try { const fromUrl=pathModule.extname(new URL(candidateUrl).pathname).toLowerCase().replace(/^\./,''); if (AUDIO_EXTENSIONS.has('.'+fromUrl)) ext=fromUrl; } catch {}
        if (AUDIO_EXTENSIONS.has('.'+ext)) { selected={url:String(candidateUrl),ext}; break; }
      }
      if (!selected) { rejected.format++; continue; }
      if (Number(item.filesize)>40*1024*1024) { rejected.size++; continue; }
      let audioResponse;
      try {
        audioResponse=await fetch(selected.url,{headers:{'User-Agent':'ANIMACUAN/1.0 (licensed audio downloader)','Accept':'audio/*,application/octet-stream,*/*'},signal:AbortSignal.timeout(20000),redirect:'follow'});
      } catch(error) { rejected.download++; lastApiError=error.message; continue; }
      if (!audioResponse.ok) { rejected.download++; lastApiError='Unduhan sumber HTTP '+audioResponse.status; continue; }
      const contentType=String(audioResponse.headers.get('content-type')||'').toLowerCase();
      if (contentType && !(contentType.startsWith('audio/') || contentType.includes('octet-stream') || contentType.includes('application/ogg'))) { rejected.content++; continue; }
      const bytes=Buffer.from(await audioResponse.arrayBuffer());
      if (!bytes.length || bytes.length>40*1024*1024) { rejected.size++; continue; }
      const head=bytes.subarray(0,16), ext='.'+selected.ext;
      const valid =
        (ext==='.wav' && head.toString('ascii',0,4)==='RIFF' && head.toString('ascii',8,12)==='WAVE') ||
        (['.ogg','.oga','.opus'].includes(ext) && head.toString('ascii',0,4)==='OggS') ||
        (ext==='.flac' && head.toString('ascii',0,4)==='fLaC') ||
        (ext==='.m4a' && head.toString('ascii',4,8)==='ftyp') ||
        (ext==='.mp3' && (head.toString('ascii',0,3)==='ID3' || (head[0]===0xff && (head[1]&0xe0)===0xe0))) ||
        (ext==='.aac' && head[0]===0xff && (head[1]&0xf6)===0xf0);
      if (!valid) { rejected.content++; continue; }
      const safeTitle=String(item.title||'audio').replace(/\.[^.]+$/,'').normalize('NFKD').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'audio';
      const fileName=safeTitle+'-'+Date.now().toString(36)+ext;
      const filePath=pathModule.join(folder,fileName), tempPath=filePath+'.download';
      const licenseName=license==='cc0'?'CC0':license==='by'?'CC BY':'CC BY-SA';
      const metadata={title:item.title||fileName,source:'Openverse',sourceUrl:selected.url,pageUrl:item.foreign_landing_url||item.detail_url||'',license:licenseName,licenseUrl:item.license_url||'',artist:item.creator||'',attribution:item.attribution||item.creator||'',provider:item.provider||'',downloadedAt:new Date().toISOString(),searchTerms:rawTerms};
      try {
        await fs.writeFile(tempPath,bytes); await fs.rename(tempPath,filePath);
        await fs.writeFile(filePath+'.license.json',JSON.stringify(metadata,null,2),'utf8');
      } catch(error) {
        try { await fs.unlink(tempPath); } catch {} try { await fs.unlink(filePath); } catch {} throw error;
      }
      console.log('[ANIMACUAN OPENVERSE] Berhasil:',{type,query,license:licenseName,provider:item.provider,fileName,size:bytes.length});
      return {fileName,size:bytes.length,extension:ext,license:licenseName,sourceUrl:selected.url,attribution:metadata.attribution};
    }
  }
  const reason=Object.entries(rejected).filter(([,count])=>count).map(([key,count])=>key+': '+count).join(', ');
  if (lastApiError) console.warn('[ANIMACUAN OPENVERSE] API/source error:',lastApiError);
  console.warn('[ANIMACUAN OPENVERSE] Tidak ada file lolos:',{type,totalResults,rejected:reason||'tidak ada penolakan tercatat',queries,rateLimited});
  // HTTP 429 berarti kuota/rate limit Openverse sedang habis. Jangan mengulang
  // permintaan dan jangan menggagalkan impor: lanjutkan ke Wikimedia Commons.
  if (rateLimited) return null;
  if (lastApiError && totalResults===0) throw new Error('Openverse tidak dapat diakses: '+lastApiError);
  return null;
}
async function findAndDownloadFreeAudio(type, searchTerms) {
  let openverseError = null;
  try {
    const file = await findAndDownloadOpenverseAudio(type, searchTerms);
    if (file) return file;
  } catch (error) { openverseError = error; }
  try {
    const file = await findAndDownloadWikimediaAudio(type, searchTerms);
    if (file) return file;
  } catch (error) {
    if (openverseError) throw new Error('Openverse: '+openverseError.message+'; Wikimedia Commons: '+error.message);
    throw error;
  }
  if (openverseError) throw openverseError;
  return null;
}

async function downloadAudioForApply(body) {
  const type=getText(body.type,10).toLowerCase();
  if(!['music','sfx'].includes(type)) throw new Error('Jenis audio tidak valid.');
  const items=Array.isArray(body.items)?body.items.slice(0,type==='music'?8:30):[];
  if(!items.length) throw new Error('Tidak ada rekomendasi audio untuk diunduh.');
  const library=await scanAudioLibrary(type);
  const known=new Set(library.map(x=>x.fileName));
  const results=[];
  for(let i=0;i<items.length;i++){
    const item=items[i]||{};
    const existing=getText(item.libraryFile,240);
    if(existing&&known.has(existing)){results.push({id:item.id||null,fileName:existing,downloaded:false,ok:true});continue;}
    const terms=getText(item.searchTerms||[item.title,item.emotion,item.reason,item.action].filter(Boolean).join(' '),240);
    if(!terms){results.push({id:item.id||null,ok:false,error:'Kata kunci pencarian audio kosong.'});continue;}
    try{
      const file=await findAndDownloadFreeAudio(type,terms);
      if(!file) throw new Error('Tidak ditemukan audio legal yang cocok. Coba kata kunci yang lebih spesifik.');
      const verify=await scanAudioLibrary(type);
      if(!verify.some(x=>x.fileName===file.fileName)) throw new Error('File selesai diunduh tetapi belum terverifikasi di Library.');
      known.add(file.fileName);
      results.push({id:item.id||null,fileName:file.fileName,downloaded:true,ok:true,license:file.license,sourceUrl:file.sourceUrl,attribution:file.attribution});
    }catch(error){results.push({id:item.id||null,ok:false,error:error.message||'Unduhan gagal.'});}
  }
  return {ok:results.every(x=>x.ok),type,results,library:await scanAudioLibrary(type)};
}
async function analyzeAudio(body) {
  const type = getText(body.type,10).toLowerCase();
  if (!['music','sfx'].includes(type)) throw new Error('Jenis analisis harus music atau sfx.');
  const script = getText(body.script, MAX_SCRIPT_LENGTH);
  const voiceScript = getText(body.voiceScript, MAX_SCRIPT_LENGTH);
  if (!script && !voiceScript) throw new Error('Naskah dan Voice Over belum tersedia.');
  const library = await scanAudioLibrary(type);
  const common = 'NASKAH:\n'+(script||voiceScript)+'\n\nNASKAH VO:\n'+(voiceScript||script)+'\n\nFILE OFFLINE TERSEDIA (nama persis):\n'+JSON.stringify(library.map(x=>({fileName:x.fileName,extension:x.extension,size:x.size,license:x.license})));
  const rules = type === 'music' ? [
    'TUGAS UTAMA: bertindak sebagai music supervisor film. Baca seluruh naskah dan VO sampai selesai, lalu petakan perjalanan emosi cerita dari awal sampai akhir sebelum memilih musik.',
    '- Evaluasi perubahan emosi yang nyata: pembukaan, kedekatan/kehangatan, harapan, konflik, kesedihan, ketegangan, kejutan, klimaks, kehilangan, kelegaan, dan penyelesaian. Gunakan hanya emosi yang benar-benar ada dalam cerita.',
    '- Identifikasi bagian spesifik yang akan terasa lebih kuat dengan musik. Jangan menyamakan aturan "musik tidak terus-menerus" dengan "cerita tidak membutuhkan musik". Bagian percakapan atau aktivitas biasa tetap hening, tetapi momen emosional penting boleh diberi musik.',
    '- Buat rekomendasi untuk setiap momen atau rentang cerita yang memang membutuhkan musik. Kelompokkan beberapa scene berdekatan jika memakai satu musik yang sama; ganti musik hanya saat suasana/emosi berubah besar.',
    '- Jangan membuat rekomendasi untuk setiap paragraf atau scene. Maksimal 8 rekomendasi dan boleh 1 rekomendasi mencakup beberapa bagian yang berkesinambungan.',
    '- Jika cerita memiliki emosi yang jelas (misalnya haru, sedih, hangat, tegang, romantis, kehilangan, atau kemenangan), jangan mengembalikan items kosong hanya karena sebagian besar cerita harus hening. Pilih momen terkuat yang layak diberi musik.',
    '- Kembalikan items kosong hanya jika setelah membaca seluruh naskah benar-benar tidak ada satu pun momen yang terbantu oleh musik; jangan mengarang momen yang tidak ada.',
    '- Setiap rekomendasi wajib menyebutkan petunjuk bagian cerita yang mudah dikenali, emosi, alasan musikal, dan karakter musik yang dicari (misalnya piano lembut, strings hangat, pad tegang, atau perkusi ringan).',
    '- Musik harus mendukung narasi, bukan menutupi VO. Volume rendah, ducking saat narator berbicara, serta fade in/out lembut.',
    '- libraryFile hanya boleh nama persis dari daftar offline; jika tidak cocok gunakan null dan isi onlineSearch=true serta searchTerms yang spesifik.',
    '- Jangan mengklaim file tersedia jika tidak ada di daftar.',
    'JSON WAJIB: {"items":[{"title":"jenis/karakter musik","placement":"bagian cerita/posisi yang spesifik","emotion":"emosi cerita","reason":"alasan musik dibutuhkan dan karakter musik yang cocok","libraryFile":"nama persis atau null","onlineSearch":true,"searchTerms":"kata kunci pencarian audio yang spesifik","volumeDb":-24,"fadeInSeconds":2,"fadeOutSeconds":2}]}',
    'Output maksimal 8 item. Jangan menambahkan teks di luar JSON.'
  ].join('\n') : [
    'TUGAS: bertindak sebagai sound designer film untuk video storytelling. Baca SELURUH naskah dan VO, petakan urutan scene, lokasi, waktu, tindakan, perubahan suasana, serta momen emosional sebelum menyusun rekomendasi SFX.',
    '- Jangan hanya mencari kata-kata yang secara eksplisit menyebut bunyi. Kenali juga petunjuk visual/aksi dan konteks yang secara wajar memiliki bunyi alami, misalnya berjalan, membuka/menutup pintu, mengetuk, memasak, meletakkan benda, kendaraan melintas, hujan, angin, suasana kampung, malam, ruang keluarga, dapur, atau keramaian.',
    '- Buat dua lapisan bila memang didukung cerita: (A) ambience/atmosfer lokasi yang berlangsung beberapa saat, dan (B) spot SFX untuk tindakan atau kejadian tertentu. Ambience boleh meliputi beberapa scene berurutan selama lokasi/waktunya sama.',
    '- Untuk drama keluarga/narasi, pertimbangkan detail kecil yang memperkuat imersi: room tone rumah, kipas angin, jam dinding, peralatan dapur, langkah kaki, kain/gesekan pakaian, kursi, pintu, kendaraan jauh, hujan, serangga malam, burung pagi, atau suasana lingkungan. Pilih hanya yang masuk akal berdasarkan lokasi, waktu, dan aktivitas yang diceritakan.',
    '- Peristiwa emosional dapat memakai detail audio yang halus bila relevan, misalnya tarikan napas, helaan napas, isak tertahan, atau jeda hening. Jangan menambahkan suara tangis/teriakan jika naskah tidak mendukungnya.',
    '- Jangan menambahkan dialog, suara tokoh, kejadian, benda, lokasi, atau cuaca baru yang bertentangan dengan naskah. Untuk ambience yang merupakan inferensi wajar, jelaskan bahwa itu atmosfer latar yang disarankan, bukan kejadian eksplisit.',
    '- Hindari SFX dekoratif berlebihan. Jangan memberi efek pada setiap kalimat/scene; gabungkan rekomendasi berulang menjadi satu rentang penempatan yang jelas. Maksimal 30 rekomendasi untuk seluruh naskah.',
    '- Prioritaskan bunyi yang membantu penonton memahami lokasi/aksi, memperkuat suasana, atau menandai peristiwa penting. Beri alasan singkat mengapa bunyi tersebut cocok.',
    '- Jangan mengembalikan items kosong hanya karena tidak ada kata onomatope atau kata "suara" di naskah. Items kosong hanya jika cerita benar-benar abstrak/tanpa lokasi, tindakan, suasana, atau petunjuk audio yang masuk akal.',
    '- Setiap item wajib menyebut scene/bagian cerita spesifik, apakah ambience atau spot effect, pemicu/landasan dari naskah, alasan, dan karakter suara yang dicari.',
    '- libraryFile hanya boleh nama persis dari daftar offline; jika tidak cocok gunakan null dan isi onlineSearch=true serta searchTerms yang spesifik.',
    '- Jangan mengklaim file tersedia jika tidak ada di daftar. Jangan mengunduh efek yang lisensinya tidak jelas.',
    'JSON WAJIB: {"items":[{"title":"...","scene":"scene/bagian cerita dan rentang penempatan","action":"ambience atau spot SFX; pemicu/landasan dari cerita","reason":"alasan dan karakter suara yang disarankan","libraryFile":"nama persis atau null","onlineSearch":true,"searchTerms":"kata kunci pencarian audio yang spesifik","volumeDb":-20}]}',
    'Output maksimal 30 item. Jangan menambahkan teks di luar JSON.'
  ].join('\\n');
  const analysis = await callAIJson('Anda adalah sound designer film profesional. Jawab hanya JSON valid.\n'+rules+'\n'+common,{...body,provider:'gemini'},{maxOutputTokens:6000,timeout:AI_TIMEOUT});
  const items = Array.isArray(analysis?.items) ? analysis.items.slice(0,type==='music'?8:30) : [];
  const validNames = new Set(library.map(x=>x.fileName));
  const finalItems = [];
  for (let index=0;index<items.length;index++) {
    const item = items[index];
    let file = validNames.has(item.libraryFile) ? library.find(x=>x.fileName===item.libraryFile) : null;
    const searchTerms=getText(item.searchTerms || [item.title,item.emotion,item.reason,item.action].filter(Boolean).join(' '),240);
    let downloadError=null;
    // Pencarian lokal kedua: cocokkan kata kunci dengan nama file Library sebelum akses internet.
    if (!file && searchTerms) {
      const stop=new Set(['musik','music','audio','sound','effect','efek','background','suara','untuk','dengan','yang','dan','the','from','into']);
      const words=[...new Set(searchTerms.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').split(/\s+/).filter(w=>w.length>=4&&!stop.has(w)))];
      let best=null,bestScore=0;
      for (const candidate of library) {
        const name=candidate.fileName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ');
        const score=words.reduce((sum,w)=>sum+(name.includes(w)?1:0),0);
        if(score>bestScore){best=candidate;bestScore=score;}
      }
      if(best&&(bestScore>=2||(bestScore===1&&words.some(w=>w.length>=8&&best.fileName.toLowerCase().includes(w)))))file=best;
    }
    // Unduhan online sengaja ditunda sampai pengguna menekan TERAPKAN.
    if (!file && searchTerms) downloadError=null;
    finalItems.push({
      id:String(item.id||type+'_'+(index+1)),
      ...item,
      searchTerms,
      libraryFile:file?.fileName || null,
      license:file?.license || null,
      sourceUrl:file?.sourceUrl || null,
      attribution:file?.attribution || null,
      downloadError,
      onlineSearch:!file
    });
  }
  analysis.items = finalItems;
  return {analysis,library:await scanAudioLibrary(type)};
}

// ============================================================
// HEALTH INFORMATION
// ============================================================

async function healthInfo() {
  const [apiKey, ttsApiKey] = await Promise.all([getGeminiApiKeyFor('text'), getGeminiApiKeyFor('tts')]);

  return {
    ok: true,
    success: true,
    app: 'ANIMACUAN LOCAL BRIDGE',
    version: VERSION,

    providers: {
      gemini: {
        available: true,
        configured: Boolean(apiKey),
        model: GEMINI_MODEL,
        thinkingLevel: getThinkingMode(GEMINI_MODEL)
      },

      chatgptWeb: {
        managedBy: 'chrome-extension',
        localEngineIntegration: false
      }
    },

    tts: {
      ...getTTSEngineInfo(),
      configured: Boolean(ttsApiKey)
    },

    host: HOST,
    port: PORT,

    features: [
      'gemini-generation',
      'gemini-model-benchmark',
      'gemini-token-usage-logging',
      'gemini-flash-lite',
      'chatgpt-web-managed-by-extension',
      'story-ideas',
      'story-ideas-synopsis-30-word-validation',
      'story-ideas-single-auto-repair',
      'script-generation-single-call',
      'serial-episode-duration-validation-auto-repair',
      'script-improvement',
      'character-generation',
      'voice-style-analysis',
      'voice-script-cleaning',
      'gemini-api-key-management',
      'api-key-encryption-dpapi',
      'gemini-multi-account-dpapi',
      'separate-gemini-text-tts-accounts',
      'smart-cache',
      'generation-timing-logs',
      'local-story-analysis',
      'local-scene-candidates',
      'gemini-tts',
      'tts-single-speaker',
      'tts-multi-speaker',
      'tts-audio-base64-response',
      'tts-status',
      'series-management',
      'series-voice-profile',
      'series-episode-storage',
      'project-management',
      'project-autosave-storage',
      'project-assets-local-folder',
      'studio-audio-local-library-scan',
      'studio-audio-gemini-recommendations',
      'studio-audio-commons-license-aware-download'
    ],

    cache: getCacheStats()
  };
}

// ============================================================
// HTTP SERVER
// ============================================================

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (!isAllowedRequest(req)) {
    jsonResponse(res, 403, {
      message: 'Origin tidak diizinkan.'
    });
    return;
  }

  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const path = url.pathname;


  // SERIES COLLECTION: LIST / CREATE
  if (path === '/series') {
    try {
      if (req.method === 'GET') {
        jsonResponse(res, 200, { series: await listSeries() });
      } else if (req.method === 'POST') {
        const body = await readBody(req);
        const result = await createSeries(body);
        jsonResponse(res, 201, result);
      } else {
        jsonResponse(res, 405, { message: 'Metode Series tidak diizinkan.' });
      }
    } catch (error) {
      handleError(res, error);
    }
    return;
  }

  // SERIES, VOICE PROFILE, AND EPISODE STORAGE
  const seriesMatch = path.match(
    /^\/series\/([A-Za-z0-9_-]{1,80})(?:\/(voice-profile|episodes\/([A-Za-z0-9_-]{1,80})))?$/
  );

  if (seriesMatch) {
    const [, seriesId, section, episodeId] = seriesMatch;
    try {
      if (!section && req.method === 'GET') {
        jsonResponse(res, 200, await getSeries(seriesId));
      } else if (!section && req.method === 'PATCH') {
        const body = await readBody(req);
        jsonResponse(res, 200, { series: await updateSeries(seriesId, body) });
      } else if (section === 'voice-profile' && req.method === 'GET') {
        jsonResponse(res, 200, { voiceProfile: await getVoiceProfile(seriesId) });
      } else if (section === 'voice-profile' && req.method === 'PUT') {
        const body = await readBody(req);
        jsonResponse(res, 200, {
          saved: true,
          voiceProfile: await saveVoiceProfile(seriesId, body)
        });
      } else if (episodeId && req.method === 'GET') {
        jsonResponse(res, 200, { episode: await getEpisode(seriesId, episodeId) });
      } else if (episodeId && req.method === 'PUT') {
        const body = await readBody(req);
        jsonResponse(res, 200, {
          saved: true,
          episode: await saveEpisode(seriesId, episodeId, body)
        });
      } else {
        jsonResponse(res, 405, { message: 'Metode Series tidak diizinkan.' });
      }
    } catch (error) {
      handleError(res, error);
    }
    return;
  }

  // PROJECT MANAGER — penyimpanan lokal di E:\\ANIMACUAN\\projects
  if (path === '/projects') {
    try {
      if (req.method === 'GET') {
        jsonResponse(res, 200, { projects: await listProjects() });
      } else if (req.method === 'POST') {
        const body = await readBody(req, MAX_PROJECT_BODY);
        jsonResponse(res, 201, await createProject(body));
      } else {
        jsonResponse(res, 405, { message: 'Metode Project tidak diizinkan.' });
      }
    } catch (error) {
      handleError(res, error, 400);
    }
    return;
  }

  const projectAssetMatch = path.match(
    /^\/projects\/([A-Za-z0-9_-]{1,80})\/assets\/([A-Za-z0-9._-]{1,160})$/
  );
  if (projectAssetMatch) {
    const [, projectId, assetName] = projectAssetMatch;
    try {
      if (req.method === 'PUT') {
        const body = await readBody(req, MAX_PROJECT_ASSET_BODY);
        jsonResponse(res, 200, await saveProjectAsset(projectId, assetName, body));
      } else if (req.method === 'GET') {
        jsonResponse(res, 200, await getProjectAsset(projectId, assetName));
      } else if (req.method === 'DELETE') {
        jsonResponse(res, 200, await deleteProjectAsset(projectId, assetName));
      } else {
        jsonResponse(res, 405, { message: 'Metode asset project tidak diizinkan.' });
      }
    } catch (error) {
      handleError(res, error, 400);
    }
    return;
  }

  const projectMatch = path.match(/^\/projects\/([A-Za-z0-9_-]{1,80})$/);
  if (projectMatch) {
    const [, projectId] = projectMatch;
    try {
      if (req.method === 'GET') {
        jsonResponse(res, 200, await getProject(projectId));
      } else if (req.method === 'PUT') {
        const body = await readBody(req, MAX_PROJECT_BODY);
        jsonResponse(res, 200, await saveProject(projectId, body));
      } else if (req.method === 'DELETE') {
        jsonResponse(res, 200, await deleteProject(projectId));
      } else {
        jsonResponse(res, 405, { message: 'Metode Project tidak diizinkan.' });
      }
    } catch (error) {
      handleError(res, error, 400);
    }
    return;
  }

  if (req.method === 'GET' && path === '/audio/library') {
    try {
      const type = getText(url.searchParams.get('type'),10).toLowerCase();
      jsonResponse(res,200,{files:await scanAudioLibrary(type),libraryRoot:pathModule.join(AUDIO_LIBRARY_ROOT,type)});
    } catch(error) { handleError(res,error,400); }
    return;
  }

  // Local audio file delivery, restricted to the two ANIMACUAN audio Library folders.
  if (req.method === 'GET' && path === '/audio/file') {
    try {
      const type = getText(url.searchParams.get('type'),10).toLowerCase();
      const name = getText(url.searchParams.get('name'),240);
      if (!['music','sfx'].includes(type) || !name || pathModule.basename(name) !== name) throw new Error('Permintaan file audio tidak valid.');
      const ext = pathModule.extname(name).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(ext)) throw new Error('Format file audio tidak diizinkan.');
      const folder = pathModule.resolve(AUDIO_LIBRARY_ROOT,type);
      const filePath = pathModule.resolve(folder,name);
      if (!filePath.startsWith(folder + pathModule.sep)) throw new Error('Lokasi file audio tidak diizinkan.');
      const info = await fs.stat(filePath);
      if (!info.isFile() || info.size > 40*1024*1024) throw new Error('File audio tidak tersedia atau melebihi batas 40 MB.');
      const mime = ({'.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.oga':'audio/ogg','.m4a':'audio/mp4','.aac':'audio/aac','.flac':'audio/flac','.opus':'audio/opus'})[ext] || 'application/octet-stream';
      res.writeHead(200,{'Content-Type':mime,'Content-Length':info.size,'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'});
      createReadStream(filePath).pipe(res);
    } catch(error) { handleError(res,error,404); }
    return;
  }

  if (req.method === 'POST' && path === '/audio/import-mixkit') {
    try {
      const body = await readBody(req, 56 * 1024 * 1024);
      const result = await importMixkitAudio(body);
      jsonResponse(res, 200, { imported: true, ...result });
    } catch (error) { handleError(res, error, 400); }
    return;
  }

  if (req.method === 'POST' && path === '/audio/download') {
    try {
      const body=await readBody(req);
      const result=await downloadAudioForApply(body);
      jsonResponse(res,result.ok?200:207,result);
    } catch(error) { handleError(res,error,400); }
    return;
  }

  if (req.method === 'POST' && path === '/audio/analyze') {
    try {
      const body = await readBody(req);
      const result = await analyzeAudio(body);
      jsonResponse(res,200,result);
    } catch(error) { handleError(res,error,500); }
    return;
  }

  if (req.method === 'GET' && path === '/health') {
    try {
      send(res, 200, await healthInfo());
    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  // TTS STATUS
  if (req.method === 'GET' && path === '/tts/status') {
    try {
      jsonResponse(res, 200, {
        tts: await getTTSStatusWithKey()
      });
    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  // TTS AUDIO GENERATION
  if (req.method === 'POST' && path === '/tts/generate') {
    await handleTTSGenerate(req, res);
    return;
  }

  if (req.method === 'POST' && path === '/local-story/analyze') {
    await handleLocalStoryAnalyze(req, res);
    return;
  }

  if (req.method === 'POST' && path === '/local-story/scenes') {
    await handleLocalStoryScenes(req, res);
    return;
  }

  if (req.method === 'POST' && path === '/api-key/save') {
    try {
      const body = await readBody(req);
      const apiKey = getText(body.apiKey, 500);

      if (!apiKey) {
        throw new Error('API Key Gemini tidak boleh kosong.');
      }

      await saveApiKey(apiKey);

      jsonResponse(res, 200, {
        saved: true,
        provider: 'gemini',
        message: 'API Key Gemini berhasil disimpan.'
      });

    } catch (error) {
      handleError(res, error);
    }
    return;
  }

  if (req.method === 'GET' && path === '/api-key/status') {
    try {
      const [apiKey, accounts] = await Promise.all([
        getGeminiApiKeyFor('text'), listGeminiAccounts()
      ]);
      jsonResponse(res, 200, {
        saved: Boolean(apiKey), configured: Boolean(apiKey), provider: 'gemini',
        accounts
      });
    } catch (error) { handleError(res, error, 500); }
    return;
  }

  if (req.method === 'GET' && path === '/gemini-accounts') {
    try { jsonResponse(res, 200, await listGeminiAccounts()); }
    catch (error) { handleError(res, error, 500); }
    return;
  }

  if (req.method === 'POST' && path === '/gemini-accounts') {
    try {
      const body = await readBody(req);
      const name = getText(body.name, 80);
      const apiKey = getText(body.apiKey, 500);
      if (!apiKey) throw new Error('API Key Gemini wajib diisi.');
      await testGeminiApiKey(apiKey);
      const account = await saveGeminiAccount({ name, apiKey });
      jsonResponse(res, 201, { saved: true, account, accounts: await listGeminiAccounts() });
    } catch (error) { handleError(res, error, 400); }
    return;
  }

  if (req.method === 'PATCH' && path === '/gemini-accounts/active') {
    try {
      const body = await readBody(req);
      const accounts = await setActiveGeminiAccount(body.purpose, body.accountId);
      jsonResponse(res, 200, { saved: true, accounts });
    } catch (error) { handleError(res, error, 400); }
    return;
  }
  if (req.method === 'DELETE' && path.startsWith('/gemini-accounts/')) {
    try {
      const accountId = decodeURIComponent(path.slice('/gemini-accounts/'.length));
      const accounts = await deleteGeminiAccount(accountId);
      jsonResponse(res, 200, { deleted: true, accounts });
    } catch (error) { handleError(res, error, 400); }
    return;
  }

  if (req.method === 'POST' && path === '/api-key/test') {
    try {
      jsonResponse(res, 200, await testGeminiApiKey());
    } catch (error) {
      handleError(res, error, 400);
    }
    return;
  }

  if (req.method === 'POST' && path === '/api-key/delete') {
    try {
      await deleteApiKey();

      jsonResponse(res, 200, {
        saved: false,
        provider: 'gemini',
        message: 'API Key Gemini berhasil dihapus.'
      });

    } catch (error) {
      handleError(res, error);
    }
    return;
  }

  if (
    path.startsWith('/openai-api-key/') ||
    path === '/openai-api-key'
  ) {
    jsonResponse(res, 410, {
      message: 'Integrasi OpenAI API telah dinonaktifkan. Gunakan ChatGPT Web melalui extension ANIMACUAN.'
    });
    return;
  }

  if (req.method === 'GET' && path === '/providers/status') {
    try {
      const apiKey = await getGeminiApiKeyFor('text');

      jsonResponse(res, 200, {
        providers: {
          gemini: {
            configured: Boolean(apiKey),
            model: GEMINI_MODEL
          },
          chatgptWeb: {
            managedBy: 'chrome-extension',
            configured: null
          }
        }
      });

    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  if (req.method === 'GET' && path === '/cache/stats') {
    jsonResponse(res, 200, {
      cache: getCacheStats()
    });
    return;
  }

  if (req.method === 'POST' && path === '/cache/clear') {
    clearCache();

    jsonResponse(res, 200, {
      message: 'Smart Cache berhasil dibersihkan.',
      cache: getCacheStats()
    });
    return;
  }

  // STORY IDEAS
  if (req.method === 'POST' && path === '/ideas') {
    try {
      const body = await readBody(req);

      const result = await cachedResult(
        'ideas-v4-flash-lite',
        body,
        () => generateStoryIdeas(body)
      );

      jsonResponse(res, 200, {
        ...result,
        text: JSON.stringify(result)
      });

    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  // MAIN GENERATION ROUTER
  if (req.method === 'POST' && path === '/generate') {
    try {
      const body = await readBody(req);
      const task = getText(body.task, 50);
      const provider = getProvider(body);

      let result;

      if (task === 'ideas') {
        result = await cachedResult(
          'ideas-v4-flash-lite',
          body,
          () => generateStoryIdeas({
            ...body,
            provider,
            storyDirection:
              body.storyDirection ||
              body.direction ||
              body.idea
          })
        );

        result = {
          ...result,
          text: JSON.stringify(result)
        };

      } else if (task === 'script') {
        result = await cachedResult(
          'script-v7-serial-duration-compression',
          body,
          () => generateScript({
            ...body,
            provider
          })
        );

      } else if (task === 'improve-script') {
        result = await cachedResult(
          'improve-script-v3-narrative-mode',
          body,
          () => improveScript({
            ...body,
            provider
          })
        );

      } else if (task === 'voice-style') {
        result = await cachedResult(
          'voice-style-v3-single-narrator-no-gender',
          body,
          () => analyzeVoiceStyle({
            ...body,
            provider
          })
        );

        result = {
          ...result,
          text: JSON.stringify(result)
        };

      } else if (task === 'clean-voice-script') {
        result = await cachedResult(
          'clean-voice-script-v3-narrative-clean',
          body,
          () => cleanVoiceScript({
            ...body,
            provider
          })
        );

      } else {
        throw new Error(
          'Jenis tugas tidak dikenali. Gunakan ideas, script, improve-script, voice-style, atau clean-voice-script.'
        );
      }

      jsonResponse(res, 200, {
        ...result,
        provider,
        model: GEMINI_MODEL
      });

    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  if (req.method === 'POST' && path === '/script/improve') {
    try {
      const body = await readBody(req);
      const provider = getProvider(body);

      const result = await cachedResult(
        'improve-script-v2',
        body,
        () => improveScript({
          ...body,
          provider
        })
      );

      jsonResponse(res, 200, {
        ...result,
        provider
      });

    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  if (req.method === 'POST' && path === '/characters/generate') {
    try {
      const body = await readBody(req);
      const provider = getProvider(body);

      const result = await cachedResult(
        'character-guide-v2',
        body,
        () => generateCharacterDetails({
          ...body,
          provider
        })
      );

      jsonResponse(res, 200, {
        ...result,
        provider
      });

    } catch (error) {
      handleError(res, error, 500);
    }
    return;
  }

  jsonResponse(res, 404, {
    message: 'Endpoint tidak ditemukan.',
    path
  });
});

// ============================================================
// SERVER START
// ============================================================

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('============================================');
  console.log('       ANIMACUAN LOCAL BRIDGE');
  console.log('============================================');
  console.log(`Berjalan di    : http://${HOST}:${PORT}`);
  console.log(`Versi          : ${VERSION}`);
  console.log(`Gemini Model   : ${GEMINI_MODEL}`);
  console.log(`Thinking       : ${getThinkingMode(GEMINI_MODEL)}`);
  console.log('Response       : JSON');
  console.log('ChatGPT Web    : Chrome Extension');
  console.log('API Key Store  : Windows DPAPI');
  console.log('Script Engine  : Single-stage AI');
  console.log('Character Guide: Enabled');
  console.log('Voice Analysis : Enabled');
  console.log('Voice Cleaning : Enabled');
  console.log('Gemini API     : Enabled');
  console.log('Gemini TTS     : Enabled');
  console.log('TTS Endpoint   : /tts/generate');
  console.log('TTS Status     : /tts/status');
  console.log('OpenAI API     : Disabled');
  console.log('Smart Cache    : Enabled');
  console.log('Synopsis Limit : 30 words + one repair');
  console.log('Timing Logs    : Enabled');
  console.log('Token Logs     : Enabled');
  console.log('Local Story    : Analysis / Scene candidates / No AI API');
  console.log('============================================');
  console.log('');
});

// ============================================================
// GRACEFUL SHUTDOWN
// ============================================================

function shutdown(signal) {
  console.log(
    `\n${signal} diterima. Menghentikan Local Bridge...`
  );

  server.close(() => {
    console.log('ANIMACUAN Local Bridge berhenti.');
    process.exit(0);
  });

  setTimeout(() => {
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));