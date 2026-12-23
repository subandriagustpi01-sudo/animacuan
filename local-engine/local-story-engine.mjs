// ============================================================
// ANIMACUAN LOCAL STORY ENGINE
// Version 1.0.0
// Local-only script analysis. No Gemini/API calls.
// ============================================================

const DEFAULT_WPM = 135;
const MIN_WPM = 120;
const MAX_WPM = 150;
const MAX_SCRIPT_LENGTH = 200000;

function normalizeSpace(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim();
}

function splitSentences(text) {
  if (!text.trim()) return [];

  // Keep punctuation attached to each sentence.
  return text
    .replace(/\n+/g, ' ')
    .match(/[^.!?…]+(?:[.!?…]+|$)/g)
    ?.map(item => item.trim())
    .filter(Boolean) ?? [];
}

function countWords(text) {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  const remainingSeconds = safe % 60;

  if (minutes === 0) return `${remainingSeconds} detik`;
  if (remainingSeconds === 0) return `${minutes} menit`;
  return `${minutes} menit ${remainingSeconds} detik`;
}

function normalizeSentence(sentence) {
  return sentence
    .toLocaleLowerCase('id-ID')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findRepeatedSentences(sentences) {
  const counts = new Map();

  for (const sentence of sentences) {
    const normalized = normalizeSentence(sentence);

    // Ignore very short fragments; they commonly repeat naturally.
    if (countWords(normalized) < 5) continue;

    const current = counts.get(normalized) ?? {
      text: sentence,
      count: 0
    };

    current.count++;
    counts.set(normalized, current);
  }

  return [...counts.values()]
    .filter(item => item.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 20)
    .map(item => ({
      sentence: item.text,
      occurrences: item.count
    }));
}

function getParagraphs(text) {
  return text
    .split(/\n\s*\n+/)
    .map(item => item.trim())
    .filter(Boolean);
}

function getSceneCandidates(paragraphs) {
  const scenes = [];
  let current = [];

  const transitionPattern =
    /^(?:sementara itu|keesokan harinya|pagi itu|siang itu|sore itu|malam itu|beberapa hari kemudian|tak lama kemudian|di tempat lain|di rumah|di kebun|di sekolah|sejak saat itu|hari demi hari)\b/i;

  const dialoguePattern = /^(?:["“'‘]|[-–—]\s*)/;

  for (const paragraph of paragraphs) {
    const startsNewScene =
      current.length > 0 &&
      (
        transitionPattern.test(paragraph) ||
        (dialoguePattern.test(paragraph) && current.join(' ').length > 900)
      );

    if (startsNewScene) {
      scenes.push(current.join('\n\n'));
      current = [];
    }

    current.push(paragraph);

    // Avoid excessively large candidate scenes.
    if (countWords(current.join(' ')) >= 180) {
      scenes.push(current.join('\n\n'));
      current = [];
    }
  }

  if (current.length) scenes.push(current.join('\n\n'));

  return scenes.map((text, index) => ({
    scene: index + 1,
    words: countWords(text),
    preview: text.length > 220 ? `${text.slice(0, 217).trim()}...` : text
  }));
}

export function analyzeScript(input, options = {}) {
  const script = normalizeSpace(input);

  if (!script) {
    throw new Error('Naskah masih kosong.');
  }

  if (script.length > MAX_SCRIPT_LENGTH) {
    throw new Error(
      `Naskah terlalu panjang. Batas maksimal ${MAX_SCRIPT_LENGTH.toLocaleString('id-ID')} karakter.`
    );
  }

  const wpm = Math.max(
    60,
    Math.min(220, Number(options.wordsPerMinute) || DEFAULT_WPM)
  );

  const paragraphs = getParagraphs(script);
  const sentences = splitSentences(script);
  const words = countWords(script);
  const characters = script.length;
  const charactersWithoutSpaces = script.replace(/\s/g, '').length;

  const estimatedSeconds = words > 0 ? (words / wpm) * 60 : 0;
  const fastestSeconds = words > 0 ? (words / MAX_WPM) * 60 : 0;
  const slowestSeconds = words > 0 ? (words / MIN_WPM) * 60 : 0;

  const paragraphStats = paragraphs.map((paragraph, index) => ({
    paragraph: index + 1,
    words: countWords(paragraph),
    characters: paragraph.length
  }));

  const longParagraphs = paragraphStats
    .filter(item => item.words > 120)
    .map(item => ({
      ...item,
      suggestion: 'Pertimbangkan membagi paragraf agar lebih nyaman dibaca dan dinarasikan.'
    }));

  const repeatedSentences = findRepeatedSentences(sentences);
  const sceneCandidates = getSceneCandidates(paragraphs);

  const warnings = [];

  if (words < 100) {
    warnings.push('Naskah masih sangat pendek untuk estimasi durasi video yang panjang.');
  }

  if (longParagraphs.length) {
    warnings.push(`${longParagraphs.length} paragraf melebihi 120 kata.`);
  }

  if (repeatedSentences.length) {
    warnings.push(`${repeatedSentences.length} kalimat terdeteksi berulang.`);
  }

  return {
    ok: true,
    engine: 'ANIMACUAN Local Story Engine',
    version: '1.0.0',
    processedLocally: true,
    usedGemini: false,
    metrics: {
      words,
      characters,
      charactersWithoutSpaces,
      sentences: sentences.length,
      paragraphs: paragraphs.length,
      sceneCandidates: sceneCandidates.length
    },
    voiceOver: {
      wordsPerMinute: wpm,
      estimated: formatDuration(estimatedSeconds),
      estimatedSeconds: Math.round(estimatedSeconds),
      range: {
        fast: formatDuration(fastestSeconds),
        slow: formatDuration(slowestSeconds),
        fastSeconds: Math.round(fastestSeconds),
        slowSeconds: Math.round(slowestSeconds)
      }
    },
    paragraphStats,
    longParagraphs,
    repeatedSentences,
    sceneCandidates,
    warnings
  };
}

export function splitScriptIntoScenes(input, options = {}) {
  const analysis = analyzeScript(input, options);

  return {
    ok: true,
    engine: analysis.engine,
    version: analysis.version,
    processedLocally: true,
    usedGemini: false,
    scenes: analysis.sceneCandidates
  };
}
