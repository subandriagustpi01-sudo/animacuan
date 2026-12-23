const API = 'http://127.0.0.1:8765';

let library = null;
let busy = false;

let generatedIdeas = [];
let selectedIdea = null;

let originalScript = '';
let improvedScript = '';
let scriptSourceMode = 'original';

let originalSerialEpisodes = [];
let improvedSerialEpisodes = [];
let serialEpisodes = [];
let serialStoryTitle = '';

const AI_PROVIDER_KEY = 'animacuan_selected_ai_provider';

let selectedAIProvider = 'gemini';
let providerSelectedByUser = false;

let providerStatus = {
  gemini: { configured: false },
  chatgpt: { configured: false }
};

const CHATGPT_TIMEOUT = 600000;
const TTS_TIMEOUT = 240000;
const TTS_MAX_TEXT_LENGTH = 30000;
const TTS_MAX_MULTI_TURNS = 80;

// Daftar voice prebuilt Gemini. Setiap karakter mendapat voice unik
// dan voice yang sama dipertahankan sepanjang seluruh episode serial.
const GEMINI_PREBUILT_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede',
  'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba',
  'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar',
  'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'
];

let voiceStyleData = null;
let cleanedVoiceScript = '';
let generatedVoiceBlob = null;
let generatedVoiceUrl = null;
let generatedVoiceFilename = 'animacuan-voiceover.wav';

const $ = selector => document.querySelector(selector);

const familySelect = $('#familySelect');
const styleSelect = $('#styleSelect');
const styleNote = $('#styleNote');
const statusEl = $('#engineStatus');

const GENRES = [
  'Drama keluarga', 'Horor', 'Misteri / Thriller',
  'Kisah nyata', 'Sejarah', 'Romansa', 'Komedi',
  'Inspiratif', 'Petualangan', 'Fantasi', 'Tips dan Trik'
];

const STORYTELLING_STYLES = [
  'auto', 'emotional', 'dramatic', 'natural',
  'mystery', 'comedy', 'inspirational'
];

const VALID_DURATIONS = [
  60, 90, 120, 180, 300, 480, 600, 900, 1200, 1800
];

// ==========================================
// PEMILIH MESIN AI
// ==========================================

function updateAIProviderUI() {
  const chatGPTButton = $('#selectChatGPT');
  const geminiButton = $('#selectGemini');
  const status = $('#aiProviderStatus');
  const chatGPTPanel = $('#chatgptSettingsPanel');
  const geminiPanel = $('#geminiSettingsPanel');

  if (chatGPTButton) {
    const active = selectedAIProvider === 'chatgpt';
    chatGPTButton.classList.toggle('active', active);
    chatGPTButton.setAttribute('aria-pressed', String(active));
  }

  if (geminiButton) {
    const active = selectedAIProvider === 'gemini';
    geminiButton.classList.toggle('active', active);
    geminiButton.setAttribute('aria-pressed', String(active));
  }

  if (chatGPTPanel) {
    chatGPTPanel.hidden = !providerSelectedByUser ||
      selectedAIProvider !== 'chatgpt';
  }

  if (geminiPanel) {
    geminiPanel.hidden = !providerSelectedByUser ||
      selectedAIProvider !== 'gemini';
  }

  if (status) {
    status.textContent = selectedAIProvider === 'gemini'
      ? providerStatus.gemini.configured
        ? 'Gemini dipilih. API Key sudah tersimpan.'
        : 'Gemini dipilih, tetapi API Key belum tersedia.'
      : 'ChatGPT Web dipilih. Gunakan akun ChatGPT yang sudah login di Chrome.';
  }
}

function selectAIProvider(provider) {
  if (!['gemini', 'chatgpt'].includes(provider)) return;

  selectedAIProvider = provider;
  providerSelectedByUser = true;

  try {
    localStorage.setItem(AI_PROVIDER_KEY, provider);
  } catch (error) {
    console.warn('Pilihan mesin AI tidak dapat disimpan:', error);
  }

  updateAIProviderUI();
}

function initializeAIProvider() {
  try {
    const savedProvider = localStorage.getItem(AI_PROVIDER_KEY);
    if (['gemini', 'chatgpt'].includes(savedProvider)) {
      selectedAIProvider = savedProvider;
    }
  } catch (error) {
    console.warn('Pilihan mesin AI tidak dapat dibaca:', error);
  }

  $('#selectChatGPT')?.addEventListener(
    'click',
    () => selectAIProvider('chatgpt')
  );

  $('#selectGemini')?.addEventListener(
    'click',
    () => selectAIProvider('gemini')
  );

  providerSelectedByUser = false;
  updateAIProviderUI();
}

function requireAvailableAI(statusElement) {
  if (selectedAIProvider === 'chatgpt') return true;

  if (!providerStatus.gemini.configured) {
    setStatus(
      statusElement,
      'API Key Gemini belum tersimpan. Buka pengaturan Gemini untuk menyimpannya.'
    );
    $('#apiKey')?.focus();
    return false;
  }

  return true;
}

// ==========================================
// CHATGPT WEB
// ==========================================

function setChatGPTStatus(message) {
  const element = $('#chatgptWebStatus');
  if (element) element.textContent = message;
}

function sendRuntimeMessage(message, timeout = CHATGPT_TIMEOUT) {
  return new Promise((resolve, reject) => {
    if (!globalThis.chrome?.runtime?.sendMessage) {
      reject(new Error('Penghubung Chrome Extension tidak tersedia.'));
      return;
    }

    let completed = false;

    const timer = setTimeout(() => {
      if (completed) return;
      completed = true;
      reject(new Error(
        'Waktu tunggu komunikasi ChatGPT habis. Periksa tab ChatGPT dan coba kembali.'
      ));
    }, timeout);

    chrome.runtime.sendMessage(message, response => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);

      const runtimeError = chrome.runtime.lastError;

      if (runtimeError) {
        reject(new Error(runtimeError.message));
        return;
      }

      if (!response) {
        reject(new Error('Tidak ada respons dari penghubung ChatGPT.'));
        return;
      }

      resolve(response);
    });
  });
}

async function checkChatGPTLogin() {
  const response = await sendRuntimeMessage({
    target: 'ANIMACUAN_CHATGPT',
    action: 'CHECK_CHATGPT'
  }, 60000);

  const result = response.result || response;

  if (response.ok === false || result.ok === false) {
    throw new Error(
      result.message || response.message ||
      'Status akun ChatGPT tidak dapat diperiksa.'
    );
  }

  return result;
}

async function connectChatGPT() {
  const button = $('#connectChatGPTButton');
  if (button) button.disabled = true;

  setChatGPTStatus('Membuka tab ChatGPT...');

  try {
    const openResponse = await sendRuntimeMessage({
      target: 'ANIMACUAN_CHATGPT',
      action: 'OPEN_CHATGPT'
    }, 60000);

    if (!openResponse.ok) {
      throw new Error(openResponse.message || 'ChatGPT tidak dapat dibuka.');
    }

    setChatGPTStatus(
      'Tab ChatGPT terbuka. Sedang memeriksa status login akun...'
    );

    const status = await checkChatGPTLogin();

    if (status.loggedIn === true && status.inputAvailable === true) {
      providerStatus.chatgpt.configured = true;
      setChatGPTStatus('Berhasil Login');
      return;
    }

    providerStatus.chatgpt.configured = false;
    setChatGPTStatus(
      status.loggedIn === true
        ? 'Akun ChatGPT terdeteksi login, tetapi kolom percakapan belum siap.'
        : 'Tab ChatGPT berhasil dibuka, tetapi akun belum login.'
    );
  } catch (error) {
    providerStatus.chatgpt.configured = false;
    setChatGPTStatus(`Pemeriksaan ChatGPT gagal: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

function extractChatGPTText(response) {
  if (typeof response?.text === 'string') return response.text.trim();
  if (typeof response?.result?.text === 'string') {
    return response.result.text.trim();
  }
  if (typeof response?.result?.result?.text === 'string') {
    return response.result.result.text.trim();
  }
  if (typeof response?.result?.message === 'string') {
    return response.result.message.trim();
  }
  return '';
}

async function generateWithChatGPT(prompt) {
  if (!prompt?.trim()) {
    throw new Error('Instruksi untuk ChatGPT kosong.');
  }

  const status = await checkChatGPTLogin();

  if (status.loggedIn !== true || status.inputAvailable !== true) {
    providerStatus.chatgpt.configured = false;
    throw new Error(
      status.message ||
      'ChatGPT belum login atau kolom percakapan belum siap. Klik Sambung ChatGPT terlebih dahulu.'
    );
  }

  setChatGPTStatus('Instruksi dikirim. ChatGPT sedang menyusun jawaban...');

  const response = await sendRuntimeMessage({
    target: 'ANIMACUAN_CHATGPT',
    action: 'SEND_TO_CHATGPT',
    prompt
  }, CHATGPT_TIMEOUT);

  if (!response.ok) {
    throw new Error(response.message || 'Pengiriman instruksi ke ChatGPT gagal.');
  }

  const result = response.result || response;
  const text = extractChatGPTText(response);

  if (!text) {
    throw new Error(
      result.message ||
      'ChatGPT belum mengembalikan teks jawaban. Periksa tab ChatGPT.'
    );
  }

  setChatGPTStatus('Jawaban ChatGPT berhasil diterima ANIMACUAN.');
  return { text };
}

async function loadProviderStatus() {
  updateAIProviderUI();
}

// ==========================================
// DETEKSI KUOTA GEMINI
// ==========================================

function isGeminiQuotaError(message) {
  const text = String(message || '').toLowerCase();

  return [
    'quota', 'resource_exhausted', 'resource exhausted',
    'rate limit', '429', 'too many requests',
    'exceeded your current quota'
  ].some(term => text.includes(term));
}

function askSwitchToChatGPT() {
  if (!confirm(
    'Kuota Gemini sudah habis atau mencapai batas penggunaan.\n\n' +
    'Apakah kamu ingin beralih ke ChatGPT Web?\n\n' +
    'ChatGPT akan menggunakan sesi akun yang login di Chrome.'
  )) return;

  selectAIProvider('chatgpt');
  setChatGPTStatus(
    'ChatGPT Web dipilih. Pastikan akun ChatGPT sudah login.'
  );
}

function handleAIError(error, statusElement) {
  const message = error?.message || 'Terjadi kesalahan saat menjalankan AI.';
  setStatus(statusElement, message);

  if (
    selectedAIProvider === 'gemini' &&
    isGeminiQuotaError(message)
  ) {
    askSwitchToChatGPT();
  }
}

// ==========================================
// UTILITAS DASAR
// ==========================================

function setApiStatus(message) {
  const element = $('#apiKeyStatus');
  if (element) element.textContent = message;
}

function setStatus(element, message) {
  if (element) element.textContent = message;
}

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

async function apiRequest(path, options = {}, timeout = 30000) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    signal: AbortSignal.timeout(timeout)
  });

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error('Respons mesin lokal tidak dapat dibaca.');
  }

  if (!response.ok || !result.ok) {
    throw new Error(result.message || 'Permintaan gagal.');
  }

  return result;
}

function jsonBody(data) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  };
}

function getApiKeyInput() {
  return $('#apiKey')?.value.trim() || '';
}

// ==========================================
// API KEY GEMINI
// ==========================================

async function loadApiKeyStatus() {
  try {
    const result = await apiRequest(
      '/api-key/status',
      { method: 'GET' }
    );

    providerStatus.gemini.configured = Boolean(result.saved);

    if (result.saved) {
      setApiStatus(
        'API Key Gemini sudah tersimpan secara terenkripsi di komputer ini.'
      );
      if ($('#changeApiKey')) $('#changeApiKey').hidden = false;
      if ($('#deleteApiKey')) $('#deleteApiKey').hidden = false;
    } else {
      setApiStatus('Belum ada API Key Gemini tersimpan.');
      if ($('#changeApiKey')) $('#changeApiKey').hidden = true;
      if ($('#deleteApiKey')) $('#deleteApiKey').hidden = true;
    }

    updateAIProviderUI();
  } catch (error) {
    setApiStatus(`Tidak dapat memeriksa API Key: ${error.message}`);
  }
}

async function saveKey() {
  const apiKey = getApiKeyInput();

  if (!apiKey) {
    setApiStatus('Masukkan API Key Gemini terlebih dahulu.');
    $('#apiKey')?.focus();
    return;
  }

  const button = $('#saveApiKey');
  if (button) button.disabled = true;

  setApiStatus('Menyimpan API Key Gemini secara terenkripsi...');

  try {
    const result = await apiRequest(
      '/api-key/save',
      jsonBody({ apiKey })
    );

    $('#apiKey').value = '';
    setApiStatus(result.message);
    await loadApiKeyStatus();
  } catch (error) {
    setApiStatus(`Gagal menyimpan: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

async function testKey() {
  const button = $('#testApiKey');
  if (button) button.disabled = true;

  setApiStatus('Sedang menguji API Key Gemini...');

  try {
    const result = await apiRequest(
      '/api-key/test',
      jsonBody({})
    );
    setApiStatus(result.message);
  } catch (error) {
    setApiStatus(`Pengujian gagal: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

async function deleteKey() {
  if (!confirm('Yakin ingin menghapus API Key Gemini yang tersimpan?')) {
    return;
  }

  const button = $('#deleteApiKey');
  if (button) button.disabled = true;

  try {
    const result = await apiRequest(
      '/api-key/delete',
      jsonBody({})
    );

    if ($('#apiKey')) $('#apiKey').value = '';
    setApiStatus(result.message);
    await loadApiKeyStatus();
  } catch (error) {
    setApiStatus(`Gagal menghapus: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

function changeKey() {
  if ($('#apiKey')) {
    $('#apiKey').value = '';
    $('#apiKey').focus();
  }

  setApiStatus('Masukkan API Key Gemini baru, lalu tekan Simpan API Key.');
}

// ==========================================
// STYLE LIBRARY
// ==========================================

async function loadLibrary() {
  const response = await fetch(chrome.runtime.getURL('styles.json'));

  if (!response.ok) {
    throw new Error('Katalog gaya tidak dapat dibaca.');
  }

  library = await response.json();

  if (!Array.isArray(library.families)) {
    throw new Error('Struktur katalog gaya tidak valid.');
  }

  if (!familySelect || !styleSelect) return;

  familySelect.innerHTML = library.families.map(family => `
    <option value="${escapeHTML(family.id)}">
      ${escapeHTML(family.name)}
    </option>
  `).join('');

  renderStyles();
}

function renderStyles() {
  if (!library || !familySelect || !styleSelect) return;

  const family = library.families.find(
    item => item.id === familySelect.value
  );

  if (!family) return;

  const styles = Array.isArray(family.styles) && family.styles.length
    ? family.styles
    : [{ id: 'default', name: 'Gaya dasar' }];

  styleSelect.innerHTML = styles.map(style => {
    const label = style.id === 'default'
      ? style.name
      : `${style.id} · ${style.name}`;

    return `
      <option value="${escapeHTML(style.id)}">
        ${escapeHTML(label)}
      </option>
    `;
  }).join('');

  if (styleNote) {
    styleNote.textContent = family.id === 'stickman'
      ? `${styles.length} pilihan gaya Stickman tersedia.`
      : 'Keluarga gaya dipilih. Paket visual lengkap akan ditambahkan bertahap.';
  }
}

function selectedVisualFormat() {
  return document.querySelector(
    'input[name="format"]:checked'
  )?.value || '9:16';
}

function selectedStyle() {
  if (!library || !familySelect || !styleSelect) return 'Gaya bebas';

  const family = library.families.find(
    item => item.id === familySelect.value
  );

  if (!family) return 'Gaya bebas';

  const styles = Array.isArray(family.styles) ? family.styles : [];
  const style = styles.find(item => item.id === styleSelect.value);

  return `${family.name}${style ? ` — ${style.name}` : ''}`;
}

// ==========================================
// GENRE DAN ARAHAN CERITA
// ==========================================

function selectedGenre() {
  return $('#genreSelect')?.value || '';
}

function selectedStoryDirection() {
  return $('#storyDirection')?.value.trim() || '';
}

function validateGenre() {
  if (!GENRES.includes(selectedGenre())) {
    setStatus($('#ideaStatus'), 'Pilih genre cerita terlebih dahulu.');
    $('#genreSelect')?.focus();
    return false;
  }

  return true;
}

// ==========================================
// KARAKTER
// ==========================================

function getCharacterGuide() {
  for (const selector of [
    '#characterGuide',
    '#characterDetails',
    '#storyBibleInput'
  ]) {
    const element = $(selector);
    if (element && typeof element.value === 'string') {
      return element.value.trim().slice(0, 30000);
    }
  }

  return '';
}

function setCharacterGuide(value) {
  const element = $('#characterGuide');

  if (!element) {
    throw new Error('Kolom detail karakter tidak ditemukan.');
  }

  element.value = String(value || '').slice(0, 30000);
  updateCharacterGuideStatus();
}

function initializeCharacterGuide() {
  const oldButton = $('#generateStoryBibleButton');

  if (oldButton) {
    oldButton.hidden = true;
    oldButton.disabled = true;
  }

  const content = $('#storyBibleContent');

  if (!content || $('#characterGuide')) return;

  content.innerHTML = `
    <label for="characterGuide">
      DETAIL KARAKTER DAN ACUAN KONSISTENSI
    </label>
    <textarea
      id="characterGuide"
      rows="6"
      maxlength="30000"
      placeholder="Tuliskan detail karakter utama dan pendukung..."
    ></textarea>
    <p class="hint">
      Detail ini menjadi acuan AI saat menyusun naskah
      dan menjaga konsistensi karakter pada setiap scene.
    </p>
  `;

  const section = $('#storyBibleSection');
  if (section) section.hidden = false;
}

function updateCharacterGuideStatus() {
  const guide = getCharacterGuide();
  const status = $('#storyBibleStatus');

  if (!status) return;

  status.textContent = guide
    ? 'Acuan karakter tersedia dan akan digunakan saat menyusun naskah.'
    : 'Detail karakter belum diisi. AI akan menentukan karakter sesuai ide cerita.';
}

function addCharacter() {
  if (busy) return;

  const currentGuide = getCharacterGuide();

  const characterTemplate = `

========================================
KARAKTER BARU
========================================

Nama:
Nama panggilan:
Usia:
Jenis kelamin:
Peran dalam cerita:

PENAMPILAN FISIK:
- Bentuk wajah:
- Warna kulit:
- Rambut / penutup kepala:
- Ciri fisik khusus:
- Tinggi dan postur tubuh:

PAKAIAN PERMANEN:
- Pakaian utama:
- Warna pakaian:
- Aksesori:
- Alas kaki:

KEPRIBADIAN:
- Sifat utama:
- Kebiasaan:
- Cara berbicara:
- Kelebihan:
- Kekurangan:

HUBUNGAN DENGAN TOKOH LAIN:

FUNGSI DALAM CERITA:

CATATAN KONSISTENSI:
`;

  if (currentGuide.length + characterTemplate.length > 30000) {
    setStatus(
      $('#storyBibleStatus'),
      'Batas maksimal detail karakter tercapai. Ringkas beberapa bagian terlebih dahulu.'
    );
    return;
  }

  setCharacterGuide(currentGuide + characterTemplate);

  setStatus(
    $('#storyBibleStatus'),
    'Templat karakter baru berhasil ditambahkan. Silakan lengkapi detailnya.'
  );

  $('#characterGuide')?.scrollIntoView({
    behavior: 'smooth',
    block: 'center'
  });

  $('#characterGuide')?.focus();
}

// ==========================================
// FORMAT CERITA
// ==========================================

function selectedStoryFormat() {
  return $('#storyFormat')?.value || 'single';
}

function getEpisodeCount() {
  const value = Number($('#episodeCount')?.value || 3);
  return Math.min(30, Math.max(2, Math.floor(value)));
}

function minutesToSeconds(value) {
  const minutes = Math.max(1, Math.min(60, Number(value) || 3));
  return Math.round(minutes * 60);
}

function getSingleDurationSeconds() {
  const value = Number($('#duration')?.value || 5);
  return VALID_DURATIONS.includes(value) ? value : minutesToSeconds(value);
}

function getEpisodeDurationsMinutes() {
  const inputs = document.querySelectorAll('.episode-duration-input');

  if (inputs.length) {
    return Array.from(inputs).map(input => {
      const value = Number(input.value);
      return Math.max(1, Math.min(60, Math.round(value || 3)));
    });
  }

  return Array.from({ length: getEpisodeCount() }, () => 3);
}

function getEpisodeDurationsSeconds() {
  return getEpisodeDurationsMinutes().map(minutesToSeconds);
}

function calculateTotalDuration() {
  if (selectedStoryFormat() === 'single') {
    return getSingleDurationSeconds();
  }

  return getEpisodeDurationsSeconds().reduce(
    (total, duration) => total + duration,
    0
  );
}

function formatDuration(seconds) {
  const minutes = seconds / 60;
  return Number.isInteger(minutes)
    ? `${minutes} menit`
    : `${minutes.toFixed(1)} menit`;
}

function renderEpisodeDurationInputs() {
  const container = $('#episodeDurationInputs');
  if (!container) return;

  const count = getEpisodeCount();
  const previousValues = Array.from(
    container.querySelectorAll('.episode-duration-input')
  ).map(input => input.value);

  container.innerHTML = Array.from({ length: count }, (_, index) => {
    const duration = previousValues[index] || '3';

    return `
      <div class="episode-duration-row">
        <label for="episodeDuration${index + 1}">
          Episode ${index + 1}
        </label>
        <div>
          <input
            type="number"
            class="episode-duration-input"
            id="episodeDuration${index + 1}"
            data-episode="${index + 1}"
            min="1"
            max="60"
            step="1"
            value="${escapeHTML(duration)}"
          >
          <span>menit</span>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.episode-duration-input').forEach(input => {
    input.addEventListener('input', updateStoryDuration);
    input.addEventListener('change', updateStoryDuration);
  });

  updateStoryDuration();
}

function updateStoryDuration() {
  const totalElement = $('#totalDuration');
  if (totalElement) {
    totalElement.textContent = formatDuration(calculateTotalDuration());
  }
}

function updateStoryFormatUI() {
  const format = selectedStoryFormat();
  const serialSettings = $('#serialSettings');
  const singleDuration = $('#singleDurationSettings');

  if (serialSettings) serialSettings.hidden = format !== 'serial';
  if (singleDuration) singleDuration.hidden = format !== 'single';

  if (format === 'serial') renderEpisodeDurationInputs();
  else updateStoryDuration();

  updateScriptEditorMode();
}

function getStoryStructure() {
  if (selectedStoryFormat() === 'serial') {
    const durationsMinutes = getEpisodeDurationsMinutes();
    const durationsSeconds = durationsMinutes.map(minutesToSeconds);

    return {
      type: 'serial',
      episodeCount: durationsSeconds.length,
      episodeDurations: durationsSeconds,
      episodeDuration: durationsSeconds[0],
      totalDuration: durationsSeconds.reduce((a, b) => a + b, 0)
    };
  }

  const duration = getSingleDurationSeconds();
  return { type: 'single', duration, totalDuration: duration };
}

function validateStoryDuration() {
  const structure = getStoryStructure();

  if (structure.type === 'serial') {
    if (structure.episodeCount < 2 || structure.episodeCount > 30) {
      throw new Error('Jumlah episode harus antara 2 sampai 30.');
    }

    if (structure.episodeDurations.some(
      duration => duration < 60 || duration > 3600
    )) {
      throw new Error(
        'Durasi setiap episode harus antara 1 sampai 60 menit.'
      );
    }
  }

  return structure;
}

// ==========================================
// SERIAL: NORMALISASI DAN VALIDASI DATA
// ==========================================

function cloneEpisodes(episodes) {
  return (episodes || []).map(episode => ({
    episode: episode.episode,
    title: episode.title,
    duration: episode.duration,
    script: episode.script
  }));
}

function getSerialCombinedText(episodes = serialEpisodes) {
  return episodes.map(item => [
    `EPISODE ${item.episode} — ${item.title}`,
    `Durasi: ${formatDuration(item.duration)}`,
    '',
    item.script
  ].join('\n')).join(
    '\n\n========================================\n\n'
  );
}

function extractSerialObject(result) {
  if (result && Array.isArray(result.episodes)) return result;

  if (result && typeof result.text === 'string') {
    const parsed = parseJson(result.text);
    if (Array.isArray(parsed)) return { episodes: parsed };
    return parsed;
  }

  throw new Error(
    'AI tidak mengembalikan struktur episode serial. Hasil harus berupa JSON dengan properti episodes.'
  );
}

function normalizeSerialResult(result, structure) {
  const parsed = extractSerialObject(result);
  const expectedCount = structure.episodeCount;

  if (!Array.isArray(parsed.episodes)) {
    throw new Error(
      'Struktur serial tidak valid. AI harus mengembalikan array episodes.'
    );
  }

  if (parsed.episodes.length !== expectedCount) {
    throw new Error(
      `Jumlah episode dari AI tidak sesuai. Diminta ${expectedCount} episode, tetapi AI menghasilkan ${parsed.episodes.length}. Silakan jalankan ulang.`
    );
  }

  const normalizedEpisodes = parsed.episodes.map((episode, index) => {
    const title = String(episode.title || episode.judul || '').trim();
    const script = String(
      episode.script || episode.naskah || episode.content || ''
    ).trim();

    if (!title) {
      throw new Error(`Judul episode ${index + 1} belum diisi oleh AI.`);
    }

    if (!script) {
      throw new Error(`Naskah episode ${index + 1} kosong.`);
    }

    return {
      episode: index + 1,
      title,
      duration: structure.episodeDurations[index],
      script
    };
  });

  return {
    title: String(
      parsed.title || parsed.storyTitle || selectedIdea?.title || 'Cerita Serial'
    ).trim(),
    format: 'serial',
    episodeCount: expectedCount,
    episodes: normalizedEpisodes
  };
}

// ==========================================
// SERIAL: TAMPILAN EDITOR
// ==========================================

function updateScriptEditorMode() {
  const singleEditor = $('#singleScriptEditor');
  const serialEditor = $('#serialEpisodesEditor');
  const isSerial = selectedStoryFormat() === 'serial';
  const hasSerialContent = serialEpisodes.length > 0;

  if (singleEditor) singleEditor.hidden = isSerial && hasSerialContent;
  if (serialEditor) serialEditor.hidden = !isSerial || !hasSerialContent;
}

function renderSerialEpisodes() {
  const container = $('#serialEpisodesList');
  if (!container) return;

  container.replaceChildren();

  serialEpisodes.forEach((episode, index) => {
    const card = document.createElement('article');
    card.className = 'serial-episode-card';
    card.dataset.episodeIndex = String(index);

    const header = document.createElement('div');
    header.className = 'serial-episode-header';

    const number = document.createElement('span');
    number.className = 'serial-episode-number';
    number.textContent = `EPISODE ${String(index + 1).padStart(2, '0')}`;

    const heading = document.createElement('div');
    heading.className = 'serial-episode-heading';

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'serial-episode-title-input';
    titleInput.value = episode.title;
    titleInput.maxLength = 200;
    titleInput.setAttribute('aria-label', `Judul episode ${index + 1}`);
    titleInput.placeholder = `Judul episode ${index + 1}`;

    titleInput.addEventListener('input', () => {
      serialEpisodes[index].title = titleInput.value;
    });

    const duration = document.createElement('span');
    duration.className = 'serial-episode-duration';
    duration.textContent = formatDuration(episode.duration);

    heading.append(titleInput, duration);
    header.append(number, heading);

    const body = document.createElement('div');
    body.className = 'serial-episode-body';

    const scriptLabel = document.createElement('label');
    scriptLabel.textContent = `NASKAH EPISODE ${index + 1}`;

    const scriptArea = document.createElement('textarea');
    scriptArea.className = 'serial-episode-script';
    scriptArea.value = episode.script;
    scriptArea.rows = 12;
    scriptArea.setAttribute('aria-label', `Naskah episode ${index + 1}`);

    const footer = document.createElement('div');
    footer.className = 'serial-episode-footer';

    const wordCount = document.createElement('span');
    wordCount.className = 'serial-episode-word-count';
    wordCount.textContent = `${countWords(episode.script)} kata`;

    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'secondary serial-episode-copy';
    copyButton.textContent = 'Salin episode';

    scriptArea.addEventListener('input', () => {
      serialEpisodes[index].script = scriptArea.value;
      wordCount.textContent = `${countWords(scriptArea.value)} kata`;
    });

    copyButton.addEventListener('click', async () => {
      const current = serialEpisodes[index];
      const text = [
        `EPISODE ${current.episode} — ${current.title}`,
        `Durasi: ${formatDuration(current.duration)}`,
        '',
        current.script
      ].join('\n');

      try {
        await copyText(text);
        setStatus($('#scriptStatus'), `Episode ${index + 1} berhasil disalin.`);
      } catch (error) {
        setStatus($('#scriptStatus'), `Gagal menyalin episode: ${error.message}`);
      }
    });

    footer.append(wordCount, copyButton);
    body.append(scriptLabel, scriptArea, footer);
    card.append(header, body);
    container.append(card);
  });

  updateScriptEditorMode();
}

function setSerialEpisodes(episodes, title = '') {
  serialEpisodes = cloneEpisodes(episodes);
  serialStoryTitle = title || 'Cerita Serial';
  renderSerialEpisodes();

  originalScript = getSerialCombinedText(serialEpisodes);
  improvedScript = '';
  scriptSourceMode = 'original';
}

function buildSerialCopyText() {
  return [
    (serialStoryTitle || 'Cerita Serial').toUpperCase(),
    '',
    getSerialCombinedText()
  ].join('\n');
}

// ==========================================
// UTILITAS SALIN TEKS
// ==========================================

async function copyText(value) {
  if (!String(value || '').trim()) {
    throw new Error('Tidak ada teks untuk disalin.');
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const temporary = document.createElement('textarea');
  temporary.value = value;
  temporary.style.position = 'fixed';
  temporary.style.opacity = '0';
  temporary.style.pointerEvents = 'none';

  document.body.appendChild(temporary);
  temporary.focus();
  temporary.select();

  const successful = document.execCommand('copy');
  temporary.remove();

  if (!successful) {
    throw new Error('Browser tidak mengizinkan penyalinan otomatis.');
  }
}

// ==========================================
// GAYA STORYTELLING
// ==========================================

function selectedStorytellingStyle() {
  const value = $('#storytellingStyle')?.value || 'auto';
  return STORYTELLING_STYLES.includes(value) ? value : 'auto';
}

function storytellingLabel() {
  const labels = {
    auto: 'Otomatis',
    emotional: 'Emosional',
    dramatic: 'Dramatis',
    natural: 'Natural',
    mystery: 'Misteri',
    comedy: 'Komedi',
    inspirational: 'Inspiratif'
  };

  return labels[selectedStorytellingStyle()];
}

// ==========================================
// STATUS LOCAL BRIDGE
// ==========================================

async function checkEngine() {
  try {
    const response = await fetch(`${API}/health`, {
      signal: AbortSignal.timeout(3000)
    });

    if (!response.ok) throw new Error('Mesin lokal tidak merespons.');

    const result = await response.json();

    if (statusEl) {
      statusEl.className = 'status online';
      statusEl.innerHTML = '<i></i> Mesin lokal terhubung';
    }

    setStatus(
      $('#exportMessage'),
      `Penghubung lokal aktif. Versi ${result.version || 'tersedia'}.`
    );
  } catch {
    if (statusEl) {
      statusEl.className = 'status offline';
      statusEl.innerHTML = '<i></i> Mesin lokal belum aktif';
    }

    setStatus(
      $('#exportMessage'),
      'Jalankan penghubung lokal ANIMACUAN untuk menggunakan fitur AI.'
    );
  }
}

// ==========================================
// MEMBACA JSON
// ==========================================

function parseJson(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    return JSON.parse(cleaned);
  } catch {
    // Coba mengambil objek JSON dari jawaban AI.
  }

  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error('Format hasil AI belum sesuai.');

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const char = cleaned[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;

      if (depth === 0) {
        try {
          return JSON.parse(cleaned.slice(start, i + 1));
        } catch {
          throw new Error('Data dari AI tidak dapat dibaca sebagai JSON.');
        }
      }
    }
  }

  throw new Error('Data JSON dari AI tidak lengkap.');
}

// ==========================================
// MENGHITUNG JUMLAH KATA
// ==========================================

function countWords(text) {
  const words = String(text || '').trim().match(/\S+/gu);
  return words ? words.length : 0;
}

// ==========================================
// MEMBACA DAN MEMVALIDASI 6 IDE
// ==========================================

function parseIdeas(text) {
  const parsed = parseJson(text);
  const ideas = Array.isArray(parsed) ? parsed : parsed.ideas;

  if (!Array.isArray(ideas) || ideas.length !== 6) {
    throw new Error('AI belum menghasilkan tepat 6 ide. Silakan coba lagi.');
  }

  return ideas.map((idea, index) => {
    const normalized = {
      id: index + 1,
      title: String(idea.title || '').trim(),
      synopsis: String(idea.synopsis || idea.premise || '').trim(),
      emotion: String(idea.emotion || '').trim(),
      hook: String(idea.hook || '').trim()
    };

    if (
      !normalized.title ||
      !normalized.synopsis ||
      !normalized.emotion ||
      !normalized.hook
    ) {
      throw new Error(`Data ide nomor ${index + 1} belum lengkap.`);
    }

    const wordCount = countWords(normalized.synopsis);

    if (wordCount > 30) {
      throw new Error(
        `Sinopsis ide nomor ${index + 1} memiliki ${wordCount} kata. Batas maksimal adalah 30 kata.`
      );
    }

    return normalized;
  });
}

// ==========================================
// MENAMPILKAN 6 KARTU IDE
// ==========================================

function renderIdeas() {
  const container = $('#ideaResults');
  if (!container) return;

  if (!generatedIdeas.length) {
    container.innerHTML = '';
    if ($('#ideaResultsSection')) $('#ideaResultsSection').hidden = true;
    return;
  }

  container.innerHTML = generatedIdeas.map(idea => {
    const selected = selectedIdea?.id === idea.id;

    return `
      <article
        class="idea-card ${selected ? 'selected' : ''}"
        data-idea-id="${idea.id}"
      >
        <div class="idea-card-header">
          <span class="idea-number">${String(idea.id).padStart(2, '0')}</span>
          <h3>${escapeHTML(idea.title)}</h3>
        </div>
        <p class="idea-preview">${escapeHTML(idea.synopsis)}</p>
        <p class="idea-meta">Emosi: ${escapeHTML(idea.emotion)}</p>
        <p class="idea-meta">Sinopsis: ${countWords(idea.synopsis)}/30 kata</p>
        <div class="idea-detail">
          <h4>HOOK PEMBUKA</h4>
          <p>${escapeHTML(idea.hook)}</p>
        </div>
        <button class="secondary select-idea" type="button">
          ${selected ? '✓ IDE TERPILIH' : 'PILIH IDE INI'}
        </button>
      </article>
    `;
  }).join('');

  if ($('#ideaResultsSection')) $('#ideaResultsSection').hidden = false;
}

function selectIdea(id) {
  const idea = generatedIdeas.find(item => item.id === id);
  if (!idea) return;

  selectedIdea = idea;

  setStatus($('#selectedIdeaTitle'), idea.title);
  setStatus($('#selectedIdeaSummary'), idea.synopsis);

  if ($('#selectedIdeaInfo')) $('#selectedIdeaInfo').hidden = false;

  setStatus(
    $('#scriptStatus'),
    'Ide berhasil dipilih. Atur format cerita, periksa acuan karakter, lalu susun naskah.'
  );

  if ($('#scriptButton')) $('#scriptButton').textContent = 'SUSUN NASKAH';

  renderIdeas();

  $('#selectedIdeaInfo')?.scrollIntoView({
    behavior: 'smooth',
    block: 'center'
  });
}

$('#ideaResults')?.addEventListener('click', event => {
  const card = event.target.closest('.idea-card');
  if (!card || !event.target.closest('.select-idea')) return;
  selectIdea(Number(card.dataset.ideaId));
});

// ==========================================
// KONSEP IDE TERPILIH
// ==========================================

function buildSelectedIdeaPrompt(idea) {
  return `
GENRE CERITA:
${selectedGenre()}

JUDUL:
${idea.title}

SINOPSIS:
${idea.synopsis}

EMOSI UTAMA:
${idea.emotion}

HOOK PEMBUKA:
${idea.hook}

ARAHAN TAMBAHAN:
${selectedStoryDirection() || 'Tidak ada arahan tambahan.'}

Kembangkan konsep tersebut menjadi naskah cerita lengkap.
Pertahankan inti cerita, konflik, karakter, dan emosi utamanya.
`;
}

// ==========================================
// PROMPT SERIAL UNTUK AI
// ==========================================

function buildSerialOutputInstructions(payload) {
  const durations = payload.episodeDurations || [];

  return `
ATURAN KHUSUS FORMAT SERIAL — WAJIB DIPATUHI

Buat tepat ${payload.episodeCount} episode. Tidak boleh kurang dan tidak boleh lebih.

DURASI SETIAP EPISODE:
${durations.map((duration, index) =>
    `Episode ${index + 1}: ${duration} detik (${formatDuration(duration)})`
  ).join('\n')}

STRUKTUR CERITA:
1. Episode pertama memperkenalkan cerita, tokoh, situasi, dan konflik utama secara menarik.
2. Episode berikutnya harus melanjutkan langsung kejadian dari episode sebelumnya.
3. Jangan mengulang pembukaan cerita, pengenalan tokoh, atau adegan yang sudah selesai diceritakan.
4. Setiap episode wajib memiliki perkembangan cerita yang nyata.
5. Setiap episode memiliki pembukaan, isi, dan penutup yang sesuai dengan posisi episode.
6. Episode terakhir harus memberikan penyelesaian yang memuaskan, kecuali pengguna meminta akhir menggantung.
7. Buat transisi antarepisode alami dan berkesinambungan.
8. Jangan memadatkan seluruh cerita hanya ke episode pertama.
9. Jangan mengisi episode berikutnya dengan rangkuman episode sebelumnya.
10. Setiap naskah harus cukup panjang dan sesuai durasi.
11. Gunakan bahasa Indonesia yang alami dan sesuai genre.
12. Pertahankan konsistensi nama, karakter, latar, hubungan, dan kejadian.

OUTPUT WAJIB:
Kembalikan HANYA JSON valid. Jangan gunakan markdown, code fence, pengantar, atau komentar.

Gunakan struktur berikut:
{
  "title": "Judul keseluruhan cerita",
  "format": "serial",
  "episodeCount": ${payload.episodeCount},
  "episodes": [
    {
      "episode": 1,
      "title": "Judul episode pertama",
      "duration": ${durations[0] || 180},
      "script": "Naskah lengkap episode pertama"
    }
  ]
}

Array episodes harus berisi tepat ${payload.episodeCount} objek.
Setiap objek harus memiliki properti episode, title, duration, dan script.
Nomor episode harus berurutan mulai dari 1.
`;
}

// ==========================================
// PROMPT CHATGPT UNTUK SETIAP TUGAS
// ==========================================

function buildChatGPTTaskPrompt(payload) {
  if (payload.task === 'voice-style') {
    return `
Kamu adalah sutradara pengisi suara dan ahli voice direction untuk produksi storytelling.

Analisis naskah berikut dan rekomendasikan gaya VO yang paling sesuai.
Perhatikan jenis suara, gender, perkiraan usia suara, karakter vokal, aksen,
dialek, emosi, intonasi, tempo, artikulasi, jeda, penekanan, dan cara penyampaian.

Mode suara yang diminta: ${payload.voiceMode || 'single'}
Bahasa: ${payload.language || 'id-ID'}

NASKAH:
${payload.script}

Kembalikan JSON valid saja dengan struktur:
{
  "voiceType": "Jenis suara",
  "gender": "Gender suara",
  "ageRange": "Perkiraan rentang usia suara",
  "voiceCharacter": "Karakter vokal",
  "accent": "Aksen atau dialek",
  "emotion": "Emosi utama",
  "intonation": "Pola intonasi",
  "pace": "Tempo bicara",
  "articulation": "Artikulasi",
  "pauses": "Arahan jeda",
  "emphasis": "Kata atau bagian yang perlu ditekankan",
  "delivery": "Cara penyampaian",
  "narrator": "Karakter narator",
  "speakers": [],
  "ttsInstruction": "Instruksi praktis untuk TTS",
  "summary": "Ringkasan rekomendasi"
}
Jangan mengarang dialog atau mengubah isi cerita.
`;
  }

  if (payload.task === 'clean-voice-script') {
    return `
Kamu adalah editor naskah voice-over profesional.

TUGAS:
Bersihkan naskah di bawah menjadi teks yang benar-benar akan diucapkan narator
dan para tokoh.

HAPUS:
- Judul episode dan judul bab yang bukan bagian dari ucapan.
- Label adegan, nomor scene, dan penanda produksi.
- Arahan visual, deskripsi kamera, angle, framing, dan gerakan kamera.
- Deskripsi tindakan visual yang tidak diucapkan.
- Keterangan musik, efek suara, suasana, dan suara latar.
- Timestamp, catatan editor, dan instruksi produksi.
- Catatan dalam tanda kurung yang bukan dialog yang diucapkan.

PERTAHANKAN:
- Semua narasi orang pertama maupun orang ketiga.
- Semua dialog tokoh, termasuk nama pembicara jika diperlukan.
- Kalimat yang memang dimaksudkan untuk dibacakan.
- Urutan cerita, pilihan kata, bahasa daerah, dan makna asli.
- Jeda paragraf yang membantu pembacaan.

JANGAN:
- Meringkas atau menulis ulang cerita.
- Mengubah dialog.
- Mengubah nama tokoh.
- Menambahkan kalimat baru.
- Mengubah deskripsi tindakan visual menjadi narasi.
- Menghapus kalimat narasi hanya karena menggunakan kata kerja tindakan jika kalimat itu memang bagian dari narasi yang dibacakan.

Bahasa: ${payload.language || 'id-ID'}
Mode suara: ${payload.voiceMode || 'single'}

NASKAH:
${payload.script}

Kembalikan hanya naskah VO bersih. Tanpa judul, pengantar, catatan, atau penjelasan.
`;
  }

  const common = `
Kamu adalah penulis naskah profesional untuk produksi video animasi dan storytelling.

KONTEKS PROYEK ANIMACUAN
Genre: ${payload.genre}
Arahan cerita: ${payload.storyDirection || 'Tidak ada arahan tambahan.'}
Gaya visual: ${payload.style}
Format video: ${payload.format}
Format cerita: ${payload.storyFormat}
Durasi total: ${formatDuration(payload.duration)}
Jumlah episode: ${payload.episodeCount}
Durasi episode: ${
    payload.episodeDurations?.length
      ? payload.episodeDurations.map(formatDuration).join(', ')
      : formatDuration(payload.episodeDuration || payload.duration)
  }
Gaya storytelling: ${storytellingLabel()}
Acuan karakter:
${payload.characterGuide || 'Belum ada. Buat karakter yang sesuai kebutuhan cerita.'}
`;

  if (payload.task === 'ideas') {
    return `
${common}

TUGAS:
Buat tepat ENAM ide cerita yang berbeda dan menarik untuk video.

Gambaran awal dari pengguna:
${payload.storyDirection}

Setiap ide wajib memiliki:
- title: judul yang kuat dan mudah diingat.
- synopsis: sinopsis singkat, maksimal 30 kata.
- emotion: emosi utama.
- hook: kalimat atau adegan pembuka.

ATURAN SINOPSIS:
1. Setiap synopsis maksimal 30 kata.
2. Batas 30 kata berlaku untuk masing-masing ide.
3. Buat sinopsis padat, jelas, dan langsung menjelaskan premis serta konflik.
4. Jangan memasukkan seluruh alur cerita.
5. Hitung jumlah kata setiap synopsis sebelum mengirim hasil.
6. Jika lebih dari 30 kata, ringkas kembali.

ATURAN IDE:
- Buat tepat enam ide.
- Setiap ide harus memiliki premis dan konflik berbeda.
- Sesuaikan dengan genre dan arahan pengguna.

OUTPUT:
Kembalikan hanya JSON valid tanpa markdown, code fence, atau penjelasan.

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

  if (payload.task === 'improve-script') {
    if (payload.storyFormat === 'serial') {
      return `
${common}

TUGAS:
Perbaiki naskah serial berikut. Pertahankan struktur episode.

DATA SERIAL ASLI:
${payload.script}

ATURAN:
1. Pertahankan tepat ${payload.episodeCount} episode.
2. Jangan menggabungkan atau memecah episode.
3. Pertahankan urutan dan kesinambungan kejadian.
4. Pertahankan inti cerita, konflik, karakter, hubungan, dan kejadian penting.
5. Perbaiki alur, transisi, ritme, dialog, dan emosi.
6. Jangan mengulang pembukaan cerita.
7. Pastikan setiap episode memiliki perkembangan cerita.
8. Sesuaikan panjang naskah dengan durasi.
9. Jangan memberikan analisis atau komentar.

${buildSerialOutputInstructions(payload)}

Kembalikan seluruh episode dalam JSON.
`;
    }

    return `
${common}

TUGAS:
Perbaiki naskah berikut agar lebih kuat, emosional, runtut, dan menarik.

NASKAH ASLI:
${payload.script}

Ketentuan:
- Pertahankan inti cerita dan kejadian penting.
- Perbaiki alur, transisi, ritme, dan pilihan kata.
- Perkuat emosi tanpa berlebihan.
- Buat pembukaan lebih menarik.
- Perbaiki dialog agar terdengar alami.
- Jangan mengarang perubahan besar.
- Sesuaikan panjang naskah dengan durasi.
- Jangan memberikan analisis atau komentar.
- Kembalikan hanya naskah hasil perbaikan.
`;
  }

  if (payload.task === 'characters') {
    return `
${common}

TUGAS:
Buat dokumen detail karakter dan acuan konsistensi.

GAMBARAN CERITA:
${payload.idea}

NASKAH:
${payload.script || 'Belum tersedia.'}

DETAIL KARAKTER YANG SUDAH DIMILIKI:
${payload.characterGuide || 'Belum tersedia.'}

Untuk setiap karakter jelaskan:
1. Nama dan peran.
2. Usia dan latar belakang.
3. Penampilan fisik.
4. Warna kulit dan ciri wajah.
5. Rambut atau penutup kepala.
6. Pakaian permanen secara rinci.
7. Kepribadian dan cara berbicara.
8. Hubungan dengan karakter lain.
9. Fungsi dalam cerita.
10. Aturan konsistensi.

Pertahankan detail karakter yang sudah ditentukan pengguna.
Jangan mengubah nama, hubungan, pakaian, atau ciri yang sudah dikunci.
Berikan dokumen lengkap dalam bahasa Indonesia tanpa pengantar.
`;
  }

  if (payload.storyFormat === 'serial') {
    return `
${common}

TUGAS:
Susun cerita serial lengkap berdasarkan ide pengguna.

IDE CERITA:
${payload.idea}

${buildSerialOutputInstructions(payload)}

PANDUAN:
- Buat alur kuat, runtut, dan mudah dipahami.
- Bangun konflik secara bertahap.
- Buat pembukaan episode pertama menarik.
- Kembangkan karakter secara konsisten.
- Gunakan dialog hidup dan alami.
- Pastikan hubungan antarepisode terasa sebagai satu cerita.
- Jangan mengulang adegan atau informasi.
- Jangan mengakhiri cerita terlalu cepat.

Kembalikan hanya JSON valid.
`;
  }

  return `
${common}

TUGAS:
Susun naskah cerita lengkap berdasarkan informasi berikut.

IDE CERITA:
${payload.idea}

Ketentuan:
- Buat alur runtut dan mudah dipahami.
- Buat hook kuat pada pembukaan.
- Kembangkan konflik bertahap.
- Bangun emosi penonton secara alami.
- Gunakan dialog hidup dan tidak kaku.
- Pertahankan konsistensi karakter.
- Sesuaikan dengan genre, format, dan durasi.
- Hindari pengulangan.
- Jangan memberikan analisis atau komentar.

Kembalikan hanya naskah lengkap dalam bahasa Indonesia.
`;
}

// ==========================================
// STATUS PROSES
// ==========================================

function setBusy(button, state, label) {
  if (!button) return;

  button.disabled = state;

  if (state) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label;
  } else {
    button.textContent =
      button.dataset.originalLabel || button.textContent;
  }
}

// ==========================================
// DETAIL KARAKTER OTOMATIS
// ==========================================

function getCharacterGenerationIdea() {
  if (selectedIdea) return buildSelectedIdeaPrompt(selectedIdea);
  return $('#idea')?.value.trim() || '';
}

async function generateCharacterDetails() {
  if (busy) return;
  if (!requireAvailableAI($('#storyBibleStatus'))) return;

  const idea = getCharacterGenerationIdea();
  const genre = selectedGenre();

  const script = selectedStoryFormat() === 'serial' && serialEpisodes.length
    ? getSerialCombinedText()
    : ($('#script')?.value.trim() || '');

  const existingGuide = getCharacterGuide();

  if (!idea && !script) {
    setStatus(
      $('#storyBibleStatus'),
      'Pilih ide cerita atau tuliskan gambaran cerita terlebih dahulu.'
    );
    $('#idea')?.focus();
    return;
  }

  if (!genre) {
    setStatus($('#storyBibleStatus'), 'Pilih genre cerita terlebih dahulu.');
    $('#genreSelect')?.focus();
    return;
  }

  const button = $('#generateCharacterDetailsButton');

  if (!button) {
    setStatus($('#storyBibleStatus'), 'Tombol DETAIL OTOMATIS tidak ditemukan.');
    return;
  }

  busy = true;
  button.disabled = true;

  const originalLabel = button.textContent;
  button.textContent = 'SEDANG MEMBANGUN KARAKTER...';

  const addButton = $('#addCharacterButton');
  if (addButton) addButton.disabled = true;

  setStatus(
    $('#storyBibleStatus'),
    `${selectedAIProvider === 'chatgpt' ? 'ChatGPT' : 'Gemini'} sedang menyusun detail karakter...`
  );

  try {
    const payload = {
      provider: selectedAIProvider,
      task: 'characters',
      idea,
      genre,
      storyDirection: selectedStoryDirection(),
      format: selectedVisualFormat(),
      style: selectedStyle(),
      storyFormat: selectedStoryFormat(),
      duration: calculateTotalDuration(),
      episodeCount: getEpisodeCount(),
      episodeDurations: getEpisodeDurationsSeconds(),
      episodeDuration: getEpisodeDurationsSeconds()[0],
      script,
      characterGuide: existingGuide
    };

    let result;

    if (selectedAIProvider === 'chatgpt') {
      result = await generateWithChatGPT(
        buildChatGPTTaskPrompt(payload)
      );
    } else {
      result = await apiRequest(
        '/characters/generate',
        jsonBody({ ...payload, apiKey: getApiKeyInput() }),
        660000
      );
    }

    if (typeof result.characterGuide === 'string' &&
        result.characterGuide.trim()) {
      setCharacterGuide(result.characterGuide);
    } else if (typeof result.text === 'string' && result.text.trim()) {
      setCharacterGuide(result.text);
    } else {
      throw new Error('AI belum mengembalikan detail karakter yang dapat digunakan.');
    }

    setStatus(
      $('#storyBibleStatus'),
      'Detail karakter berhasil dibuat. Periksa dan edit hasilnya sebelum menyusun naskah.'
    );
  } catch (error) {
    handleAIError(error, $('#storyBibleStatus'));
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = originalLabel;
    if (addButton) addButton.disabled = false;
  }
}

// ==========================================
// GENERATE IDE, NASKAH, DAN PERBAIKAN
// ==========================================

async function generate(task) {
  if (busy) return;

  const status = task === 'ideas' ? $('#ideaStatus') : $('#scriptStatus');
  if (!requireAvailableAI(status)) return;

  const originalIdea = $('#idea')?.value.trim() || '';
  const selectedFormatIsSerial = selectedStoryFormat() === 'serial';
  const hasSerialEpisodes = serialEpisodes.length > 0;

  if (task === 'ideas') {
    if (!validateGenre()) return;

    if (!originalIdea) {
      setStatus(status, 'Tulis gambaran ide cerita terlebih dahulu.');
      $('#idea')?.focus();
      return;
    }
  }

  if (task === 'script' && !selectedIdea && !originalIdea) {
    setStatus(status, 'Pilih salah satu ide atau tulis ide cerita terlebih dahulu.');
    return;
  }

  // Genre hanya wajib untuk membuat ide atau naskah baru.
  // Perbaikan selalu bekerja dari naskah aktif, tanpa kembali ke tahap awal.
  if (task === 'script' && !validateGenre()) return;

  let improvementUsesSerial = false;
  let storyStructure;

  if (task === 'improve-script') {
    improvementUsesSerial = selectedFormatIsSerial && hasSerialEpisodes;

    if (improvementUsesSerial) {
      const episodeDurations = serialEpisodes.map(episode =>
        Math.max(60, Number(episode.duration) || 180)
      );

      storyStructure = {
        type: 'serial',
        episodeCount: serialEpisodes.length,
        episodeDurations,
        episodeDuration: episodeDurations[0],
        totalDuration: episodeDurations.reduce((total, value) => total + value, 0)
      };
    } else {
      const manualScript = $('#script')?.value.trim() || '';

      if (!manualScript) {
        setStatus(
          status,
          'Tempel atau tulis naskah sendiri di Editor Naskah Utama terlebih dahulu.'
        );
        $('#script')?.focus();
        return;
      }

      // Naskah tempelan diperlakukan sebagai satu naskah mandiri,
      // meskipun pilihan format sebelumnya masih berada pada mode serial.
      const duration = getSingleDurationSeconds();
      storyStructure = {
        type: 'single',
        duration,
        totalDuration: duration
      };
    }
  } else {
    try {
      storyStructure = validateStoryDuration();
    } catch (error) {
      setStatus(status, error.message);
      return;
    }
  }

  let idea = originalIdea;
  if (task === 'script' && selectedIdea) {
    idea = buildSelectedIdeaPrompt(selectedIdea);
  }

  const button = task === 'ideas'
    ? $('#ideaButton')
    : task === 'improve-script'
      ? $('#improveScriptButton')
      : $('#scriptButton');

  if (!button) return;

  busy = true;

  const originalLabel = button.textContent;
  button.disabled = true;

  const aiName = selectedAIProvider === 'chatgpt' ? 'ChatGPT' : 'Gemini';

  button.textContent = task === 'ideas'
    ? `Sedang mengembangkan 6 ide dengan ${aiName}...`
    : task === 'improve-script'
      ? `Sedang memperbaiki naskah dengan ${aiName}...`
      : `Sedang menyusun naskah dengan ${aiName}...`;

  setStatus(
    status,
    task === 'ideas'
      ? `${aiName} sedang membuat enam ide berbeda. Setiap sinopsis maksimal 30 kata.`
      : task === 'improve-script'
        ? `${aiName} sedang memperbaiki naskah yang aktif. Tidak perlu memilih genre atau mengulang tahapan awal.`
        : storyStructure.type === 'serial'
          ? `${aiName} sedang menyusun ${storyStructure.episodeCount} episode yang saling berkesinambungan.`
          : `${aiName} sedang menyusun naskah berdasarkan ide, format, dan acuan karakter.`
  );

  try {
    const payload = {
      provider: selectedAIProvider,
      task,
      idea,
      // Metadata genre hanya menjadi konteks opsional saat memperbaiki naskah.
      genre: selectedGenre() || 'Tidak ditentukan',
      storyDirection: selectedStoryDirection(),
      style: selectedStyle(),
      format: selectedVisualFormat(),
      duration: storyStructure.totalDuration,
      storyFormat: storyStructure.type,
      episodeCount: storyStructure.episodeCount || 1,
      episodeDuration: storyStructure.episodeDuration || storyStructure.duration,
      episodeDurations: storyStructure.episodeDurations || [],
      storytellingStyle: selectedStorytellingStyle(),
      characterGuide: getCharacterGuide()
    };

    if (task === 'ideas') {
      payload.storyDirection = [
        originalIdea,
        selectedStoryDirection()
      ].filter(Boolean).join('\n\nArahan tambahan:\n');
    }

    if (task === 'improve-script') {
      if (improvementUsesSerial) {
        payload.script = JSON.stringify({
          title: serialStoryTitle,
          format: 'serial',
          episodeCount: serialEpisodes.length,
          episodes: serialEpisodes
        }, null, 2);
      } else {
        payload.script = $('#script').value.trim();
        // Simpan persis naskah yang sedang diperbaiki sebagai sumber asli.
        if (scriptSourceMode !== 'improved' || !originalScript) {
          originalScript = payload.script;
        }
      }
    }

    let result;

    if (selectedAIProvider === 'chatgpt') {
      result = await generateWithChatGPT(buildChatGPTTaskPrompt(payload));
    } else {
      result = await apiRequest(
        '/generate',
        jsonBody({ ...payload, apiKey: getApiKeyInput() }),
        660000
      );
    }

    if (task === 'ideas') {
      const text = typeof result.text === 'string'
        ? result.text
        : JSON.stringify(result);

      if (!text.trim()) throw new Error('AI mengembalikan jawaban kosong.');

      generatedIdeas = parseIdeas(text);
      selectedIdea = null;

      if ($('#selectedIdeaInfo')) $('#selectedIdeaInfo').hidden = true;
      renderIdeas();

      setStatus(
        status,
        `Berhasil! Enam ide cerita dari ${aiName} sudah tersedia. Semua sinopsis memenuhi batas maksimal 30 kata. Pilih ide yang kamu sukai.`
      );
    } else if (task === 'improve-script' && improvementUsesSerial) {
      const normalized = normalizeSerialResult(result, storyStructure);

      originalSerialEpisodes = originalSerialEpisodes.length
        ? originalSerialEpisodes
        : cloneEpisodes(serialEpisodes);

      improvedSerialEpisodes = cloneEpisodes(normalized.episodes);
      serialStoryTitle = normalized.title;
      serialEpisodes = cloneEpisodes(improvedSerialEpisodes);
      improvedScript = getSerialCombinedText(serialEpisodes);
      scriptSourceMode = 'improved';
      renderSerialEpisodes();

      setStatus(
        status,
        `${aiName} berhasil memperbaiki ${serialEpisodes.length} episode. Naskah serial asli tetap tersimpan.`
      );
    } else if (task === 'improve-script') {
      const improvedText = typeof result.text === 'string'
        ? result.text.trim()
        : typeof result.improvedScript === 'string'
          ? result.improvedScript.trim()
          : '';

      if (!improvedText) {
        throw new Error('AI tidak mengembalikan naskah hasil perbaikan.');
      }

      if (!originalScript) originalScript = $('#script').value;
      improvedScript = improvedText;
      $('#script').value = improvedScript;
      scriptSourceMode = 'improved';

      setStatus(
        status,
        `Naskah berhasil diperbaiki oleh ${aiName}. Naskah asli tetap tersimpan terpisah.`
      );
    } else if (storyStructure.type === 'serial') {
      const normalized = normalizeSerialResult(result, storyStructure);

      originalSerialEpisodes = cloneEpisodes(normalized.episodes);
      improvedSerialEpisodes = [];
      serialStoryTitle = normalized.title;

      setSerialEpisodes(normalized.episodes, normalized.title);

      setStatus(
        status,
        `Berhasil! ${serialEpisodes.length} episode serial telah dibuat oleh ${aiName}.`
      );
    } else {
      if (!result.text?.trim()) {
        throw new Error('AI mengembalikan jawaban kosong.');
      }

      originalScript = result.text;
      improvedScript = '';
      $('#script').value = originalScript;
      scriptSourceMode = 'original';

      setStatus(
        status,
        `Naskah berhasil disusun oleh ${aiName}. Naskah awal telah disimpan terpisah.`
      );
    }

    updateScriptEditorMode();
  } catch (error) {
    handleAIError(error, status);
  } finally {
    busy = false;
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

// ==========================================
// AKTIFKAN NASKAH SENDIRI DARI EDITOR
// ==========================================

function useOwnScript() {
  if (selectedStoryFormat() === 'serial' && serialEpisodes.length > 0) {
    setStatus(
      $('#scriptStatus'),
      'Editor serial sedang aktif. Ubah format cerita ke Satu Cerita untuk memakai naskah tempelan di editor utama.'
    );
    return;
  }

  const script = $('#script')?.value.trim() || '';

  if (!script) {
    setStatus(
      $('#scriptStatus'),
      'Tempel atau tulis naskah sendiri di Editor Naskah Utama terlebih dahulu.'
    );
    $('#script')?.focus();
    return;
  }

  // Naskah yang sedang ditempel menjadi sumber asli untuk proses perbaikan.
  originalScript = script;
  improvedScript = '';
  scriptSourceMode = 'original';

  setStatus(
    $('#scriptStatus'),
    'Naskah sendiri berhasil diaktifkan. Sekarang klik PERBAIKI STORYTELLING DAN EMOSI jika ingin menyempurnakannya.'
  );
}

// ==========================================
// PULIHKAN NASKAH ASLI HASIL AI
// ==========================================

function useOriginalScript() {
  if (selectedStoryFormat() === 'serial') {
    if (!originalSerialEpisodes.length) {
      setStatus(
        $('#scriptStatus'),
        'Belum ada salinan episode asli yang dapat dipulihkan.'
      );
      return;
    }

    serialEpisodes = cloneEpisodes(originalSerialEpisodes);
    improvedSerialEpisodes = [];
    renderSerialEpisodes();

    originalScript = getSerialCombinedText(serialEpisodes);
    improvedScript = '';
    scriptSourceMode = 'original';

    setStatus(
      $('#scriptStatus'),
      'Naskah serial asli berhasil dipulihkan. Hasil perbaikan tetap terpisah.'
    );
    return;
  }

  if (!originalScript) {
    setStatus(
      $('#scriptStatus'),
      'Belum ada salinan naskah asli yang dapat dipulihkan.'
    );
    return;
  }

  $('#script').value = originalScript;
  scriptSourceMode = 'original';

  setStatus(
    $('#scriptStatus'),
    'Naskah asli berhasil dipulihkan. Hasil perbaikan AI tetap tersimpan terpisah.'
  );
}

// ==========================================
// VO STUDIO: SUMBER NASKAH
// ==========================================

function getVoiceOverSource() {
  const sourceMode = $('#voiceOverSource')?.value || 'auto';
  const isSerial = selectedStoryFormat() === 'serial';
  const hasSerial = serialEpisodes.length > 0;

  if (sourceMode === 'serial-all' && (!isSerial || !hasSerial)) {
    throw new Error('Tidak ada naskah serial untuk diproses.');
  }

  const useAllEpisodes = hasSerial &&
    isSerial &&
    (sourceMode === 'serial-all' ||
      (sourceMode === 'auto' && isSerial));

  if (useAllEpisodes) {
    return {
      type: 'serial',
      title: serialStoryTitle || 'Cerita Serial',
      episodes: cloneEpisodes(serialEpisodes)
    };
  }

  let script = $('#script')?.value.trim() || '';

  if (!script) {
    script = scriptSourceMode === 'improved'
      ? improvedScript
      : originalScript;
  }

  if (!script.trim()) {
    throw new Error('Naskah belum tersedia. Susun atau tempel naskah terlebih dahulu.');
  }

  return {
    type: 'single',
    title: 'Voice Over',
    script
  };
}

function getVoiceOverSourceText() {
  const source = getVoiceOverSource();

  if (source.type === 'single') return source.script;

  return source.episodes.map(episode => [
    `EPISODE ${episode.episode} — ${episode.title}`,
    episode.script
  ].join('\n')).join('\n\n');
}

function getVoiceOverLanguage() {
  return $('#voiceOverLanguage')?.value || 'id-ID';
}

function getVoiceOverMode() {
  return $('#voiceOverMode')?.value || 'single';
}

function getVoiceOverVoice() {
  return $('#voiceOverVoice')?.value || 'Kore';
}

function getVoiceOverStyle() {
  return $('#voiceOverStyle')?.value.trim() || '';
}

function setVoiceOverText(element, value) {
  if (!element) return;

  if ('value' in element) element.value = value;
  else element.textContent = value;
}

function getVoiceOverScript() {
  const edited = $('#voiceOverScript')?.value.trim();
  return edited || cleanedVoiceScript || getVoiceOverSourceText();
}

// ==========================================
// VO STUDIO: ANALISIS GAYA SUARA
// ==========================================

function formatVoiceStyleResult(data) {
  if (typeof data === 'string') return data;

  const labels = [
    ['voiceType', 'Jenis suara'],
    ['gender', 'Gender suara'],
    ['ageRange', 'Rentang usia suara'],
    ['voiceCharacter', 'Karakter vokal'],
    ['accent', 'Aksen / dialek'],
    ['emotion', 'Emosi'],
    ['intonation', 'Intonasi'],
    ['pace', 'Tempo'],
    ['articulation', 'Artikulasi'],
    ['pauses', 'Jeda'],
    ['emphasis', 'Penekanan'],
    ['delivery', 'Cara penyampaian'],
    ['narrator', 'Karakter narator'],
    ['summary', 'Ringkasan']
  ];

  return labels
    .filter(([key]) => data?.[key])
    .map(([key, label]) => `${label}: ${data[key]}`)
    .join('\n\n');
}

async function requestVoiceOverAI(task, script) {
  const payload = {
    provider: selectedAIProvider,
    task,
    script,
    language: getVoiceOverLanguage(),
    voiceMode: getVoiceOverMode()
  };

  if (selectedAIProvider === 'chatgpt') {
    return generateWithChatGPT(buildChatGPTTaskPrompt(payload));
  }

  return apiRequest(
    '/generate',
    jsonBody({ ...payload, apiKey: getApiKeyInput() }),
    240000
  );
}

async function analyzeVoiceStyle() {
  const button = $('#analyzeVoiceStyleButton');
  const status = $('#voiceOverStatus');

  if (busy) return;
  if (!requireAvailableAI(status)) return;

  try {
    const script = getVoiceOverSourceText();

    if (!script.trim()) {
      throw new Error('Naskah untuk dianalisis masih kosong.');
    }

    busy = true;
    setBusy(button, true, 'MENGANALISIS GAYA VO...');
    setStatus(status, 'AI sedang menganalisis karakter dan gaya pembacaan naskah...');

    const result = await requestVoiceOverAI('voice-style', script);

    let data = result;

    if (typeof result.text === 'string') {
      try {
        data = parseJson(result.text);
      } catch {
        throw new Error('Hasil analisis gaya VO tidak berbentuk JSON yang valid.');
      }
    }

    voiceStyleData = data;

    const formatted = formatVoiceStyleResult(data);
    setVoiceOverText($('#voiceStyleResult'), formatted);

    if (data.ttsInstruction && $('#voiceOverStyle')) {
      $('#voiceOverStyle').value = data.ttsInstruction;
    }

    setStatus(status, 'Analisis gaya VO selesai. Periksa dan edit rekomendasinya sebelum membuat audio.');
  } catch (error) {
    handleAIError(error, status);
  } finally {
    busy = false;
    setBusy(button, false);
  }
}

// ==========================================
// VO STUDIO: PEMBERSIHAN NASKAH
// ==========================================

async function cleanVoiceOverScript() {
  const button = $('#cleanVoiceScriptButton');
  const status = $('#voiceOverStatus');

  if (busy) return;
  if (!requireAvailableAI(status)) return;

  try {
    const script = getVoiceOverSourceText();

    if (!script.trim()) {
      throw new Error('Naskah untuk dibersihkan masih kosong.');
    }

    busy = true;
    setBusy(button, true, 'MEMBERSIHKAN NASKAH...');
    setStatus(status, 'AI sedang memisahkan narasi dan dialog dari arahan visual...');

    const result = await requestVoiceOverAI('clean-voice-script', script);

    let cleaned = '';

    if (typeof result.cleanedScript === 'string') {
      cleaned = result.cleanedScript.trim();
    } else if (typeof result.text === 'string') {
      cleaned = result.text.trim();
    }

    if (!cleaned) {
      throw new Error('AI tidak mengembalikan naskah VO yang dapat digunakan.');
    }

    cleanedVoiceScript = cleaned;
    setVoiceOverText($('#voiceOverScript'), cleaned);

    const notes = Array.isArray(result.notes) && result.notes.length
      ? ` Catatan: ${result.notes.join('; ')}.`
      : '';

    setStatus(
      status,
      `Pembersihan selesai. Naskah VO siap diperiksa dan diedit.${notes}`
    );
  } catch (error) {
    handleAIError(error, status);
  } finally {
    busy = false;
    setBusy(button, false);
  }
}

// ==========================================
// VO STUDIO: SALIN HASIL
// ==========================================

async function copyVoiceStyle() {
  const element = $('#voiceStyleResult');
  const value = element && 'value' in element
    ? element.value
    : element?.textContent || '';

  try {
    await copyText(value);
    setStatus($('#voiceOverStatus'), 'Rekomendasi gaya VO berhasil disalin.');
  } catch (error) {
    setStatus($('#voiceOverStatus'), error.message);
  }
}

async function copyVoiceScript() {
  try {
    await copyText(getVoiceOverScript());
    setStatus($('#voiceOverStatus'), 'Naskah VO berhasil disalin.');
  } catch (error) {
    setStatus($('#voiceOverStatus'), error.message);
  }
}

// ==========================================
// VO STUDIO: MULTI-SPEAKER
// ==========================================

function parseMultiSpeakerScript(script) {
  const lines = String(script || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const turns = [];
  const speakers = [];
  let currentSpeaker = null;

  for (const line of lines) {
    const match = line.match(/^([^:\n]{1,60}):\s*(.+)$/);

    if (match) {
      const suppliedName = match[1].trim();
      const existingName = speakers.find(
        name => name.toLocaleLowerCase() === suppliedName.toLocaleLowerCase()
      );
      const name = existingName || suppliedName;
      const text = match[2].trim();

      if (!existingName) speakers.push(name);
      currentSpeaker = name;

      const previous = turns[turns.length - 1];
      if (previous && previous.speaker === name) {
        previous.text += ` ${text}`;
      } else {
        turns.push({ speaker: name, text });
      }
      continue;
    }

    if (currentSpeaker) {
      const previous = turns[turns.length - 1];

      if (previous && previous.speaker === currentSpeaker) {
        previous.text += ` ${line}`;
      } else {
        turns.push({ speaker: currentSpeaker, text: line });
      }
    } else {
      // Narasi tanpa label sebelum dialog pertama mengikuti pembicara pertama,
      // sama seperti perilaku versi sebelumnya.
      turns.push({ speaker: null, text: line });
    }
  }

  if (!speakers.length) {
    throw new Error(
      'Belum ditemukan nama pembicara. Gunakan format "Nama: dialog" untuk setiap karakter.'
    );
  }

  if (speakers.length > GEMINI_PREBUILT_VOICES.length) {
    throw new Error(
      `Ditemukan ${speakers.length} pembicara. Saat ini katalog menyediakan maksimal ${GEMINI_PREBUILT_VOICES.length} voice unik untuk satu naskah.`
    );
  }

  const firstSpeaker = speakers[0];

  for (const turn of turns) {
    if (!turn.speaker) turn.speaker = firstSpeaker;
  }

  const normalizedTurns = turns.filter(turn => turn.text.trim());

  if (!normalizedTurns.length) {
    throw new Error('Tidak ada dialog yang dapat dibuat menjadi audio.');
  }

  if (normalizedTurns.length > TTS_MAX_MULTI_TURNS) {
    throw new Error(
      `Terlalu banyak giliran dialog. Batas saat ini ${TTS_MAX_MULTI_TURNS} giliran per episode.`
    );
  }

  return {
    turns: normalizedTurns,
    speakers
  };
}

function buildMultiSpeakerVoiceMap(speakerNames) {
  const preferredVoice = getVoiceOverVoice();
  const voicePool = [preferredVoice, ...GEMINI_PREBUILT_VOICES]
    .filter((voice, index, list) =>
      Boolean(voice) && list.findIndex(
        item => item.toLocaleLowerCase() === voice.toLocaleLowerCase()
      ) === index
    );

  if (speakerNames.length > voicePool.length) {
    throw new Error(
      `Jumlah karakter (${speakerNames.length}) melebihi jumlah voice unik yang tersedia (${voicePool.length}).`
    );
  }

  const assignments = {};
  speakerNames.forEach((speaker, index) => {
    assignments[speaker] = voicePool[index];
  });

  return assignments;
}

function collectMultiSpeakerNames(scripts) {
  const names = [];

  for (const script of scripts) {
    const parsed = parseMultiSpeakerScript(script);

    for (const speaker of parsed.speakers) {
      const exists = names.some(
        name => name.toLocaleLowerCase() === speaker.toLocaleLowerCase()
      );
      if (!exists) names.push(speaker);
    }
  }

  return names;
}

function formatMultiSpeakerAssignment(voiceMap) {
  return Object.entries(voiceMap)
    .map(([speaker, voice]) => `${speaker} = ${voice}`)
    .join(' | ');
}

// ==========================================
// VO STUDIO: AUDIO BASE64 DAN WAV
// ==========================================

function base64ToBlob(base64, mimeType = 'audio/wav') {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new Blob([bytes], { type: mimeType });
}

function blobToArrayBuffer(blob) {
  return blob.arrayBuffer();
}

function readFourCC(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

async function extractWavData(blob) {
  const buffer = await blobToArrayBuffer(blob);
  const view = new DataView(buffer);

  if (
    buffer.byteLength < 44 ||
    readFourCC(view, 0) !== 'RIFF' ||
    readFourCC(view, 8) !== 'WAVE'
  ) {
    throw new Error('Audio tidak memiliki struktur WAV yang valid.');
  }

  let offset = 12;
  let formatChunk = null;
  let dataChunk = null;

  while (offset + 8 <= buffer.byteLength) {
    const id = readFourCC(view, offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;

    if (start + size > buffer.byteLength) {
      throw new Error('Struktur WAV tidak lengkap.');
    }

    if (id === 'fmt ') {
      formatChunk = new Uint8Array(buffer.slice(start, start + size));
    }

    if (id === 'data') {
      dataChunk = new Uint8Array(buffer.slice(start, start + size));
    }

    offset = start + size + (size % 2);
  }

  if (!formatChunk || !dataChunk) {
    throw new Error('WAV tidak memiliki chunk format atau data.');
  }

  return { formatChunk, dataChunk };
}

function createMergedWav(formatChunk, dataChunks) {
  const dataLength = dataChunks.reduce(
    (total, chunk) => total + chunk.length,
    0
  );

  const padding = dataLength % 2;
  const buffer = new ArrayBuffer(12 + 8 + formatChunk.length + 8 + dataLength + padding);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  function writeFourCC(offset, value) {
    for (let i = 0; i < 4; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  }

  writeFourCC(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  writeFourCC(8, 'WAVE');

  writeFourCC(12, 'fmt ');
  view.setUint32(16, formatChunk.length, true);
  bytes.set(formatChunk, 20);

  const dataHeaderOffset = 20 + formatChunk.length;
  writeFourCC(dataHeaderOffset, 'data');
  view.setUint32(dataHeaderOffset + 4, dataLength, true);

  let position = dataHeaderOffset + 8;

  for (const chunk of dataChunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function mergeWavBlobs(blobs) {
  if (!blobs.length) throw new Error('Tidak ada audio untuk digabungkan.');

  const parsed = [];

  for (const blob of blobs) {
    parsed.push(await extractWavData(blob));
  }

  const referenceFormat = parsed[0].formatChunk;

  for (const item of parsed.slice(1)) {
    if (
      item.formatChunk.length !== referenceFormat.length ||
      item.formatChunk.some((value, index) => value !== referenceFormat[index])
    ) {
      throw new Error(
        'Format WAV antar-episode berbeda. Audio tidak dapat digabungkan dengan aman.'
      );
    }
  }

  return createMergedWav(
    referenceFormat,
    parsed.map(item => item.dataChunk)
  );
}

// ==========================================
// VO STUDIO: REQUEST GENERATE TTS
// ==========================================

async function requestTTS(payload) {
  return apiRequest(
    '/tts/generate',
    jsonBody({
      ...payload,
      apiKey: getApiKeyInput()
    }),
    TTS_TIMEOUT
  );
}

async function generateSingleTTS(script) {
  if (script.length > TTS_MAX_TEXT_LENGTH) {
    throw new Error(
      `Naskah terlalu panjang untuk satu permintaan TTS. Batas saat ini ${TTS_MAX_TEXT_LENGTH.toLocaleString('id-ID')} karakter.`
    );
  }

  return requestTTS({
    mode: 'single',
    script,
    voice: getVoiceOverVoice(),
    languageCode: getVoiceOverLanguage(),
    style: getVoiceOverStyle()
  });
}

async function generateMultiTTS(script, sharedVoiceMap = null, contextLabel = '') {
  const parsed = parseMultiSpeakerScript(script);

  const totalLength = parsed.turns.reduce(
    (total, turn) => total + turn.text.length,
    0
  );

  if (totalLength > TTS_MAX_TEXT_LENGTH) {
    throw new Error(
      `Naskah multi-voice melebihi batas ${TTS_MAX_TEXT_LENGTH.toLocaleString('id-ID')} karakter.`
    );
  }

  const voiceMap = sharedVoiceMap ||
    buildMultiSpeakerVoiceMap(parsed.speakers);

  for (const speaker of parsed.speakers) {
    if (!voiceMap[speaker]) {
      throw new Error(`Voice untuk karakter "${speaker}" belum ditentukan.`);
    }
  }

  const assignmentNote = formatMultiSpeakerAssignment(voiceMap);
  setStatus(
    $('#voiceOverGenerateStatus'),
    `Voice karakter: ${assignmentNote}`
  );

  const audioBlobs = [];

  // Sintesis satu per satu agar urutan dialog tetap persis seperti naskah
  // dan permintaan tidak menumpuk secara paralel ke Gemini.
  for (let index = 0; index < parsed.turns.length; index++) {
    const turn = parsed.turns[index];
    const voice = voiceMap[turn.speaker];
    const prefix = contextLabel ? `${contextLabel} · ` : '';

    setStatus(
      $('#voiceOverGenerateStatus'),
      `${prefix}Membuat dialog ${index + 1}/${parsed.turns.length}: ${turn.speaker} (${voice})...`
    );

    try {
      const result = await requestTTS({
        mode: 'single',
        script: turn.text,
        voice,
        languageCode: getVoiceOverLanguage(),
        style: getVoiceOverStyle()
      });

      audioBlobs.push(getAudioFromTTSResult(result));
    } catch (error) {
      throw new Error(
        `Gagal membuat dialog ${index + 1} milik ${turn.speaker} (${voice}): ${error.message}`
      );
    }
  }

  setStatus(
    $('#voiceOverGenerateStatus'),
    `${contextLabel ? `${contextLabel}: ` : ''}Menggabungkan ${audioBlobs.length} potongan dialog...`
  );

  const merged = audioBlobs.length === 1
    ? audioBlobs[0]
    : await mergeWavBlobs(audioBlobs);

  setStatus(
    $('#voiceOverGenerateStatus'),
    `Multi-Voice selesai. ${parsed.speakers.length} karakter: ${assignmentNote}`
  );

  return merged;
}

function getAudioFromTTSResult(result) {
  const base64 = result.audioBase64 || result.audio?.base64;
  const mimeType = result.mimeType || result.audio?.mimeType || 'audio/wav';

  if (!base64) {
    throw new Error('Respons TTS tidak berisi data audio.');
  }

  return base64ToBlob(base64, mimeType);
}

// ==========================================
// VO STUDIO: PLAYER DAN DOWNLOAD
// ==========================================

function setGeneratedAudio(blob, filename = 'animacuan-voiceover.wav') {
  if (generatedVoiceUrl) {
    URL.revokeObjectURL(generatedVoiceUrl);
  }

  generatedVoiceBlob = blob;
  generatedVoiceUrl = URL.createObjectURL(blob);
  generatedVoiceFilename = filename;

  const player = $('#voiceOverPlayer');
  const downloadButton = $('#downloadVoiceOverButton');

  if (player) {
    player.src = generatedVoiceUrl;
    player.hidden = false;
    player.load();
  }

  if (downloadButton) {
    downloadButton.disabled = false;
    downloadButton.hidden = false;
  }
}

function downloadVoiceOver() {
  if (!generatedVoiceBlob) {
    setStatus(
      $('#voiceOverDownloadStatus'),
      'Belum ada audio yang dapat diunduh.'
    );
    return;
  }

  const link = document.createElement('a');
  link.href = generatedVoiceUrl;
  link.download = generatedVoiceFilename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  setStatus(
    $('#voiceOverDownloadStatus'),
    `Unduhan dimulai: ${generatedVoiceFilename}`
  );
}

// ==========================================
// VO STUDIO: GENERATE SATU NASKAH
// ==========================================

async function generateVoiceOver() {
  const button = $('#generateVoiceOverButton');
  const status = $('#voiceOverGenerateStatus');

  if (busy) return;

  const script = getVoiceOverScript();

  if (!script.trim()) {
    setStatus(status, 'Naskah VO masih kosong. Bersihkan atau masukkan naskah terlebih dahulu.');
    return;
  }

  const mode = getVoiceOverMode();

  if (!['single', 'multi'].includes(mode)) {
    setStatus(status, 'Mode suara tidak dikenali.');
    return;
  }

  busy = true;
  setBusy(button, true, 'MEMBUAT AUDIO VO...');
  setStatus(status, 'Mengirim naskah ke Gemini Text-to-Speech...');

  try {
    let blob;
    let modelLabel;

    if (mode === 'multi') {
      blob = await generateMultiTTS(script);
      modelLabel = 'Gemini TTS · sintesis per giliran dialog';
    } else {
      const result = await generateSingleTTS(script);
      blob = getAudioFromTTSResult(result);
      modelLabel = result.model || 'Gemini TTS';
    }

    const extension = blob.type.includes('wav') ? 'wav' : 'audio';

    setGeneratedAudio(
      blob,
      `animacuan-voiceover.${extension}`
    );

    setStatus(
      status,
      `Audio berhasil dibuat. Model: ${modelLabel}. Silakan putar audio untuk memeriksa hasilnya.`
    );
  } catch (error) {
    setStatus(status, `Pembuatan audio gagal: ${error.message}`);
  } finally {
    busy = false;
    setBusy(button, false);
  }
}

// ==========================================
// VO STUDIO: SERIAL ALL
// ==========================================

async function generateSerialVoiceOver() {
  const source = getVoiceOverSource();
  if (source.type !== 'serial') {
    throw new Error('Sumber yang dipilih bukan naskah serial.');
  }

  const audioBlobs = [];
  const mode = getVoiceOverMode();
  const status = $('#voiceOverGenerateStatus');

  // Petakan semua karakter dari seluruh episode terlebih dahulu. Dengan
  // demikian, misalnya RAKA tetap memakai voice yang sama di setiap episode.
  let sharedVoiceMap = null;

  if (mode === 'multi') {
    const allSpeakerNames = collectMultiSpeakerNames(
      source.episodes.map(episode => episode.script)
    );
    sharedVoiceMap = buildMultiSpeakerVoiceMap(allSpeakerNames);

    setStatus(
      status,
      `Voice karakter serial: ${formatMultiSpeakerAssignment(sharedVoiceMap)}`
    );
  }

  for (let index = 0; index < source.episodes.length; index++) {
    const episode = source.episodes[index];
    const script = episode.script.trim();

    if (!script) {
      throw new Error(`Naskah episode ${episode.episode} kosong.`);
    }

    setStatus(
      status,
      `Membuat audio episode ${episode.episode} dari ${source.episodes.length}...`
    );

    if (mode === 'multi') {
      const blob = await generateMultiTTS(
        script,
        sharedVoiceMap,
        `Episode ${episode.episode}/${source.episodes.length}`
      );
      audioBlobs.push(blob);
    } else {
      const result = await generateSingleTTS(script);
      audioBlobs.push(getAudioFromTTSResult(result));
    }
  }

  if (!audioBlobs.length) {
    throw new Error('Tidak ada audio episode yang berhasil dibuat.');
  }

  if (audioBlobs.length === 1) return audioBlobs[0];

  setStatus(status, 'Menggabungkan audio seluruh episode...');

  return mergeWavBlobs(audioBlobs);
}

async function generateVoiceOverFromSource() {
  const source = getVoiceOverSource();

  if (source.type === 'serial') {
    return generateSerialVoiceOver();
  }

  const script = getVoiceOverScript();

  return getVoiceOverMode() === 'multi'
    ? generateMultiTTS(script)
    : getAudioFromTTSResult(await generateSingleTTS(script));
}

// ==========================================
// VO STUDIO: IMPOR AUDIO
// ==========================================

function importVoiceOverAudio(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith('audio/')) {
    setStatus(
      $('#voiceOverAudioStatus'),
      'File yang dipilih bukan file audio.'
    );
    event.target.value = '';
    return;
  }

  if (generatedVoiceUrl) {
    URL.revokeObjectURL(generatedVoiceUrl);
  }

  generatedVoiceBlob = file;
  generatedVoiceUrl = URL.createObjectURL(file);
  generatedVoiceFilename = file.name;

  const player = $('#voiceOverPlayer');

  if (player) {
    player.src = generatedVoiceUrl;
    player.hidden = false;
    player.load();
  }

  if ($('#downloadVoiceOverButton')) {
    $('#downloadVoiceOverButton').disabled = false;
    $('#downloadVoiceOverButton').hidden = false;
  }

  setStatus(
    $('#voiceOverAudioStatus'),
    `Audio berhasil dimuat untuk diputar: ${file.name}. File tidak diunggah ke server.`
  );
}

// ==========================================
// VO STUDIO: GOOGLE AI STUDIO
// ==========================================

function openGoogleAIStudio() {
  const url = 'https://aistudio.google.com/';

  const opened = window.open(url, '_blank', 'noopener');

  if (!opened) {
    setStatus(
      $('#voiceOverStatus'),
      'Browser memblokir tab baru. Buka https://aistudio.google.com/ secara manual.'
    );
  }
}

// ==========================================
// EVENT FORMAT CERITA
// ==========================================

$('#storyFormat')?.addEventListener('change', updateStoryFormatUI);
$('#episodeCount')?.addEventListener('input', renderEpisodeDurationInputs);
$('#episodeCount')?.addEventListener('change', renderEpisodeDurationInputs);
$('#duration')?.addEventListener('input', updateStoryDuration);

// ==========================================
// EVENT PILIHAN GAYA
// ==========================================

familySelect?.addEventListener('change', renderStyles);

// ==========================================
// EVENT API KEY GEMINI
// ==========================================

$('#saveApiKey')?.addEventListener('click', saveKey);
$('#testApiKey')?.addEventListener('click', testKey);
$('#changeApiKey')?.addEventListener('click', changeKey);
$('#deleteApiKey')?.addEventListener('click', deleteKey);

// ==========================================
// EVENT CHATGPT WEB
// ==========================================

$('#connectChatGPTButton')?.addEventListener('click', connectChatGPT);

// ==========================================
// EVENT AI
// ==========================================

$('#ideaButton')?.addEventListener('click', () => generate('ideas'));
$('#scriptButton')?.addEventListener('click', () => generate('script'));
$('#improveScriptButton')?.addEventListener(
  'click',
  () => generate('improve-script')
);

$('#generateCharacterDetailsButton')?.addEventListener(
  'click',
  generateCharacterDetails
);

$('#addCharacterButton')?.addEventListener('click', addCharacter);

$('#generateStoryBibleButton')?.addEventListener('click', event => {
  event.preventDefault();
  setStatus(
    $('#storyBibleStatus'),
    'Gunakan DETAIL OTOMATIS untuk membangun karakter.'
  );
});

$('#useOriginalScriptButton')?.addEventListener('click', useOwnScript);

// ==========================================
// MENYALIN NASKAH
// ==========================================

$('#copyScript')?.addEventListener('click', async () => {
  const isSerial = selectedStoryFormat() === 'serial';
  const value = isSerial
    ? buildSerialCopyText()
    : ($('#script')?.value || '');

  if (!value.trim()) {
    setStatus($('#scriptStatus'), 'Belum ada naskah untuk disalin.');
    return;
  }

  try {
    await copyText(value);
    setStatus(
      $('#scriptStatus'),
      isSerial
        ? 'Seluruh naskah serial berhasil disalin.'
        : 'Naskah berhasil disalin.'
    );
  } catch {
    setStatus(
      $('#scriptStatus'),
      'Penyalinan otomatis gagal. Pilih teks naskah lalu salin secara manual.'
    );
  }
});

$('#copyAllEpisodes')?.addEventListener('click', async () => {
  if (!serialEpisodes.length) {
    setStatus($('#scriptStatus'), 'Belum ada episode untuk disalin.');
    return;
  }

  try {
    await copyText(buildSerialCopyText());
    setStatus(
      $('#scriptStatus'),
      `Seluruh ${serialEpisodes.length} episode berhasil disalin.`
    );
  } catch (error) {
    setStatus(
      $('#scriptStatus'),
      `Gagal menyalin seluruh episode: ${error.message}`
    );
  }
});

// ==========================================
// EVENT VO STUDIO
// ==========================================

$('#analyzeVoiceStyleButton')?.addEventListener(
  'click',
  analyzeVoiceStyle
);

$('#cleanVoiceScriptButton')?.addEventListener(
  'click',
  cleanVoiceOverScript
);

$('#copyVoiceStyleButton')?.addEventListener(
  'click',
  copyVoiceStyle
);

$('#copyVoiceScriptButton')?.addEventListener(
  'click',
  copyVoiceScript
);

$('#generateVoiceOverButton')?.addEventListener(
  'click',
  async () => {
    if (busy) return;

    try {
      const source = getVoiceOverSource();

      if (source.type === 'serial') {
        await generateVoiceOverSerialWithBusyState();
      } else {
        await generateVoiceOver();
      }
    } catch (error) {
      setStatus(
        $('#voiceOverGenerateStatus'),
        `Tidak dapat memulai pembuatan audio: ${error.message}`
      );
    }
  }
);

async function generateVoiceOverSerialWithBusyState() {
  const button = $('#generateVoiceOverButton');
  const status = $('#voiceOverGenerateStatus');

  if (busy) return;

  busy = true;
  setBusy(button, true, 'MEMBUAT AUDIO SERIAL...');

  try {
    const blob = await generateSerialVoiceOver();

    setGeneratedAudio(blob, 'animacuan-serial-voiceover.wav');

    setStatus(
      status,
      'Audio seluruh episode berhasil dibuat dan digabungkan. Silakan periksa hasilnya.'
    );
  } catch (error) {
    setStatus(status, `Pembuatan audio serial gagal: ${error.message}`);
  } finally {
    busy = false;
    setBusy(button, false);
  }
}

$('#downloadVoiceOverButton')?.addEventListener(
  'click',
  downloadVoiceOver
);

$('#openGoogleAIStudioButton')?.addEventListener(
  'click',
  openGoogleAIStudio
);

$('#voiceOverAudioFile')?.addEventListener(
  'change',
  importVoiceOverAudio
);

// ==========================================
// INISIALISASI VO STUDIO
// ==========================================

function initializeVoiceOver() {
  const downloadButton = $('#downloadVoiceOverButton');

  if (downloadButton) {
    downloadButton.disabled = true;
  }

  const player = $('#voiceOverPlayer');

  if (player) {
    player.hidden = true;
  }

  const sourceSelect = $('#voiceOverSource');

  if (sourceSelect) {
    sourceSelect.addEventListener('change', () => {
      const status = $('#voiceOverStatus');

      try {
        const source = getVoiceOverSource();

        setStatus(
          status,
          source.type === 'serial'
            ? `${source.episodes.length} episode tersedia untuk diproses.`
            : 'Naskah tunggal siap diproses.'
        );
      } catch (error) {
        setStatus(status, error.message);
      }
    });
  }
}

// ==========================================
// INISIALISASI APLIKASI
// ==========================================

async function initializeApp() {
  initializeCharacterGuide();
  initializeAIProvider();
  initializeVoiceOver();

  try {
    await loadLibrary();
  } catch (error) {
    setStatus(styleNote, `Katalog gaya gagal dimuat: ${error.message}`);
  }

  updateStoryFormatUI();
  updateCharacterGuideStatus();

  $('#characterGuide')?.addEventListener(
    'input',
    updateCharacterGuideStatus
  );

  await Promise.all([
    checkEngine(),
    loadApiKeyStatus(),
    loadProviderStatus()
  ]);
}

initializeApp();
