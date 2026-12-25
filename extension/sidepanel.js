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
const MASTER_VOICE_PROFILE_KEY = 'animacuan_master_voice_profile_v1';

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
let activeSeriesId = '';
let activeSeriesVoiceProfile = null;
let episodeVoiceDelivery = new Map();
let cleanedVoiceScript = '';
let lastGeneratedScriptMode = null;
let generatedVoiceBlob = null;
let generatedVoiceUrl = null;
let generatedVoiceFilename = 'animacuan-voiceover.wav';

const $ = selector => document.querySelector(selector);

const narrationFamilySelect = $('#narrationFamilySelect');
const narrationStyleSelect = $('#narrationStyleSelect');
const narrationStyleGallery = $('#narrationStyleGallery');
const narrationStyleNote = $('#narrationStyleNote');
let selectedNarrationStyle = null;
const animationFamilySelect = $('#animationFamilySelect');
const animationStyleSelect = $('#animationStyleSelect');
const animationStyleNote = $('#animationStyleNote');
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
  // Reset scroll Side Panel saat panel dibuka; pemulihan project mengatur tahap setelahnya.
  requestAnimationFrame(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    const main = document.querySelector('#workspaceMain');
    if (main) main.scrollTop = 0;
  });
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

async function requireAvailableAI(statusElement) {
  if (selectedAIProvider === 'chatgpt') return true;

  // Selalu verifikasi langsung ke Local Engine sebelum menolak proses AI.
  // Status awal panel bisa masih false karena pemuatan berjalan asynchronous.
  try {
    const result = await apiRequest('/api-key/status', { method: 'GET' });
    const configured = Boolean(result.saved || result.configured);

    providerStatus.gemini.configured = configured;
    updateAIProviderUI();

    if (configured) return true;

    setStatus(
      statusElement,
      'Local Engine mengonfirmasi API Key Gemini belum tersimpan. Periksa AKUN GEMINI.'
    );
    return false;
  } catch (error) {
    setStatus(
      statusElement,
      `Gagal memeriksa status API Key Gemini: ${error.message}. Pastikan Local Engine aktif.`
    );
    return false;
  }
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

  // Hindari pemeriksaan login dua kali untuk setiap prompt. Service Worker
  // melakukan satu validasi sesi dan langsung mengirim prompt ke tab latar.
  setChatGPTStatus('Instruksi dikirim. Menunggu jawaban ChatGPT...');

  const response = await sendRuntimeMessage({
    target: 'ANIMACUAN_CHATGPT',
    action: 'SEND_TO_CHATGPT',
    prompt,
    timeout: CHATGPT_TIMEOUT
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

  if (selectedAIProvider === 'gemini' && isGeminiQuotaError(message)) {
    const accountStatus = $('#geminiAccountsStatus');
    if (accountStatus) accountStatus.textContent = 'Kuota akun Gemini Text habis. Pilih akun lain pada AKUN AKTIF — GEMINI TEXT, lalu tekan GANTI AKUN GEMINI TEXT. Proses yang sudah selesai tetap aman.';
    $('#geminiTextAccountSelect')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    alert('Kuota Gemini Text pada akun aktif habis atau mencapai batas. Pilih akun lain pada bagian Kelola Akun Gemini, lalu tekan GANTI AKUN GEMINI TEXT. ANIMACUAN tidak mengganti akun secara otomatis.');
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
// GEMINI MULTI-ACCOUNT MANAGER
// ==========================================

let geminiAccountState = {
  accounts: [],
  activeTextAccountId: null,
  activeTtsAccountId: null
};

function renderGeminiAccountSelectors() {
  const accounts = geminiAccountState.accounts || [];
  const render = (selector, activeId) => {
    const select = $(selector);
    if (!select) return;
    select.innerHTML = accounts.map(account =>
      `<option value="${escapeHTML(account.id)}">${escapeHTML(account.name)}</option>`
    ).join('');
    if (activeId) select.value = activeId;
    select.disabled = accounts.length === 0;
  };
  render('#geminiTextAccountSelect', geminiAccountState.activeTextAccountId);
  render('#geminiTtsAccountSelect', geminiAccountState.activeTtsAccountId);
  const status = $('#geminiAccountsStatus');
  if (status) status.textContent = accounts.length
    ? `${accounts.length} akun tersimpan. Text dan TTS dapat memakai akun berbeda.`
    : 'Belum ada akun tersimpan. Tambahkan API Key untuk memulai.';
  const remove = $('#deleteGeminiAccount');
  if (remove) remove.disabled = accounts.length === 0;
}

async function refreshGeminiAccounts() {
  const result = await apiRequest('/gemini-accounts', { method: 'GET' });
  geminiAccountState = {
    accounts: result.accounts || [],
    activeTextAccountId: result.activeTextAccountId || null,
    activeTtsAccountId: result.activeTtsAccountId || null
  };
  renderGeminiAccountSelectors();
  return geminiAccountState;
}

async function switchGeminiAccount(purpose) {
  const isText = purpose === 'text';
  const select = isText ? $('#geminiTextAccountSelect') : $('#geminiTtsAccountSelect');
  const accountId = select?.value;
  const confirmation = isText ? $('#geminiTextSwitchStatus') : $('#geminiTtsSwitchStatus');
  if (!accountId) {
    setStatus(confirmation, 'Pilih akun Gemini terlebih dahulu.');
    setStatus($('#geminiAccountsStatus'), 'Pilih akun Gemini terlebih dahulu.');
    return;
  }
  const button = isText ? $('#switchGeminiTextAccount') : $('#switchGeminiTtsAccount');
  if (button) button.disabled = true;
  if (confirmation) confirmation.textContent = '';
  try {
    const result = await apiRequest('/gemini-accounts/active', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ purpose, accountId })
    });
    geminiAccountState = result.accounts;
    renderGeminiAccountSelectors();
    const accountName = select.options[select.selectedIndex]?.textContent?.trim() || 'akun terpilih';
    setStatus(
      confirmation,
      `✓ Berhasil mengganti akun Gemini ${isText ? 'Text' : 'VO'} ke ${accountName}.`
    );
    setStatus($('#geminiAccountsStatus'), isText
      ? 'Akun aktif Gemini Text berhasil diganti.'
      : 'Akun aktif Gemini TTS berhasil diganti.');
    await loadApiKeyStatus();
  } catch (error) {
    setStatus(confirmation, `Gagal mengganti akun: ${error.message}`);
    setStatus($('#geminiAccountsStatus'), `Gagal mengganti akun: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

async function addGeminiAccount() {
  const name = $('#geminiAccountName')?.value.trim() || '';
  const apiKey = $('#geminiAccountKey')?.value.trim() || '';
  if (!name || !apiKey) {
    setStatus($('#geminiAccountsStatus'), 'Isi nama akun dan API Key terlebih dahulu.');
    return;
  }
  const button = $('#addGeminiAccount');
  if (button) button.disabled = true;
  setStatus($('#geminiAccountsStatus'), 'Menguji API Key ke Google AI Studio, lalu menyimpan terenkripsi...');
  try {
    const result = await apiRequest('/gemini-accounts', jsonBody({ name, apiKey }), 45000);
    $('#geminiAccountName').value = '';
    $('#geminiAccountKey').value = '';
    geminiAccountState = result.accounts;
    renderGeminiAccountSelectors();
    setStatus($('#geminiAccountsStatus'), `Akun "${result.account.name}" berhasil diuji dan disimpan.`);
    await loadApiKeyStatus();
  } catch (error) {
    setStatus($('#geminiAccountsStatus'), `Akun tidak disimpan: ${error.message}`);
  } finally {
    if (button) button.disabled = false;
  }
}

async function removeGeminiAccount() {
  const select = $('#geminiTextAccountSelect');
  const accountId = select?.value;
  const account = geminiAccountState.accounts.find(item => item.id === accountId);
  if (!account) return;
  if (!confirm(`Hapus akun "${account.name}" dari penyimpanan lokal? Akun Google tidak dihapus.`)) return;
  try {
    const result = await apiRequest(`/gemini-accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
    geminiAccountState = result.accounts;
    renderGeminiAccountSelectors();
    setStatus($('#geminiAccountsStatus'), 'Akun dihapus dari penyimpanan ANIMACUAN.');
    await loadApiKeyStatus();
  } catch (error) {
    setStatus($('#geminiAccountsStatus'), `Gagal menghapus akun: ${error.message}`);
  }
}

function initializeGeminiAccountManager() {
  $('#addGeminiAccount')?.addEventListener('click', addGeminiAccount);
  $('#switchGeminiTextAccount')?.addEventListener('click', () => switchGeminiAccount('text'));
  $('#switchGeminiTtsAccount')?.addEventListener('click', () => switchGeminiAccount('tts'));
  $('#deleteGeminiAccount')?.addEventListener('click', removeGeminiAccount);
  refreshGeminiAccounts().catch(error => setStatus($('#geminiAccountsStatus'), `Gagal memuat akun: ${error.message}`));
}


// ==========================================
// STYLE LIBRARY
// ==========================================

const NARRATION_STYLE_THUMBNAILS = {
  "ANV-01": "caveman.jpg",
  "ANV-02": "stickman.jpg",
  "ANV-03": "bible3d.jpg",
  "ANV-04": "historymap.jpg",
  "ANV-05": "kids.jpg",
  "ANV-06": "horror.jpg",
  "ANV-07": "spaceinfo.jpg",
  "ANV-08": "animepaint.jpg",
  "ANV-09": "animedark.jpg",
  "ANV-10": "clay.jpg",
  "ANV-11": "toy3d.jpg",
  "ANV-12": "brick.jpg",
  "ANV-13": "drakor.jpg",
  "ANV-14": "realdoc.jpg",
  "ANV-15": "oilpaint.jpg",
  "ANV-16": "comic.jpg",
  "ANV-17": "pixel.jpg",
  "ANV-18": "papercut.jpg",
  "ANV-19": "nusantara.jpg",
  "ANV-20": "islami3d.jpg",
  "ANV-21": "islamiface.jpg",
  "ANV-22": "islamilight.jpg",
  "ANV-23": "islamiflat.jpg",
  "ANV-24": "facelessflat.jpg",
  "ANV-25": "silhouette.jpg",
  "ANV-26": "statue.jpg",
  "ANV-27": "fruit.jpg",
  "ANV-28": "talkingobject.jpg",
  "ANV-29": "cozynight.jpg",
  "ANV-30": "videoessay.jpg",
  "ANV-31": "darktech.jpg",
  "ANV-32": "vintagefoto.jpg",
  "ANV-33": "fotonetral.jpg",
  "ANV-34": "gameblok.jpg",
  "ANV-35": "isometrik.jpg",
  "ANV-36": "stickbaju.jpg"
}

function narrationThumbnailUrl(style) {
  const filename = NARRATION_STYLE_THUMBNAILS[String(style.id || '')];
  if (!filename) return '';
  return 'https://raw.githubusercontent.com/subandriagustpi01-sudo/icon/main/styles/' + filename;
}

function setNarrationStyle(family, style) {
  selectedNarrationStyle = {
    familyId: family.id,
    styleId: style.id,
    family: family.name,
    name: style.name,
    description: style.description || family.description || '',
    prompt: style.prompt || ''
  };
  window.__animacuanSelectedNarrationStyle = selectedNarrationStyle;
  try { localStorage.setItem('animacuan_narration_style_id', style.id); } catch {}
  narrationStyleGallery?.querySelectorAll('.narration-style-option').forEach(card => {
    const active = card.dataset.styleId === style.id;
    card.setAttribute('aria-pressed', String(active));
  });
  if (narrationStyleNote) {
    narrationStyleNote.textContent = 'STYLE TERPILIH: ' + style.name + ' — ' + (style.description || family.description || '');
  }
}

function renderNarrationStyleGallery() {
  if (!library || !narrationStyleGallery) return;
  const families = library.families.filter(family =>
    family.mode === 'narration' && Array.isArray(family.styles) && family.styles.length
  );
  const allStyles = families.flatMap(family => family.styles.map(style => ({family, style})));
  if (!allStyles.length) {
    narrationStyleGallery.innerHTML = '<p class="hint">Belum ada gaya Video Narasi di katalog.</p>';
    return;
  }
  let savedId = '';
  try { savedId = localStorage.getItem('animacuan_narration_style_id') || ''; } catch {}
  let chosen = allStyles.find(item => item.style.id === savedId) || allStyles[0];
  narrationStyleGallery.innerHTML = families.map(family => {
    const cards = family.styles.map((style, index) =>
      '<button type="button" class="narration-style-option" data-family-id="' + escapeHTML(family.id) +
      '" data-style-id="' + escapeHTML(style.id) + '" aria-pressed="false" title="' + escapeHTML(style.description || style.name) + '">' +
      (narrationThumbnailUrl(style)
        ? '<span class="narration-style-thumb-wrap"><img class="narration-style-thumb" src="' + escapeHTML(narrationThumbnailUrl(style)) + '" alt="Contoh visual ' + escapeHTML(style.name) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>'
        : '<span class="narration-style-thumb-wrap narration-thumbnail-placeholder">PREVIEW BELUM TERSEDIA</span>') +
      '<span class="narration-style-name">' + escapeHTML(style.name) + '</span>' +
      '<span class="narration-style-family-name">' + escapeHTML(family.name) + '</span></button>'
    ).join('');
    return '<div class="narration-style-family">' + escapeHTML(family.name) + ' · ' + family.styles.length + ' GAYA</div>' + cards;
  }).join('');
  narrationStyleGallery.querySelectorAll('.narration-style-thumb').forEach(image => {
    image.addEventListener('error', () => {
      image.hidden = true;
      image.parentElement?.classList.add('narration-thumbnail-placeholder');
      if (image.parentElement) image.parentElement.textContent = 'THUMBNAIL TIDAK DAPAT DIMUAT';
    }, { once: true });
  });
  narrationStyleGallery.addEventListener('click', event => {
    const card = event.target.closest('.narration-style-option');
    if (!card) return;
    const family = families.find(item => item.id === card.dataset.familyId);
    const style = family?.styles?.find(item => item.id === card.dataset.styleId);
    if (family && style) setNarrationStyle(family, style);
  });
  if (allStyles.length !== 45) {
    const count = $('#narrationStyleCount');
    if (count) count.textContent = allStyles.length + ' GAYA';
  }
  const count = $('#narrationStyleCount');
  if (count) count.textContent = allStyles.length + ' GAYA';
  setNarrationStyle(chosen.family, chosen.style);
}

async function loadLibrary() {
  const response = await fetch(chrome.runtime.getURL('styles.json'));
  if (!response.ok) throw new Error('Katalog gaya tidak dapat dibaca.');
  library = await response.json();
  if (!Array.isArray(library.families)) throw new Error('Struktur katalog gaya tidak valid.');
  window.__animacuanStyleLibrary = library;

  renderNarrationStyleGallery();
  const animationFamilies = library.families.filter(item => item.mode === 'animation');
  if (animationFamilySelect) {
    animationFamilySelect.innerHTML = animationFamilies.map(family =>
      `<option value="${escapeHTML(family.id)}">${escapeHTML(family.name)}</option>`
    ).join('');
  }
  renderStyles(animationFamilySelect, animationStyleSelect, animationStyleNote);
  animationFamilySelect?.addEventListener('change', () =>
    renderStyles(animationFamilySelect, animationStyleSelect, animationStyleNote));
  animationStyleSelect?.addEventListener('change', () =>
    updateStyleNote(animationFamilySelect, animationStyleSelect, animationStyleNote));
}

function updateStyleNote(familyElement, styleElement, noteElement) {
  if (!library || !familyElement || !styleElement || !noteElement) return;
  const family = library.families.find(item => item.id === familyElement.value);
  const style = family?.styles?.find(item => item.id === styleElement.value);
  noteElement.textContent = style?.description || family?.description || 'Paket gaya ANIMACUAN.';
}

function renderStyles(familyElement, styleElement, noteElement) {
  if (!library || !familyElement || !styleElement) return;
  const family = library.families.find(item => item.id === familyElement.value);
  if (!family) { styleElement.innerHTML = ''; if (noteElement) noteElement.textContent = ''; return; }
  const styles = Array.isArray(family.styles) ? family.styles : [];
  styleElement.innerHTML = styles.map(style =>
    `<option value="${escapeHTML(style.id)}">${escapeHTML(style.id)} · ${escapeHTML(style.name)}</option>`
  ).join('');
  if (noteElement) noteElement.textContent = styles[0]?.description || family.description || '';
}


function selectedVisualFormat() {
  return document.querySelector(
    'input[name="format"]:checked'
  )?.value || '9:16';
}

function selectedStyle() {
  if (!selectedNarrationStyle) return 'Gaya bebas';
  return `${selectedNarrationStyle.family} — ${selectedNarrationStyle.name}`;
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
    ? 'Acuan karakter tersimpan. Identitas karakter ini akan dikunci untuk seluruh scene.'
    : 'Detail karakter belum diisi. Pilih gaya visual terlebih dahulu, lalu buat acuan karakter.';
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

function selectedScriptMode() {
  const narrator = document.querySelector('input[name="scriptMode"][value="narrative"]');
  const dialog = document.querySelector('input[name="scriptMode"][value="dialog"]');
  if (narrator) narrator.checked = true;
  if (dialog) { dialog.checked = false; dialog.disabled = true; }
  return 'narrative';
}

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
    script: episode.script,
    episodeId: episode.episodeId || `episode_${String(episode.episode).padStart(2, '0')}`,
    voiceStyle: episode.voiceStyle || null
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
      script,
      episodeId: `episode_${String(index + 1).padStart(2, '0')}`,
      voiceStyle: null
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

    footer.append(wordCount);

    const episodeActions = document.createElement('div');
    episodeActions.className = 'script-action-row serial-script-action-row';
    const useButton = document.createElement('button');
    useButton.type = 'button';
    useButton.className = 'secondary';
    useButton.textContent = '✓ PAKAI NASKAH SENDIRI';
    useButton.addEventListener('click', () => {
      const current = serialEpisodes[index];
      lastGeneratedScriptMode = null;
      current.script = scriptArea.value;
      originalSerialEpisodes[index] = { ...(originalSerialEpisodes[index] || current), script: scriptArea.value };
      scriptSourceMode = 'original';
      setStatus($('#scriptStatus'), `Naskah Episode ${index + 1} dipakai sebagai naskah aktif.`);
    });
    const improveButton = document.createElement('button');
    improveButton.type = 'button';
    improveButton.className = 'secondary';
    improveButton.textContent = '❤️ PERBAIKI STORYTELLING';
    improveButton.addEventListener('click', () => improveSingleSerialEpisode(index, scriptArea, improveButton));
    const copyEpisodeButton = document.createElement('button');
    copyEpisodeButton.type = 'button';
    copyEpisodeButton.className = 'secondary';
    copyEpisodeButton.textContent = 'SALIN NASKAH';
    copyEpisodeButton.addEventListener('click', async () => {
      try { await copyText(scriptArea.value); setStatus($('#scriptStatus'), `Naskah Episode ${index + 1} berhasil disalin.`); }
      catch (error) { setStatus($('#scriptStatus'), `Gagal menyalin naskah: ${error.message}`); }
    });
    episodeActions.append(useButton, improveButton, copyEpisodeButton);
    body.append(scriptLabel, scriptArea, footer, episodeActions);
    card.append(header, body);
    container.append(card);
  });

  updateScriptEditorMode();
  window.dispatchEvent(new Event('animacuan:episodes-updated'));
}

async function improveSingleSerialEpisode(index, textarea, button) {
  if (busy) return;
  const source = String(textarea?.value || '').trim();
  if (!source) { setStatus($('#scriptStatus'), `Naskah Episode ${index + 1} masih kosong.`); return; }
  const episode = serialEpisodes[index];
  const duration = Math.max(60, Number(episode?.duration) || 180);
  const payload = {
    provider: selectedAIProvider,
    task: 'improve-script',
    script: source,
    idea: selectedIdea ? buildSelectedIdeaPrompt(selectedIdea) : ($('#idea')?.value || serialStoryTitle),
    genre: selectedGenre() || 'Tidak ditentukan',
    storyDirection: selectedStoryDirection(),

    format: selectedVisualFormat(),
    duration,
    storyFormat: 'single',
    episodeCount: 1,
    episodeDuration: duration,
    episodeDurations: [duration],
    storytellingStyle: selectedStorytellingStyle(),
    scriptMode: selectedScriptMode(),
    characterGuide: getCharacterGuide()
  };
  const previous = button.textContent;
  try {
    busy = true; setBusy(button, true, 'MEMPERBAIKI...');
    setStatus($('#scriptStatus'), `AI sedang memperbaiki storytelling Episode ${index + 1} tanpa mengubah episode lain...`);
    let result;
    if (selectedAIProvider === 'chatgpt') result = await generateWithChatGPT(buildChatGPTTaskPrompt(payload));
    else result = await apiRequest('/generate', jsonBody({ ...payload, apiKey: getApiKeyInput() }), 660000);
    const improved = typeof result.text === 'string' ? result.text.trim() : (typeof result.improvedScript === 'string' ? result.improvedScript.trim() : '');
    if (!improved) throw new Error('AI tidak mengembalikan naskah hasil perbaikan.');
    serialEpisodes[index].script = improved;
    lastGeneratedScriptMode = selectedScriptMode();
    if (textarea) textarea.value = improved;
    improvedSerialEpisodes[index] = { ...(improvedSerialEpisodes[index] || serialEpisodes[index]), script: improved };
    scriptSourceMode = 'improved';
    setStatus($('#scriptStatus'), `Storytelling Episode ${index + 1} berhasil diperbaiki. Episode lainnya tidak berubah.`);
  } catch (error) {
    handleAIError(error, $('#scriptStatus'));
  } finally { busy = false; setBusy(button, false); button.textContent = previous; }
}

function setSerialEpisodes(episodes, title = '') {
  serialEpisodes = cloneEpisodes(episodes);
  episodeVoiceDelivery = new Map();
  const selectedSeriesId = $('#seriesVoiceSelect')?.value || '';
  if (selectedSeriesId !== activeSeriesId) activeSeriesVoiceProfile = null;
  activeSeriesId = selectedSeriesId;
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

  window.dispatchEvent(new CustomEvent('animacuan:idea-selected', {
    detail: { title: idea.title }
  }));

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

DURASI SETIAP EPISODE DAN PANJANG UCAPAN:
${durations.map((duration, index) => {
    const minutes = duration / 60;
    const minWords = Math.round(minutes * 120);
    const maxWords = Math.round(minutes * 140);
    return `Episode ${index + 1}: ${duration} detik (${formatDuration(duration)} — WAJIB ${minWords}-${maxWords} kata yang benar-benar diucapkan.`;
  }).join('\n')}

ATURAN DURASI WAJIB:
- Kecepatan baca acuan 120-140 kata per menit.
- Hitung hanya kata yang diucapkan; jangan menghitung judul, arahan visual, timestamp, atau catatan produksi.
- Untuk episode 3 menit, naskah harus 360-420 kata.
- Jangan membuat episode jauh lebih panjang atau lebih pendek dari target.
- Jika ada banyak episode, bagi cerita secara merata sesuai target durasi masing-masing.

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

Mode naskah: ${payload.scriptMode === 'dialog' ? 'DIALOG' : 'NARASI'}
Mode suara: ${payload.voiceMode === 'single' || payload.scriptMode !== 'dialog' ? 'WAJIB SINGLE NARRATOR — satu identitas suara narator untuk seluruh naskah, bukan multi-character voice' : 'boleh identifikasi beberapa tokoh yang benar-benar memiliki dialog'}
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
  "speakers": ${payload.voiceMode === 'single' || payload.scriptMode !== 'dialog' ? '[]' : '["hanya tokoh yang benar-benar berbicara"]'},
  "ttsInstruction": "Instruksi praktis untuk TTS",
  "summary": "Ringkasan rekomendasi"
}
Jangan mengarang dialog atau mengubah isi cerita.
${payload.voiceMode === 'single' || payload.scriptMode !== 'dialog' ? 'PENTING: jangan membuat daftar beberapa karakter suara. speakers harus array kosong []. voiceType harus menggambarkan satu suara narator. ttsInstruction hanya untuk satu narator.' : ''}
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
- Semua dialog tokoh, tetapi hapus label teknis pembicara seperti “LARAS:” atau “IBU:”; nama hanya dipertahankan jika memang menjadi bagian dari kalimat yang diucapkan.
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
Gaya visual: ${payload.task === 'characters' ? 'BELUM DITENTUKAN. Jangan memilih, menyarankan, mengunci, atau menetapkan gaya visual, style animasi, jenis render, maupun estetika gambar. Pemilihan gaya visual dilakukan nanti pada tahap Storyboard / Animasi.' : payload.style}
Format video: ${payload.format}
Format cerita: ${payload.storyFormat}
Durasi: ${payload.storyFormat === 'serial' ? 'Ditentukan terpisah untuk setiap episode; tidak ada target durasi total video.' : formatDuration(payload.duration)}
Jumlah episode: ${payload.episodeCount}
Durasi episode: ${
    payload.episodeDurations?.length
      ? payload.episodeDurations.map(formatDuration).join(', ')
      : formatDuration(payload.episodeDuration || payload.duration)
  }
Gaya storytelling: ${storytellingLabel()}
MODE NASKAH: ${payload.scriptMode === 'dialog' ? 'DIALOG — naskah produksi lengkap' : 'NARASI — naskah siap dibacakan'}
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

${payload.scriptMode === 'dialog' ? `MODE DIALOG — hasilkan naskah produksi lengkap: narasi, dialog setiap tokoh, judul dan nomor scene, deskripsi adegan, arahan visual/kamera, serta catatan produksi yang relevan. Pisahkan dengan jelas bagian yang diucapkan dan arahan produksi.` : `MODE NARASI — hasilkan hanya teks yang benar-benar akan dibacakan narator. HAPUS seluruh timestamp, judul dan nomor scene, judul episode di dalam isi, arahan visual/kamera, deskripsi gambar/aksi yang tidak diucapkan, petunjuk animasi, transisi, musik, SFX, catatan editor, label teknis, dan semua teks yang bukan ucapan. PERTAHANKAN narasi dan dialog sebagai kalimat yang diucapkan. Jangan menulis label pembicara seperti “LARAS:” atau “IBU:”; masukkan nama hanya bila memang diucapkan dalam dialog. Jangan menambahkan pengantar atau judul.`}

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
- Sesuaikan panjang naskah dengan durasi: ${Math.round(payload.duration / 60 * 120)}-${Math.round(payload.duration / 60 * 140)} kata yang benar-benar diucapkan.
- ${payload.scriptMode === 'dialog' ? 'MODE DIALOG: pertahankan naskah produksi lengkap, termasuk adegan, arahan visual, narasi, dan dialog.' : 'MODE NARASI: hasil akhir hanya narasi dan dialog siap dibacakan; hapus timestamp, judul/nomor scene, arahan visual/kamera, deskripsi aksi non-ucapan, musik, SFX, transisi, dan catatan produksi.'}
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
- Untuk durasi ${formatDuration(payload.duration)}, gunakan sekitar ${Math.round(payload.duration / 60 * 120)}-${Math.round(payload.duration / 60 * 140)} kata yang benar-benar diucapkan.
- Hindari pengulangan.
- Jangan memberikan analisis atau komentar.
${payload.scriptMode === 'dialog' ? '- MODE DIALOG: hasilkan naskah produksi lengkap dengan adegan, arahan visual, narasi, dan dialog.' : '- MODE NARASI: hasilkan hanya narasi dan dialog siap dibacakan. Hilangkan timestamp, judul/nomor scene, arahan visual/kamera, deskripsi aksi yang tidak diucapkan, musik, SFX, transisi, dan catatan produksi.'}

Kembalikan hanya naskah hasil sesuai mode dalam bahasa Indonesia.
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
  return selectedStoryDirection();
}

async function generateCharacterDetails() {
  if (busy) return;
  if (!await requireAvailableAI($('#storyBibleStatus'))) return;

  if (!window.__animacuanSelectedNarrationStyle) {
    setStatus($('#storyBibleStatus'), 'Pilih satu gaya visual pada GALERI GAYA VISUAL VIDEO NARASI terlebih dahulu.');
    $('#narrationStyleGallery')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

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
    $('#storyDirection')?.focus();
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
      storyFormat: selectedStoryFormat(),
      duration: calculateTotalDuration(),
      episodeCount: getEpisodeCount(),
      episodeDurations: getEpisodeDurationsSeconds(),
      episodeDuration: getEpisodeDurationsSeconds()[0],
      scriptMode: selectedScriptMode(),
      script,
      characterGuide: existingGuide,
      visualStyle: window.__animacuanSelectedNarrationStyle ? {
        family: window.__animacuanSelectedNarrationStyle.family || "",
        name: window.__animacuanSelectedNarrationStyle.name || "",
        prompt: window.__animacuanSelectedNarrationStyle.prompt || ""
      } : null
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
  if (!await requireAvailableAI(status)) return;

  const originalIdea = selectedStoryDirection();
  const selectedFormatIsSerial = selectedStoryFormat() === 'serial';
  const hasSerialEpisodes = serialEpisodes.length > 0;

  if (task === 'ideas') {
    if (!validateGenre()) return;

    if (!originalIdea) {
      setStatus(status, 'Isi kotak Ide & Arahan Cerita terlebih dahulu.');
      $('#idea')?.focus();
      return;
    }
  }

  if (task === 'script' && !selectedIdea && !originalIdea) {
    setStatus(status, 'Pilih salah satu ide atau isi Ide & Arahan Cerita terlebih dahulu.');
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

      format: selectedVisualFormat(),
      duration: storyStructure.totalDuration,
      storyFormat: storyStructure.type,
      episodeCount: storyStructure.episodeCount || 1,
      episodeDuration: storyStructure.episodeDuration || storyStructure.duration,
      episodeDurations: storyStructure.episodeDurations || [],
      storytellingStyle: selectedStorytellingStyle(),
      scriptMode: selectedScriptMode(),
      characterGuide: getCharacterGuide()
    };

    if (task === 'ideas') {
      payload.storyDirection = selectedStoryDirection();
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

    if (task === 'script' || task === 'improve-script') lastGeneratedScriptMode = selectedScriptMode();

    if (task === 'script' && selectedAIProvider === 'chatgpt' &&
        selectedScriptMode() === 'narrative') {
      const needsRepair = [];
      if (storyStructure.type === 'serial') {
        const normalizedCheck = normalizeSerialResult(result, storyStructure);
        normalizedCheck.episodes.forEach((episode, index) => {
          const words = countWords(episode.script);
          const seconds = storyStructure.episodeDurations[index];
          const min = Math.round(seconds / 60 * 120);
          const max = Math.round(seconds / 60 * 140);
          if (words < Math.round(min * 0.9) || words > Math.round(max * 1.1)) {
            needsRepair.push(`Episode ${index + 1}: ${words} kata; target ${min}-${max} kata.`);
          }
        });
      } else {
        const words = countWords(typeof result.text === 'string' ? result.text : '');
        const min = Math.round(storyStructure.duration / 60 * 120);
        const max = Math.round(storyStructure.duration / 60 * 140);
        if (words < Math.round(min * 0.9) || words > Math.round(max * 1.1)) {
          needsRepair.push(`Naskah tunggal: ${words} kata; target ${min}-${max} kata.`);
        }
      }
      if (needsRepair.length) {
        setStatus(status, `${aiName} sedang menyesuaikan panjang naskah dengan durasi yang ditentukan...`);
        const repairPrompt = `Perbaiki panjang naskah berikut agar sesuai target durasi. Jangan ubah inti cerita, karakter, urutan kejadian, dan kesinambungan. Mode Narasi: keluarkan hanya kata-kata yang benar-benar diucapkan, tanpa arahan visual, timestamp, judul/nomor scene, musik, SFX, atau catatan produksi.\n\nHASIL YANG HARUS DIPERBAIKI:\n${typeof result.text === 'string' ? result.text : JSON.stringify(result)}\n\nTARGET:\n${needsRepair.join('\n')}\n\nKeluarkan hanya hasil akhir. Jika serial, keluarkan JSON valid dengan properti title, format, episodeCount, episodes; setiap episode memiliki episode, title, duration, script.`;
        const repaired = await generateWithChatGPT(repairPrompt);
        if (repaired?.text?.trim()) result = repaired;
      }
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
  lastGeneratedScriptMode = null;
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
// SERIES VOICE PROFILE — IDENTITAS TERKUNCI, DELIVERY PER EPISODE
// ==========================================


function seriesSlug(value) {
  return String(value || 'series').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 70) || 'series';
}

function readSeriesVoiceProfile() {
  return {
    engine: 'gemini',
    language: getVoiceOverLanguage(),
    voice_id: getVoiceOverVoice(),
    identity_locked: true,
    character: {
      gender: $('#seriesVoiceGender')?.value.trim() || '',
      age_description: $('#seriesVoiceAge')?.value.trim() || '',
      accent: $('#seriesVoiceAccent')?.value.trim() || '',
      personality: $('#seriesVoicePersonality')?.value.trim() || ''
    },
    default_delivery: {
      style: 'Emotional storytelling; delivery dianalisis per episode',
      consistency: 'high'
    }
  };
}

function applySeriesVoiceProfile(profile) {
  if (!profile) return;
  activeSeriesVoiceProfile = profile;
  const fields = [
    ['seriesVoiceGender', profile.character?.gender],
    ['seriesVoiceAge', profile.character?.age_description],
    ['seriesVoiceAccent', profile.character?.accent],
    ['seriesVoicePersonality', profile.character?.personality]
  ];
  for (const [id, value] of fields) if ($('#' + id)) $('#' + id).value = value || '';
  if (profile.voice_id && $('#voiceOverVoice')) $('#voiceOverVoice').value = profile.voice_id;
  if (profile.language && $('#voiceOverLanguage')) $('#voiceOverLanguage').value = profile.language;
  if ($('#voiceOverVoice')) $('#voiceOverVoice').disabled = false;
  if ($('#voiceOverLanguage')) $('#voiceOverLanguage').disabled = false;
}


async function saveCurrentSeriesVoiceProfile() {
  if (!activeSeriesId) throw new Error('ID serial belum tersedia untuk menyimpan identitas suara.');
  const result = await apiRequest(
    `/series/${encodeURIComponent(activeSeriesId)}/voice-profile`,
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(readSeriesVoiceProfile()) }
  );
  activeSeriesVoiceProfile = result.voiceProfile;
  applySeriesVoiceProfile(activeSeriesVoiceProfile);
  return activeSeriesVoiceProfile;
}

async function ensureSeriesVoiceProfile() {
  let createdNow = false;
  const name = serialStoryTitle || 'Cerita Serial';
  const id = seriesSlug(name);
  if (activeSeriesId && activeSeriesId !== id) {
    activeSeriesId = '';
    activeSeriesVoiceProfile = null;
    if ($('#voiceOverVoice')) $('#voiceOverVoice').disabled = false;
    if ($('#voiceOverLanguage')) $('#voiceOverLanguage').disabled = false;
  }
  if (!activeSeriesId) {
    const existing = await apiRequest('/series');
    const match = (existing.series || []).find(item => item.series_id === id);
    if (match) {
      activeSeriesId = match.series_id;
    } else {
      const result = await apiRequest('/series', jsonBody({ seriesName: name, seriesId: id }));
      activeSeriesId = result.series?.series_id || id;
      createdNow = true;
    }
  }

  if (createdNow) {
    // Pada serial baru, pilihan voice dan bahasa dari panel menjadi identitas awal.
    activeSeriesVoiceProfile = null;
    await saveCurrentSeriesVoiceProfile();
  } else if (!activeSeriesVoiceProfile) {
    const result = await apiRequest(`/series/${encodeURIComponent(activeSeriesId)}/voice-profile`);
    activeSeriesVoiceProfile = result.voiceProfile || null;
  }

  // Pilihan voice dan bahasa panel menjadi sumber kebenaran; profil lama tidak boleh menimpa pilihan terbaru.
  const selectedVoiceNow = getVoiceOverVoice();
  const selectedLanguageNow = getVoiceOverLanguage();
  if (!activeSeriesVoiceProfile?.voice_id) {
    await saveCurrentSeriesVoiceProfile();
  } else if (activeSeriesVoiceProfile.voice_id !== selectedVoiceNow || activeSeriesVoiceProfile.language !== selectedLanguageNow) {
    activeSeriesVoiceProfile = { ...activeSeriesVoiceProfile, voice_id: selectedVoiceNow, language: selectedLanguageNow, identity_locked: true };
    await saveCurrentSeriesVoiceProfile();
  } else {
    applySeriesVoiceProfile(activeSeriesVoiceProfile);
  }

  if (!activeSeriesVoiceProfile?.voice_id) {
    throw new Error('Profil suara narator belum berhasil disimpan.');
  }
  return activeSeriesVoiceProfile;
}

async function analyzeEpisodeVoiceDelivery(episode) {
  episode.episodeId = episode.episodeId ||
    `episode_${String(episode.episode || 1).padStart(2, '0')}`;
  const script = String(episode.script || '').trim();
  if (!script) throw new Error(`Naskah episode ${episode.episode || ''} kosong.`);

  const profile = activeSeriesVoiceProfile || readMasterVoiceProfile() || {};
  const profileSignature = JSON.stringify({
    voice: profile.voice_id || getVoiceOverVoice(),
    language: profile.language || getVoiceOverLanguage(),
    character: profile.character || {}
  });
  const cached = episodeVoiceDelivery.get(episode.episodeId);
  if (cached?.script === script && cached?.profileSignature === profileSignature) {
    episode.voiceStyle = cached.delivery;
    return cached.delivery;
  }

  // Delivery dianalisis ulang dari naskah episode; identitas narator tidak diubah.
  const result = await requestVoiceOverAI('voice-style', script);
  let data = result;
  if (typeof result?.text === 'string') {
    try { data = parseJson(result.text); }
    catch { throw new Error(`Analisis delivery episode ${episode.episode} tidak menghasilkan JSON valid.`); }
  }
  if (data?.voiceStyle && typeof data.voiceStyle === 'object') data = data.voiceStyle;

  const base = voiceStyleData || readMasterVoiceProfile() || {};
  const delivery = {
    emotion: String(data?.emotion || base.emotion || 'Natural sesuai konteks cerita'),
    intonation: String(data?.intonation || 'Intonasi natural dan ekspresif'),
    pace: String(data?.pace || 'Sedang dan jelas'),
    articulation: String(data?.articulation || 'Jelas dan natural'),
    pauses: String(data?.pauses || 'Jeda pada pergantian gagasan dan akhir kalimat'),
    emphasis: String(data?.emphasis || 'Tekankan bagian emosional dan informasi penting'),
    delivery_style: String(data?.delivery || data?.ttsInstruction || data?.summary ||
      'Satu narator dengan penyampaian natural dan ekspresif.')
  };
  episodeVoiceDelivery.set(episode.episodeId, { script, profileSignature, delivery });
  episode.voiceStyle = delivery;
  return delivery;
}

async function persistSeriesEpisode(episode, voiceStyle) {
  const episodeId = episode.episodeId || `episode_${String(episode.episode).padStart(2, '0')}`;
  return apiRequest(
    `/series/${encodeURIComponent(activeSeriesId)}/episodes/${encodeURIComponent(episodeId)}`,
    {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: episode.title, script: episode.script, cleanedScript: episode.script, voiceStyle })
    }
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

function getMasterVoiceProfileStorageKey() {
  const scope = selectedStoryFormat() === 'serial'
    ? `series:${seriesSlug(serialStoryTitle || 'Cerita Serial')}`
    : 'single';
  return `${MASTER_VOICE_PROFILE_KEY}:${scope}`;
}

function readMasterVoiceProfile() {
  try {
    const raw = localStorage.getItem(getMasterVoiceProfileStorageKey());
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveMasterVoiceProfile() {
  const style = voiceStyleData || {};
  const profile = {
    version: 1,
    voice_id: getVoiceOverVoice(),
    language: getVoiceOverLanguage(),
    ageRange: style.ageRange || '',
    narrator: style.narrator || '',
    voiceCharacter: style.voiceCharacter || '',
    accent: style.accent || '',
    voiceType: style.voiceType || 'Satu suara narator',
    ttsInstruction: style.ttsInstruction || getVoiceOverStyle(),
    updatedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(getMasterVoiceProfileStorageKey(), JSON.stringify(profile));
  } catch (error) { console.warn('Master Voice Profile tidak dapat disimpan lokal:', error); }
  renderMasterVoiceProfile(profile);
  return profile;
}

function renderMasterVoiceProfile(profile = readMasterVoiceProfile()) {
  const host = $('#acMasterVoiceProfile');
  if (!host) return;
  const applyButton = $('#acApplyVoiceRecommendation');
  if (applyButton) applyButton.disabled = !voiceStyleData;
  if (!profile?.voice_id) {
    host.innerHTML = '<p class="ac-vo-muted">Belum dibuat. Jalankan Analisis Style Rekomendasi VO untuk menyimpan identitas narator.</p>';
    return;
  }
  const fields = [
    ['Voice', profile.voice_id],
    ['Bahasa', profile.language || 'Bahasa Indonesia'],
    ['Usia', profile.ageRange],
    ['Karakter vokal', profile.voiceCharacter],
    ['Aksen / dialek', profile.accent],
    ['Deskripsi narator', profile.narrator]
  ].filter(([, value]) => value);
  host.innerHTML = `<div class="ac-master-voice-summary">
    ${fields.map(([label, value]) => `<p><strong>${escapeHTML(label)}:</strong> ${escapeHTML(value)}</p>`).join('')}
    <p class="ac-vo-muted">Profil disimpan lokal. Tidak membutuhkan analisis AI atau kuota tambahan.</p>
    <p class="ac-vo-muted">TTS utama: Gemini Flash. Gemini Flash-Lite memerlukan akses Google Cloud Gemini Enterprise dan belum diaktifkan.</p>
  </div>`;
}

function formatVoiceStyleResult(data) {
  if (typeof data === 'string') return data;

  const labels = [
    ['voiceType', 'Jenis suara'],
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
    voiceMode: getVoiceOverMode(),
    scriptMode: selectedScriptMode()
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
  const button = $('#acAnalyzeVoiceStyle') || $('#analyzeVoiceStyleButton');
  const status = $('#acVoAnalysisStatus') || $('#voiceOverStatus');

  if (busy) return;
  if (!await requireAvailableAI(status)) return;

  try {
    // Untuk serial, simpan/kunci pilihan suara dan bahasa sebelum analisis style dimulai.
    if (selectedStoryFormat() === 'serial') await ensureSeriesVoiceProfile();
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

    // Local Engine membungkus hasil analisis dalam properti voiceStyle.
    // Ratakan envelope agar hasil tampil dan dapat diterapkan di panel.
    if (data?.voiceStyle && typeof data.voiceStyle === 'object') {
      data = {
        ...data.voiceStyle,
        summary: data.summary || data.voiceStyle.summary || ''
      };
    }

    if (selectedScriptMode() !== 'dialog') {
      data.speakers = [];
      data.voiceType = data.voiceType || 'Satu suara narator';
      data.ttsInstruction = [data.ttsInstruction || data.delivery || '', 'Gunakan satu suara narator saja sepanjang naskah. Jangan berganti karakter suara dan jangan membuat suara dialog terpisah.'].filter(Boolean).join(' ');
    }

    voiceStyleData = data;
    saveMasterVoiceProfile();

    const formatted = formatVoiceStyleResult(data);
    setVoiceOverText($('#voiceStyleResult'), formatted);
    if ($('#voiceStyleResult')) $('#voiceStyleResult').hidden = false;

    saveMasterVoiceProfile();
    const applyButton = $('#acApplyVoiceRecommendation');
    if (applyButton) applyButton.disabled = false;
    const applyStatus = $('#acVoApplyStatus');
    if (applyStatus) applyStatus.textContent = 'Rekomendasi siap. Klik TERAPKAN STYLE VO untuk menggunakannya.';
    setStatus(status, 'Analisis Style VO selesai. Rekomendasi siap diterapkan.');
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
  if (!await requireAvailableAI(status)) return;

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
  try {
    return await apiRequest(
      '/tts/generate',
      jsonBody(payload),
      TTS_TIMEOUT
    );
  } catch (error) {
    if (isGeminiQuotaError(error.message)) {
      const accountStatus = $('#geminiAccountsStatus');
      if (accountStatus) accountStatus.textContent = 'Kuota akun Gemini TTS habis. Pilih akun lain pada AKUN AKTIF — GEMINI TTS, lalu tekan GANTI AKUN GEMINI TTS. Audio episode yang sudah selesai tetap dipertahankan.';
      $('#geminiTtsAccountSelect')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      alert('Kuota Gemini TTS pada akun aktif habis atau mencapai batas. Pilih akun lain pada bagian Kelola Akun Gemini, lalu tekan GANTI AKUN GEMINI TTS. Audio yang sudah selesai tidak dihapus.');
    }
    throw error;
  }
}

function splitTextForTTS(value, maxLength = 28000) {
  let remaining = String(value || '').trim();
  const chunks = [];
  while (remaining.length > maxLength) {
    let cut = remaining.lastIndexOf('\n\n', maxLength);
    if (cut < maxLength * 0.55) cut = remaining.lastIndexOf('\n', maxLength);
    if (cut < maxLength * 0.55) {
      const sentenceCut = Math.max(
        remaining.lastIndexOf('. ', maxLength),
        remaining.lastIndexOf('? ', maxLength),
        remaining.lastIndexOf('! ', maxLength)
      );
      cut = sentenceCut >= maxLength * 0.55 ? sentenceCut + 1 : remaining.lastIndexOf(' ', maxLength);
    }
    if (cut < 1) cut = maxLength;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function generateSingleTTS(script, overrides = {}) {
  const cleanScript = String(script || '').trim();
  if (!cleanScript) throw new Error('Naskah VO tidak boleh kosong.');

  const voice = overrides.voice || getVoiceOverVoice();
  const languageCode = overrides.languageCode || getVoiceOverLanguage();
  const style = overrides.style ?? getVoiceOverStyle();

  // Potongan kecil membatasi ukuran audio WAV per respons, bukan hanya ukuran teks.
  const chunks = splitTextForTTS(cleanScript, 4000);
  const audioParts = [];
  let completedParts = 0;

  async function synthesizePart(text, depth = 0) {
    try {
      const result = await requestTTS({
        mode: 'single',
        script: text,
        voice,
        languageCode,
        style
      });
      return [getAudioFromTTSResult(result)];
    } catch (error) {
      const oversized = /Ukuran audio(?: WAV hasil konversi)? melebihi batas/i.test(
        String(error?.message || '')
      );

      // Jika satu bagian tetap terlalu besar, pecah lagi secara adaptif.
      if (!oversized || depth >= 6 || text.length < 350) {
        throw error;
      }

      const smallerChunks = splitTextForTTS(
        text,
        Math.max(150, Math.floor(text.length / 2))
      );

      if (smallerChunks.length < 2) {
        throw error;
      }

      setStatus(
        $('#acVoGenerateStatus') || $('#voiceOverGenerateStatus'),
        'Respons audio terlalu besar. ANIMACUAN otomatis memperkecil bagian dan mencoba kembali...'
      );

      const recoveredParts = [];
      for (const smallerChunk of smallerChunks) {
        recoveredParts.push(...await synthesizePart(smallerChunk, depth + 1));
      }
      return recoveredParts;
    }
  }

  for (let index = 0; index < chunks.length; index++) {
    setStatus(
      $('#acVoGenerateStatus') || $('#voiceOverGenerateStatus'),
      `Membuat audio bagian ${index + 1}/${chunks.length} agar ukuran respons tetap aman...`
    );

    const parts = await synthesizePart(chunks[index]);
    audioParts.push(...parts);
    completedParts++;
  }

  if (!audioParts.length) {
    throw new Error('Gemini tidak menghasilkan audio untuk naskah ini.');
  }

  const audioBlob = audioParts.length === 1
    ? audioParts[0]
    : await mergeWavBlobs(audioParts);

  return {
    audioBlob,
    model: chunks.length === 1 && completedParts === 1 && audioParts.length === 1
      ? 'Gemini TTS'
      : 'Gemini TTS · audio disusun dari beberapa bagian'
  };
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
  if (result?.audioBlob instanceof Blob) return result.audioBlob;
  const base64 = result?.audioBase64 || result?.audio?.base64;
  const mimeType = result?.mimeType || result?.audio?.mimeType || 'audio/wav';
  if (!base64) throw new Error('Respons TTS tidak berisi data audio.');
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
  if (source.type !== 'serial') throw new Error('Sumber yang dipilih bukan naskah serial.');

  const audioBlobs = [];
  const mode = getVoiceOverMode();
  const status = $('#voiceOverGenerateStatus');

  if (mode === 'single') {
    const profile = await ensureSeriesVoiceProfile();
    const lockedVoice = profile.voice_id;
    const count = source.episodes.length;

    for (let index = 0; index < count; index++) {
      const episode = source.episodes[index];
      const script = episode.script.trim();
      if (!script) throw new Error(`Naskah episode ${episode.episode} kosong.`);

      setStatus(status, `Menganalisis delivery episode ${episode.episode}/${count}...`);
      const delivery = await analyzeEpisodeVoiceDelivery(episode);
      await persistSeriesEpisode(episode, delivery);

      const deliveryPrompt = [
        `EMOSI: ${delivery.emotion}`,
        `INTONASI: ${delivery.intonation}`,
        `TEMPO: ${delivery.pace}`,
        `ARTIKULASI: ${delivery.articulation}`,
        `JEDA: ${delivery.pauses}`,
        `PENEKANAN: ${delivery.emphasis}`,
        `ARAHAN PENYAMPAIAN: ${delivery.delivery_style}`,
        'Pertahankan identitas, karakter dasar, gender, usia suara, dan aksen narator dari Voice Profile. Ubah hanya cara penyampaian sesuai arahan episode ini.'
      ].join('. ');

      setStatus(status, `Membuat audio episode ${episode.episode}/${count} dengan voice ${lockedVoice}...`);
      const result = await generateSingleTTS(script, {
        voice: lockedVoice,
        languageCode: profile.language || getVoiceOverLanguage(),
        style: deliveryPrompt
      });
      audioBlobs.push(getAudioFromTTSResult(result));
    }
  } else {
    let sharedVoiceMap = null;
    const allSpeakerNames = collectMultiSpeakerNames(source.episodes.map(episode => episode.script));
    sharedVoiceMap = buildMultiSpeakerVoiceMap(allSpeakerNames);
    setStatus(status, `Voice karakter serial: ${formatMultiSpeakerAssignment(sharedVoiceMap)}`);
    for (let index = 0; index < source.episodes.length; index++) {
      const episode = source.episodes[index];
      const script = episode.script.trim();
      if (!script) throw new Error(`Naskah episode ${episode.episode} kosong.`);
      setStatus(status, `Membuat audio episode ${episode.episode} dari ${source.episodes.length}...`);
      audioBlobs.push(await generateMultiTTS(script, sharedVoiceMap, `Episode ${episode.episode}/${source.episodes.length}`));
    }
  }

  if (!audioBlobs.length) throw new Error('Tidak ada audio episode yang berhasil dibuat.');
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


document.querySelectorAll('input[name="scriptMode"]').forEach(input => {
  input.addEventListener('change', () => {
    document.querySelectorAll('.script-mode-option').forEach(option => {
      const radio = option.querySelector('input');
      option.classList.toggle('active', Boolean(radio?.checked));
    });
    const hint = $('#scriptModeHint');
    if (hint) hint.textContent = selectedScriptMode() === 'narrative'
      ? 'Narasi: hanya teks yang benar-benar diucapkan; tanpa timestamp, nomor/judul scene, arahan visual/kamera, musik, SFX, atau catatan produksi.'
      : 'Dialog: naskah produksi lengkap, termasuk narasi, dialog, adegan, dan arahan visual yang diperlukan.';
  });
});

$('#storyFormat')?.addEventListener('change', updateStoryFormatUI);
$('#episodeCount')?.addEventListener('input', renderEpisodeDurationInputs);
$('#episodeCount')?.addEventListener('change', renderEpisodeDurationInputs);
$('#duration')?.addEventListener('input', updateStoryDuration);

// ==========================================
// EVENT PILIHAN GAYA
// ==========================================

animationFamilySelect?.addEventListener('change', () =>
  renderStyles(animationFamilySelect, animationStyleSelect, animationStyleNote)
);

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

$('#copyScriptInline')?.addEventListener('click', async () => {
  const value = $('#script')?.value || '';
  if (!value.trim()) { setStatus($('#scriptStatus'), 'Belum ada naskah untuk disalin.'); return; }
  try { await copyText(value); setStatus($('#scriptStatus'), 'Naskah berhasil disalin.'); }
  catch (error) { setStatus($('#scriptStatus'), `Gagal menyalin naskah: ${error.message}`); }
});

// ==========================================
// EVENT VO STUDIO
// ==========================================

$('#analyzeVoiceStyleButton')?.addEventListener(
  'click',
  analyzeVoiceStyle
);

// Pembersihan naskah tidak lagi menjadi langkah terpisah; mode Narasi dipilih sebelum menyusun naskah.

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
    const results = await generateSerialVoiceOver();

    setStatus(
      status,
      `Selesai. ${results.length} audio episode tersedia terpisah di daftar hasil. Setiap episode dapat diputar dan diunduh sendiri.`
    );
    setStatus($('#acVoGenerateStatus'), `${results.length} audio episode berhasil dibuat.`);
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



// ==========================================
// INISIALISASI VO STUDIO
// ==========================================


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
    setStatus(narrationStyleNote, `Katalog gaya gagal dimuat: ${error.message}`);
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


// ============================================================================
// ANIMACUAN VO STUDIO — WORKSPACE TERPADU (SINGLE + SERIAL PER EPISODE)
// Identitas narator serial dikunci; audio setiap episode disimpan terpisah.
// ============================================================================

const seriesVoiceAudioResults = new Map();
let seriesVoiceAnalysisApplied = false;

// Public read-only bridge for the isolated MP4 renderer. Audio blobs remain owned
// by the Voice Over workspace; the renderer never mutates the VO result map.
window.ANIMACUAN_RENDER_SOURCE = function getAnimacuanRenderSource(requestedKey) {
  const source = getVoiceOverSource();
  if (source.type === "serial") {
    const selector = document.querySelector("#sceneEpisodeSelect");
    const selectedId = requestedKey || selector?.value || "";
    const index = source.episodes.findIndex((episode, i) => (episode.episodeId || "episode_" + String(episode.episode || i + 1).padStart(2, "0")) === selectedId);
    const episodeIndex = index >= 0 ? index : 0, episode = source.episodes[episodeIndex];
    if (!episode) return null;
    const key = episode.episodeId || "episode_" + String(episode.episode || episodeIndex + 1).padStart(2, "0");
    const audio = seriesVoiceAudioResults.get(key);
    return { type: "serial", key, title: episode.title || "Episode " + (episode.episode || episodeIndex + 1), audioBlob: audio?.blob || null };
  }
  const audio = seriesVoiceAudioResults.get("single");
  return { type: "single", key: "single", title: source.title || "Video Narasi", audioBlob: audio?.blob || generatedVoiceBlob || null };
};

function voEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function voOpenDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else dialog.hidden = false;
}

function voCloseDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  else dialog.hidden = true;
}

function voMoveControl(id, targetId, labelText) {
  const control = $('#' + id);
  const target = $('#' + targetId);
  if (!control || !target) return;
  const label = document.querySelector(`label[for="${id}"]`);
  const wrap = document.createElement('div');
  wrap.className = 'ac-vo-field';
  if (label) wrap.appendChild(label);
  wrap.appendChild(control);
  target.appendChild(wrap);
}

function voAddStyles() {
  if ($('#animacuanVoWorkspaceStyles')) return;
  const style = document.createElement('style');
  style.id = 'animacuanVoWorkspaceStyles';
  style.textContent = `
    #animacuanVoWorkspace{display:grid;gap:15px;margin:14px 0;color:#edf2fa}
    #animacuanVoWorkspace .ac-vo-card{background:#111f34;border:1px solid #354966;border-radius:12px;padding:14px}
    #animacuanVoWorkspace h3{font-size:14px;letter-spacing:.35px;margin:0 0 8px;color:#f0d18b}
    #animacuanVoWorkspace p{font-size:13px;line-height:1.55;color:#b9c7d9;margin:5px 0 11px}
    #animacuanVoWorkspace label{display:block;font-size:12px;font-weight:800;color:#d9e2ee;margin:8px 0 5px}
    #animacuanVoWorkspace input,#animacuanVoWorkspace select,#animacuanVoWorkspace textarea,#animacuanVoWorkspace .ac-vo-field input,#animacuanVoWorkspace .ac-vo-field select,#animacuanVoWorkspace .ac-vo-field textarea{width:100%;box-sizing:border-box;background:#0c1728;color:#f5f7fb;border:1px solid #50617a;border-radius:8px;padding:11px;font:inherit;min-height:42px}
    #animacuanVoWorkspace textarea{min-height:130px;resize:vertical;line-height:1.6}
    #acVoStyleResultSlot{margin-top:12px;padding:12px;border:1px solid #40536d;border-radius:10px;background:#14243a;max-height:260px;overflow-y:auto;overscroll-behavior:contain}
    #acVoStyleResultSlot textarea{min-height:190px}
    #animacuanVoWorkspace .ac-vo-single-only{display:block}
    #animacuanVoWorkspace .ac-vo-single-only[hidden]{display:none}
    #animacuanVoWorkspace button,#animacuanVoDialogs button{border:1px solid #1c5594;border-radius:8px;background:#2463a8;color:#fff;padding:11px 14px;font-weight:800;cursor:pointer}
    #animacuanVoWorkspace button.primary,#animacuanVoDialogs button.primary{background:#2463a8;color:#fff}
    #animacuanVoWorkspace button:disabled,#animacuanVoDialogs button:disabled{opacity:.5;cursor:wait}
    .ac-segmented-control,.ac-radio-two-choice{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:100%;margin:10px 0}
    .ac-segmented-control button,.ac-radio-two-choice button{width:100%;min-width:0;min-height:44px;margin:0;padding:8px 6px;font-size:clamp(10px,2.7vw,12px);line-height:1.25;white-space:normal;overflow-wrap:anywhere;background:#718096!important;border:1px solid #8493a7!important;color:#fff!important;opacity:.52;box-shadow:none}
    .ac-segmented-control button.active,.ac-radio-two-choice button.active{background:#2463a8!important;border-color:#1c5594!important;color:#fff!important;opacity:1;box-shadow:0 0 0 2px rgba(36,99,168,.18)}
    .ac-segmented-control button:disabled{opacity:.28}
    #acVoiceEpisodeEditors .ac-episode-title-heading{font-weight:800;color:#172b49;margin:12px 0 14px;padding:0 2px;font-size:14px;line-height:1.45;overflow-wrap:anywhere}
    #acVoiceEpisodeEditors .ac-episode-title-heading + textarea{margin-top:0}
    .ac-vo-center{display:flex;justify-content:center;margin-top:10px}
    .ac-vo-center button{width:min(100%,430px)}
    .ac-vo-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .ac-vo-dialog{width:min(900px,94vw);max-height:88vh;overflow:auto;background:#101b2e;color:#edf2fa;border:1px solid #9a793b;border-radius:14px;padding:18px}
    .ac-vo-dialog::backdrop{background:#020711cc}
    .ac-vo-dialog h3{color:#f0d18b;margin:0 0 8px}
    .ac-vo-dialog textarea{width:100%;box-sizing:border-box;min-height:220px;background:#0b1728;color:#fff;border:1px solid #536783;border-radius:8px;padding:12px;font:inherit;line-height:1.6}
    .ac-vo-dialog .ac-episode-editor{border:1px solid #40536d;background:#14243a;border-radius:10px;padding:12px;margin:12px 0}
    .ac-vo-dialog .ac-episode-editor h4{margin:0 0 8px;color:#f0d18b}
    .ac-vo-dialog .ac-small-action{font-size:12px;padding:9px 12px;margin-top:9px}
    .ac-vo-dialog .ac-dialog-actions{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:14px;position:sticky;bottom:-18px;background:#101b2e;padding:12px 0 2px}
    #acVoiceEpisodeEditors{display:grid;gap:12px;margin-top:14px}
    #acVoiceEpisodeEditors:empty{display:none}
    #acVoiceEpisodeEditors .ac-episode-editor{border:1px solid #40536d;background:#14243a;border-radius:10px;padding:12px;margin:0}
    #acVoiceEpisodeEditors .ac-episode-editor h4{margin:0 0 8px;color:#f0d18b}
    #acVoiceEpisodeEditors textarea{width:100%;min-height:220px;box-sizing:border-box;background:#0b1728;color:#fff;border:1px solid #536783;border-radius:8px;padding:12px;font:inherit;line-height:1.6;resize:vertical}
    #acVoiceEpisodeEditors .ac-small-action{font-size:12px;padding:9px 12px;margin-top:9px}
    #acVoiceAudioResults{display:grid;gap:10px;margin-top:12px}
    .ac-vo-audio-item{background:#14243a;border:1px solid #40536d;border-radius:10px;padding:12px}
    .ac-vo-audio-item strong{display:block;color:#f0d18b;margin-bottom:8px}
    .ac-vo-audio-item audio{width:100%;margin:5px 0}
    .ac-vo-audio-item button{padding:7px 10px;font-size:12px}
    .ac-vo-muted{font-size:12px;color:#5b6d85}
    #animacuanVoWorkspace{color:#26364d}
    #animacuanVoWorkspace .ac-vo-card{background:#fff;border:1px solid #d5dfeb;border-radius:14px;color:#26364d;box-shadow:0 4px 14px rgba(20,42,72,.06)}
    #animacuanVoWorkspace h3{color:#172b49}
    #animacuanVoWorkspace p{color:#5b6d85}
    #animacuanVoWorkspace label{color:#263b57}
    #animacuanVoWorkspace input,#animacuanVoWorkspace select,#animacuanVoWorkspace textarea,#animacuanVoWorkspace .ac-vo-field input,#animacuanVoWorkspace .ac-vo-field select,#animacuanVoWorkspace .ac-vo-field textarea{background:#f9fbfe;color:#24344b;border:1px solid #cbd7e5;border-radius:10px}
    #acVoStyleResultSlot{background:#f3f7fc;border-color:#d5dfeb}
    #animacuanVoWorkspace button,#animacuanVoDialogs button{border:1px solid #1c5594;border-radius:10px;background:#2463a8;color:#fff;padding:11px 14px;font-weight:800}
    #animacuanVoWorkspace button.primary,#animacuanVoDialogs button.primary{background:#2463a8;color:#fff}
    #acGenerateAllEpisodes{display:block;width:100%;margin:16px 0 4px;padding:16px 18px;font-size:15px;font-weight:900;border-radius:12px;background:#173f70;color:#fff}
    #animacuanVoWorkspace button:hover:not(:disabled),#animacuanVoDialogs button:hover:not(:disabled){background:#347bc7;color:#fff}
    #animacuanVoWorkspace .ac-segmented-control button,#animacuanVoWorkspace .ac-radio-two-choice button,#animacuanVoWorkspace label{cursor:pointer}
    #animacuanVoWorkspace .ac-master-voice-card{margin-top:12px;padding:12px;border:1px solid #d5dfeb;border-radius:10px;background:#f3f7fc;max-height:430px;overflow-y:auto;overscroll-behavior:contain}
    #animacuanVoWorkspace .ac-master-voice-card h3{margin-bottom:5px}
    #animacuanVoWorkspace .ac-master-voice-summary p{margin:5px 0}
    #animacuanVoWorkspace button:disabled{opacity:.42;cursor:not-allowed}
    #acVoiceEpisodeEditors .ac-episode-editor{border:1px solid #d5dfeb;background:#f3f7fc;border-radius:12px;color:#26364d}
    #acVoiceEpisodeEditors .ac-episode-editor h4{color:#172b49}
    #acVoiceEpisodeEditors textarea{background:#fff;color:#24344b;border:1px solid #cbd7e5;border-radius:10px}
    #acVoiceAudioResults .ac-vo-audio-item{background:#f3f7fc;border:1px solid #d5dfeb;border-radius:12px;color:#26364d}
    #acVoiceAudioResults .ac-vo-audio-item strong{color:#172b49}
    @media(max-width:520px){.ac-vo-grid{grid-template-columns:1fr}.ac-vo-dialog{padding:12px}}
  `;
  document.head.appendChild(style);
}

function createTwoChoiceButtons(selectId, labels = {}) {
  const select = $('#' + selectId);
  if (!select || select.dataset.twoChoiceReady === '1' || select.options.length !== 2) return;
  const wrapper = document.createElement('div');
  wrapper.className = 'ac-segmented-control';
  wrapper.setAttribute('role', 'group');
  wrapper.setAttribute('aria-label', select.getAttribute('aria-label') || select.closest('section')?.querySelector('label[for="' + selectId + '"]')?.textContent || 'Pilih salah satu');
  [...select.options].forEach(option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = option.value;
    button.textContent = labels[option.value] || option.textContent.trim();
    button.addEventListener('click', () => {
      if (select.value === option.value) return;
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
    });
    wrapper.appendChild(button);
  });
  function sync() {
    wrapper.querySelectorAll('button').forEach(button => {
      const active = button.dataset.value === select.value;
      button.classList.toggle('active', active);
      button.disabled = Boolean(select.querySelector(`option[value="${CSS.escape(button.dataset.value)}"]`)?.disabled);
      button.setAttribute('aria-pressed', String(active));
    });
  }
  select.addEventListener('change', sync);
  select.insertAdjacentElement('afterend', wrapper);
  select.hidden = true;
  select.dataset.twoChoiceReady = '1';
  sync();
}

function createRadioTwoChoiceButtons(name, labels = {}) {
  const radios = [...document.querySelectorAll(`input[type="radio"][name="${name}"]`)];
  if (radios.length !== 2 || radios[0].dataset.twoChoiceReady === '1') return;
  const wrapper = document.createElement('div');
  wrapper.className = 'ac-radio-two-choice';
  wrapper.setAttribute('role', 'group');
  wrapper.setAttribute('aria-label', name === 'format' ? 'Rasio video' : 'Pilih salah satu');
  radios.forEach(radio => {
    const label = radio.closest('label');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = labels[radio.value] || label?.textContent.trim() || radio.value;
    button.addEventListener('click', () => {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      sync();
    });
    wrapper.appendChild(button);
    radio.dataset.twoChoiceReady = '1';
    if (label) label.hidden = true;
  });
  function sync() {
    wrapper.querySelectorAll('button').forEach((button, index) => {
      const active = radios[index].checked;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }
  radios.forEach(radio => radio.addEventListener('change', sync));
  const row = radios[0].closest('.format-row') || radios[0].parentElement?.parentElement;
  if (row) { row.insertAdjacentElement('afterend', wrapper); row.hidden = true; }
  sync();
}

function buildVoiceOverWorkspace() {
  const section = $('#voiceOverSection');
  if (!section || $('#animacuanVoWorkspace')) return;
  voAddStyles();

  const title = section.querySelector('.step-title');
  const workspace = document.createElement('div');
  workspace.id = 'animacuanVoWorkspace';
  workspace.innerHTML = `
    <div class="ac-vo-card">
      <div id="acVoSourceSlot"></div>
      <p id="acVoSourceHint" class="ac-vo-muted">Pilih naskah tunggal atau seluruh episode serial.</p>
    </div>
    <div class="ac-vo-card">
      <h3>FORMAT AUDIO</h3>

      <div id="acVoAudioFormatSlot"></div>
      
    </div>
    <div class="ac-vo-card">
      <h3>KARAKTER VO</h3>
      <div class="ac-vo-grid"><div id="acVoVoiceSlot"></div><div id="acVoLanguageSlot"></div></div>
      <div class="ac-vo-center"><button id="acAnalyzeVoiceStyle" class="primary" type="button">ANALISA STYLE REKOMENDASI VO</button></div>
      <p id="acVoAnalysisStatus" aria-live="polite"></p>
      <div class="ac-master-voice-card">
        <h3>MASTER VOICE PROFILE</h3>
        <div id="acMasterVoiceProfile"><p class="ac-vo-muted">Profil akan dibuat setelah analisis rekomendasi suara.</p></div>
        <button id="acApplyVoiceRecommendation" class="primary" type="button" disabled>TERAPKAN STYLE VO</button>
        <p id="acVoApplyStatus" class="ac-vo-muted" aria-live="polite">Jalankan analisis Style VO, lalu terapkan rekomendasinya ke pengaturan suara.</p>
      </div>
      <div class="ac-vo-center ac-import-script-row"><button id="acImportStoryScriptTop" class="primary" type="button">AMBIL SKRIP</button></div>
    </div>
    <div class="ac-vo-card">
      <p id="acVoCleanStatus" aria-live="polite">Naskah hasil AMBIL SKRIP dapat diperiksa sebelum diproses menjadi audio.</p>
      <div id="acVoiceEpisodeEditors" class="ac-vo-inline-editors" aria-live="polite"></div>
    </div>
    <div class="ac-vo-card">
      <h3>HASIL AUDIO VOICE OVER</h3>
      <p>Audio naskah tunggal atau setiap episode serial ditampilkan terpisah. Putar dan unduh masing-masing file.</p>
      <div id="acVoiceAudioResults"><p class="ac-vo-muted">Belum ada audio yang dihasilkan.</p></div>
      <p id="acVoGenerateStatus" aria-live="polite"></p>
    </div>
  `;
  if (title) title.insertAdjacentElement('afterend', workspace);
  else section.prepend(workspace);


  // Pertahankan ID kontrol asli agar seluruh fungsi AI dan TTS yang sudah ada tetap digunakan.
  voMoveControl('voiceOverSource', 'acVoSourceSlot');
  const sourceCard = $('#voiceOverSource')?.closest('.ac-vo-card');
  if (sourceCard) sourceCard.hidden = true;
  voMoveControl('voiceOverMode', 'acVoAudioFormatSlot');
  createTwoChoiceButtons('voiceOverMode', { single: 'SINGLE VOICE', multi: 'MULTI VOICE' });
  createTwoChoiceButtons('storyFormat', { single: 'SATU VIDEO', serial: 'SERIES' });
  createRadioTwoChoiceButtons('format', { '9:16': 'VERTIKAL 9:16', '16:9': 'YOUTUBE 16:9' });
  voMoveControl('voiceOverVoice', 'acVoVoiceSlot');
  voMoveControl('voiceOverLanguage', 'acVoLanguageSlot');
  // Atur label agar urutan dan istilah di panel sesuai alur VO terbaru.
  const sourceLabel = document.querySelector('label[for="voiceOverSource"]');
  if (sourceLabel) sourceLabel.textContent = 'SUMBER NASKAH VOICE OVER';
  const modeLabel = document.querySelector('label[for="voiceOverMode"]');
  if (modeLabel) modeLabel.textContent = 'FORMAT AUDIO';
  const voiceLabel = document.querySelector('label[for="voiceOverVoice"]');
  if (voiceLabel) voiceLabel.textContent = 'PILIH SUARA';
  const languageLabel = document.querySelector('label[for="voiceOverLanguage"]');
  if (languageLabel) languageLabel.textContent = 'BAHASA VO';

  // Multi Voice tetap terlihat sebagai pilihan, tetapi dinonaktifkan sampai implementasinya dilanjutkan.
  const mode = $('#voiceOverMode');
  if (mode) {
    mode.value = 'single';
    const multi = mode.querySelector('option[value="multi"]');
    if (multi) {
      multi.disabled = true;
      multi.textContent = 'Multi Voice — ditunda';
    }
    const single = mode.querySelector('option[value="single"]');
    if (single) single.textContent = 'Single Voice — satu narator';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Sembunyikan panel VO lama agar tidak ada kontrol ganda, tanpa menghapus ID yang dipakai fungsi lama.
  [...section.children].forEach(node => {
    if (node === title || node === workspace) return;
    node.style.display = 'none';
  });


  $('#acAnalyzeVoiceStyle')?.addEventListener('click', async () => {
    const applyButton = $('#acApplyVoiceRecommendation');
    if (applyButton) applyButton.disabled = true;
    await analyzeVoiceStyle();
  });
  $('#acApplyVoiceRecommendation')?.addEventListener('click', () => {
    const data = voiceStyleData || {};
    const instruction = String(data.ttsInstruction || data.delivery || data.voiceDirection || formatVoiceStyleResult(data) || '').trim();
    if (!instruction) {
      const status = $('#acVoApplyStatus');
      if (status) status.textContent = 'Rekomendasi belum berisi arahan pembawaan yang dapat diterapkan. Jalankan analisis ulang.';
      return;
    }
    const styleField = $('#voiceOverStyle');
    if (styleField) styleField.value = instruction;
    const recommendedVoice = String(data.voiceId || data.voice_id || data.recommendedVoice || '').trim();
    const voiceSelect = $('#voiceOverVoice');
    if (voiceSelect && recommendedVoice && [...voiceSelect.options].some(option => option.value === recommendedVoice)) voiceSelect.value = recommendedVoice;
    saveMasterVoiceProfile();
    const status = $('#acVoApplyStatus');
    if (status) status.textContent = 'Style VO berhasil diterapkan. Pengaturan ini akan digunakan saat Generate Voice Over.';
  });

  $('#acImportStoryScriptTop')?.addEventListener('click', importStoryScriptToVO);
  $('#voiceOverMode')?.addEventListener('change', () => {
    const selected = getVoiceOverMode();
    if (selected === 'multi') {
      $('#voiceOverMode').value = 'single';
      setStatus($('#acVoFormatHint'), 'Multi Voice masih ditunda. Untuk saat ini gunakan Single Voice.');
    }
  });
  $('#voiceOverSource')?.addEventListener('change', updateVoiceOverWorkspaceMode);
  $('#storyFormat')?.addEventListener('change', updateVoiceOverWorkspaceMode);
  updateVoiceOverWorkspaceMode();
  renderMasterVoiceProfile();
  $('#voiceOverVoice')?.addEventListener('change', () => { if (voiceStyleData) saveMasterVoiceProfile(); });
  $('#voiceOverLanguage')?.addEventListener('change', () => { if (voiceStyleData) saveMasterVoiceProfile(); });


}

function applySeriesVoiceProfile(profile) {
  if (!profile) return;
  activeSeriesVoiceProfile = profile;
  const fields = [
    ['seriesVoiceGender', profile.character?.gender],
    ['seriesVoiceAge', profile.character?.age_description],
    ['seriesVoiceAccent', profile.character?.accent],
    ['seriesVoicePersonality', profile.character?.personality]
  ];
  for (const [id, value] of fields) if ($('#' + id)) $('#' + id).value = value || '';
  if (profile.voice_id && $('#voiceOverVoice')) $('#voiceOverVoice').value = profile.voice_id;
  if (profile.language && $('#voiceOverLanguage')) $('#voiceOverLanguage').value = profile.language;
  if ($('#voiceOverVoice')) $('#voiceOverVoice').disabled = Boolean(profile.identity_locked);
  if ($('#voiceOverLanguage')) $('#voiceOverLanguage').disabled = Boolean(profile.identity_locked);
}

function updateVoiceOverWorkspaceMode() {
  const serial = selectedStoryFormat() === 'serial';
  const source = $('#voiceOverSource');
  if (source) {
    const option = source.querySelector('option[value="serial-all"]');
    if (option) option.textContent = 'Series — seluruh episode';
    if (serial && source.value === 'auto') source.value = 'serial-all';
    if (!serial && source.value === 'serial-all') source.value = 'auto';
  }
  const mode = $('#voiceOverMode');
  if (mode) {
    const multi = mode.querySelector('option[value="multi"]');
    if (multi) { multi.disabled = true; multi.textContent = 'Multi Voice — ditunda'; }
    const single = mode.querySelector('option[value="single"]');
    if (single) single.textContent = 'Single Voice — satu narator';
    if (mode.value === 'multi') mode.value = 'single';
  }
  const sourceHint = $('#acVoSourceHint');
  if (sourceHint) sourceHint.textContent = serial
    ? 'Format serial aktif. Naskah Voice Over akan disiapkan dan diedit secara terpisah untuk setiap episode.'
    : 'Naskah tunggal diproses sebagai satu kisah oleh satu narator.';
  const formatHint = $('#acVoFormatHint');
  if (formatHint) formatHint.textContent = 'Single Voice aktif: satu narator membawakan kisah secara runtut, menggunakan POV orang pertama bila sesuai dengan naskah.';
  renderMasterVoiceProfile();
}

function stripVoiceOverTimestamps(script) {
  const lines = String(script || '').replace(/\r/g, '').split('\n');
  const output = [];
  const sceneHeading = /^\s*(?:#{1,6}\s*)?(?:(?:SCENE|SCENA|ADEGAN)\s*(?:#|NO\.?\s*)?\d+[A-Z]?\s*[:.\-–—|)]*.*|(?:BAB|BAGIAN|SEKUEN|SEQUENCE|SHOT)\s*(?:#|NO\.?\s*)?\d+\s*[:.\-–—|)]*.*)\s*$/i;
  const visualOnly = /^\s*(?:\[|\()?\s*(?:ARAHAN\s+VISUAL|VISUAL(?:ISASI)?|PROMPT\s+VISUAL|DESKRIPSI\s+VISUAL|KAMERA|CAMERA|SHOT\s+TYPE|ANGLE|SUDUT\s+KAMERA|LOKASI|SETTING\s+VISUAL|WAKTU\s+ADEGAN|AKSI\s+VISUAL|GERAKAN\s+KAMERA|TRANSISI|CUT\s+TO|FADE\s*(?:IN|OUT)?|ESTABLISHING\s+SHOT|B-ROLL|ILUSTRASI|CATATAN\s+PRODUKSI|CATATAN\s+EDITOR|SFX|SOUND\s+EFFECT|MUSIK|BACKGROUND\s+MUSIC|DURASI\s+SCENE)\s*[:\-–—].*?(?:\]|\))?\s*$/i;
  const numberedScene = /^\s*\d{1,3}\s*[.)\-–—:]\s*(?:(?:SCENE|SCENA|ADEGAN|INT\.?|EXT\.?|VISUAL|KAMERA|SHOT|LOKASI|ARAHAN)\b).*$/i;
  const bareProduction = /^\s*(?:INT\.?|EXT\.?|INT\.?\/EXT\.?|CLOSE\s*UP|WIDE\s*SHOT|MEDIUM\s*SHOT|LONG\s*SHOT|PAN\s*(?:LEFT|RIGHT)?|TILT\s*(?:UP|DOWN)?|ZOOM\s*(?:IN|OUT)?|DOLLY|TRACKING\s*SHOT)\b.*$/i;
  const timeRange = /^\s*(?:\d{1,2}:)?\d{2}:\d{2}[,.]?\d*\s*(?:-->|[-–—])\s*(?:\d{1,2}:)?\d{2}:\d{2}[,.]?\d*\s*$/;
  const timestampOnly = /^\s*(?:\[|\()?\d{1,2}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?(?:\]|\))?\s*$/;
  const speakerLabels = /^(?:NARATOR|NARRATOR|NARASI|DIALOG|DIALOGUE|LARAS|HADI|LISA|IBU|MAMAK|BAPAK|AYAH|IBUNDA|ANAK)\s*:\s*/i;
  const uppercaseSpeakerLabel = /^[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ0-9 ._'’-]{1,35}\s*:\s*/;
  for (let raw of lines) {
    let line = raw.trim();
    if (!line) { output.push(''); continue; }
    if (timeRange.test(line) || timestampOnly.test(line) || sceneHeading.test(line) || numberedScene.test(line) || visualOnly.test(line) || bareProduction.test(line)) continue;
    // Remove timecode prefix, including SRT/VTT cue numbers that stand alone.
    line = line.replace(/^\s*\d{1,5}\s*$/, '');
    line = line.replace(/^\s*(?:\[|\()?\d{1,2}:\d{2}(?::\d{2})?(?:[,.]\d{1,3})?(?:\]|\))?\s*(?:[-–—|:]+\s*)?/, '');
    // Remove inline visual/production notes in brackets, but retain spoken parenthetical text.
    line = line.replace(/\[(?:ARAHAN\s+VISUAL|VISUAL|KAMERA|CAMERA|SHOT|ANGLE|LOKASI|AKSI|SFX|MUSIK|TRANSISI|CATATAN\s+PRODUKSI)[^\]]*\]/gi, ' ');
    // Remove a clear speaker tag so the narrator reads only the spoken words.
    line = line.replace(speakerLabels, '');
    line = line.replace(uppercaseSpeakerLabel, '');
    line = line.replace(/^(?:narasi|narator|narrator|dialog|dialogue)\s*:\s*/i, '');
    line = line.replace(/^\(?\s*(?:kamera|camera|visual|close\s*up|wide\s*shot|medium\s*shot|angle|pan|zoom|cut\s*to|fade\s*(?:in|out))\b[^)]*\)?\s*/i, '');
    line = line.replace(/\s{2,}/g, ' ').trim();
    if (line) output.push(line);
  }
  // Compact excessive blank lines while preserving paragraph/dialogue breaks.
  return output.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function importStoryScriptToVO() {
  if (busy) return;
  const status = $('#acVoCleanStatus');
  const buttons = [$('#acImportStoryScriptTop')].filter(Boolean);
  try {
    const source = getVoiceOverSource();
    busy = true;
    buttons.forEach(button => setBusy(button, true, 'MENGAMBIL SKRIP...'));
    const host = $('#acVoiceEpisodeEditors');
    host.innerHTML = '<p class="ac-vo-muted">Memuat naskah dari tahap Susun Naskah...</p>';

    if (source.type === 'single') {
      let script = source.script;
      if (selectedScriptMode() === 'dialog' || lastGeneratedScriptMode !== 'narrative') {
        setStatus(status, 'AI sedang mengambil hanya narasi dan dialog yang benar-benar diucapkan untuk naskah VO...');
        const cleaned = await requestVoiceOverAI('clean-voice-script', script);
        script = String(cleaned.cleanedScript || cleaned.text || '').trim();
        if (!script) throw new Error('AI tidak menghasilkan naskah narasi bersih.');
      }
      $('#voiceOverScript').value = script;
      cleanedVoiceScript = script;
      voRenderSingleScriptEditor();
      setStatus(status, 'Naskah tunggal berhasil diambil. Periksa teks, lalu tekan GENERATE NASKAH TUNGGAL atau IMPORT MANUAL VO.');
      return;
    }

    const episodes = [];
    for (const episode of source.episodes) {
      let script = episode.script;
      if (selectedScriptMode() === 'dialog' || lastGeneratedScriptMode !== 'narrative') {
        setStatus(status, `AI sedang mengambil narasi dan dialog yang diucapkan dari episode ${episode.episode}...`);
        const cleaned = await requestVoiceOverAI('clean-voice-script', script);
        script = String(cleaned.cleanedScript || cleaned.text || '').trim();
        if (!script) throw new Error(`AI gagal membersihkan naskah episode ${episode.episode}.`);
      }
      episodes.push({ ...episode, script });
    }
    renderVoiceEpisodeEditors(episodes);
    setStatus(status, `${episodes.length} skrip episode berhasil diambil. Setiap episode dapat di-generate atau diimpor manual secara terpisah.`);
  } catch (error) {
    setStatus(status, `Gagal mengambil skrip: ${error.message}`);
  } finally {
    busy = false;
    buttons.forEach(button => setBusy(button, false));
  }
}

function attachManualVoiceImport(card, resultId, title, filename) {
  const importButton = document.createElement('button');
  importButton.type = 'button';
  importButton.className = 'ac-small-action';
  importButton.textContent = 'IMPORT MANUAL VO';
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'audio/*,.wav,.mp3,.m4a,.ogg,.flac';
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!(file.type.startsWith('audio/') || /\.(wav|mp3|m4a|ogg|flac|aac)$/i.test(file.name))) {
      setStatus(status, 'File yang dipilih bukan file audio.');
      input.value = '';
      return;
    }
    const old = seriesVoiceAudioResults.get(resultId);
    if (old?.url) URL.revokeObjectURL(old.url);
    const episodeEditor = card.querySelector('.ac-episode-script');
    const scriptSnapshot = episodeEditor
      ? episodeEditor.value.trim()
      : ($('#voiceOverScript')?.value || '').trim();
    seriesVoiceAudioResults.set(resultId, {
      url: URL.createObjectURL(file), blob: file,
      filename: file.name || filename, title,
      script: scriptSnapshot, imported: true
    });
    renderEpisodeAudioResults();
    setStatus(status, `Audio manual berhasil dimuat: ${file.name}`);
    input.value = '';
  });
  const status = document.createElement('p');
  status.className = 'ac-vo-muted';
  status.setAttribute('aria-live', 'polite');
  importButton.addEventListener('click', () => input.click());
  card.appendChild(importButton);
  card.appendChild(input);
  card.appendChild(status);
}

function voRenderSingleScriptEditor() {
  const script = $('#voiceOverScript');
  const host = $('#acVoiceEpisodeEditors');
  if (!script || !host) return;
  const editorField = script.closest('.ac-vo-field') || script;
  const preview = String(script.value || '').trim().split(/\s+/).slice(0, 18).join(' ');
  host.innerHTML = `<div class="ac-episode-editor"><details class="ac-script-import-details"><summary><strong>NASKAH TUNGGAL</strong><span>${voEscape(preview)}${String(script.value || '').trim().split(/\s+/).length > 18 ? '…' : ''}</span></summary></details></div>`;
  const card = host.querySelector('.ac-episode-editor');
  const details = card.querySelector('details');
  details.appendChild(editorField);
  const generate = document.createElement('button');
  generate.type = 'button';
  generate.className = 'ac-small-action primary';
  generate.textContent = 'GENERATE EPISODE INI';
  generate.addEventListener('click', generateSingleDialogAudio);
  card.appendChild(generate);
  const status = document.createElement('p');
  status.id = 'acSingleEpisodeStatus';
  status.className = 'ac-vo-muted';
  card.appendChild(status);
  attachManualVoiceImport(card, 'single', 'Voice Over — Naskah Tunggal', 'animacuan-voiceover-manual.wav');
}

function renderVoiceEpisodeEditors(episodes) {
  const host = $('#acVoiceEpisodeEditors');
  if (!host) return;
  host.innerHTML = '';
  episodes.forEach((episode, index) => {
    const id = episode.episodeId || `episode_${String(episode.episode || index + 1).padStart(2, '0')}`;
    const card = document.createElement('div');
    card.className = 'ac-episode-editor';
    card.dataset.episodeId = id;
    const preview = String(episode.script || '').trim().split(/\s+/).slice(0, 18).join(' ');
    card.innerHTML = `
      <details class="ac-script-import-details">
        <summary><strong>EPISODE ${voEscape(episode.episode || index + 1)}</strong><span>${voEscape(preview)}${String(episode.script || '').trim().split(/\s+/).length > 18 ? '…' : ''}</span></summary>
        <div class="ac-episode-title-heading">${voEscape(episode.title || 'Tanpa judul')}</div>
        <textarea class="ac-episode-script" data-episode-id="${voEscape(id)}" aria-label="Naskah Voice Over Episode ${index + 1}">${voEscape(episode.script || '')}</textarea>
      </details>
      <button type="button" class="ac-small-action ac-generate-one-episode primary" data-episode-id="${voEscape(id)}">GENERATE EPISODE INI</button>
      <span class="ac-vo-muted" data-episode-status="${voEscape(id)}"></span>`;
    host.appendChild(card);
    const status = card.querySelector(`[data-episode-status="${CSS.escape(id)}"]`);
    attachManualVoiceImport(card, id, `Episode ${episode.episode || index + 1} — ${episode.title || ''}`, `animacuan-episode-${String(episode.episode || index + 1).padStart(2, '0')}.wav`);
  });
  host.querySelectorAll('.ac-generate-one-episode').forEach(button => button.addEventListener('click', () => generateOneEpisodeAudio(button.dataset.episodeId)));

  const batch = document.createElement('button');
  batch.type = 'button';
  batch.id = 'acGenerateAllEpisodes';
  batch.className = 'ac-generate-all-episodes primary';
  batch.textContent = 'GENERATE OTOMATIS SELURUH EPISODE';
  batch.addEventListener('click', generateAllEpisodeAudios);
  host.appendChild(batch);
}

async function generateSingleDialogAudio() {
  if (busy) return;
  const script = $('#voiceOverScript')?.value.trim() || '';
  const status = $('#acSingleEpisodeStatus');
  if (!script) { setStatus(status, 'Naskah VO masih kosong.'); return; }
  const button = $('#acVoiceEpisodeEditors')?.querySelector('button');
  try {
    busy = true;
    setBusy(button, true, 'GENERATE...');
    setStatus(status, 'Membuat audio narator...');
    const style = [
      'Single Voice: satu narator menyampaikan kisah secara utuh dan natural.',
      'Gunakan pembawaan POV orang pertama jika sesuai dengan naskah.',
      getVoiceOverStyle()
    ].filter(Boolean).join(' ');
    const result = await generateSingleTTS(script, { style });
    const blob = getAudioFromTTSResult(result);
    const old = seriesVoiceAudioResults.get('single');
    if (old?.url) URL.revokeObjectURL(old.url);
    seriesVoiceAudioResults.set('single', {
      url: URL.createObjectURL(blob), blob,
      filename: 'animacuan-voiceover.wav',
      title: 'Voice Over — Naskah Tunggal',
      script: script.trim(),
      voiceId: getVoiceOverVoice(),
      language: getVoiceOverLanguage(),
      imported: false
    });
    renderEpisodeAudioResults();
    setStatus(status, 'Audio berhasil dibuat. Hasil tersedia di daftar audio.');
    setStatus($('#acVoGenerateStatus'), 'Audio naskah tunggal berhasil dibuat.');
  } catch (error) {
    setStatus(status, `Gagal membuat audio: ${error.message}`);
  } finally {
    busy = false;
    setBusy(button, false);
  }
}

function readEditedEpisode(episodeId) {
  const textarea = document.querySelector(`.ac-episode-script[data-episode-id="${CSS.escape(episodeId)}"]`);
  if (!textarea) throw new Error('Editor episode tidak ditemukan.');
  const original = serialEpisodes.find((item, index) => (item.episodeId || `episode_${String(item.episode || index + 1).padStart(2, '0')}`) === episodeId);
  const fromSource = getVoiceOverSource().episodes.find((item, index) => (item.episodeId || `episode_${String(item.episode || index + 1).padStart(2, '0')}`) === episodeId);
  return { ...(fromSource || original || {}), episodeId, script: textarea.value.trim() };
}

async function generateEpisodeBlob(episode) {
  if (!episode.script) throw new Error(`Naskah episode ${episode.episode} kosong.`);
  const durationSeconds = Math.max(60, Number(episode.duration) || 180);
  const spokenWords = countWords(episode.script);
  const targetMinimumWords = Math.round((durationSeconds / 60) * 120);
  const minimumWords = Math.max(1, targetMinimumWords - Math.max(10, Math.ceil(targetMinimumWords * 0.03)));
  if (spokenWords < minimumWords) {
    throw new Error(`Naskah Episode ${episode.episode} hanya ${spokenWords} kata. Untuk durasi ${formatDuration(durationSeconds)}, minimal ${minimumWords} kata agar audio tidak jauh lebih pendek. Kembali ke tahap Naskah dan susun ulang dalam mode NARATOR.`);
  }
  const profile = await ensureSeriesVoiceProfile();
  const lockedVoice = profile.voice_id;
  const delivery = await analyzeEpisodeVoiceDelivery(episode);
  await persistSeriesEpisode(episode, delivery);
  const style = [
    `EMOSI: ${delivery.emotion || 'sesuai konteks cerita'}`,
    `INTONASI: ${delivery.intonation || 'natural dan ekspresif'}`,
    `TEMPO: ${delivery.pace || 'sedang'}`,
    `ARTIKULASI: ${delivery.articulation || 'jelas'}`,
    `JEDA: ${delivery.pauses || 'sesuai tanda baca dan emosi'}`,
    `PENEKANAN: ${delivery.emphasis || 'pada bagian penting'}`,
    `ARAHAN: ${delivery.delivery_style || 'narasi natural'}`,
    'Single Voice: satu narator menyampaikan kisah secara runtut; gunakan POV orang pertama jika sesuai naskah.',
    getVoiceOverStyle(),
    'Jangan mengubah identitas, gender, usia, karakter dasar, atau aksen narator yang sudah dikunci. Sesuaikan hanya delivery episode ini.'
  ].join('. ');
  const result = await generateSingleTTS(episode.script, {
    voice: lockedVoice,
    languageCode: profile.language || getVoiceOverLanguage(),
    style
  });
  return getAudioFromTTSResult(result);
}

function addEpisodeAudioResult(episode, blob) {
  const id = episode.episodeId || `episode_${String(episode.episode || 1).padStart(2, '0')}`;
  const old = seriesVoiceAudioResults.get(id);
  if (old?.url) URL.revokeObjectURL(old.url);
  const url = URL.createObjectURL(blob);
  const filename = `animacuan-episode-${String(episode.episode || 1).padStart(2, '0')}.wav`;
  seriesVoiceAudioResults.set(id, {
    url, blob, filename, title: episode.title || `Episode ${episode.episode}`,
    script: String(episode.script || '').trim(),
    voiceId: activeSeriesVoiceProfile?.voice_id || getVoiceOverVoice(),
    language: activeSeriesVoiceProfile?.language || getVoiceOverLanguage(),
    imported: false
  });
  renderEpisodeAudioResults();
}

function renderEpisodeAudioResults() {
  const host = $('#acVoiceAudioResults');
  if (!host) return;
  if (!seriesVoiceAudioResults.size) {
    host.innerHTML = '<p class="ac-vo-muted">Belum ada audio yang dihasilkan.</p>';
    return;
  }
  host.innerHTML = '';
  for (const [id, item] of seriesVoiceAudioResults) {
    const card = document.createElement('div');
    card.className = 'ac-vo-audio-item';
    card.innerHTML = `<strong>${voEscape(item.title)}</strong><audio controls preload="metadata" src="${item.url}"></audio><button type="button" data-download-audio="${voEscape(id)}">⬇ UNDUH AUDIO</button>`;
    host.appendChild(card);
  }
  host.querySelectorAll('[data-download-audio]').forEach(button => button.addEventListener('click', () => {
    const item = seriesVoiceAudioResults.get(button.dataset.downloadAudio);
    if (!item) return;
    const link = document.createElement('a'); link.href = item.url; link.download = item.filename;
    document.body.appendChild(link); link.click(); link.remove();
  }));
}

async function generateOneEpisodeAudio(episodeId) {
  if (busy) return;
  const button = document.querySelector(`.ac-generate-one-episode[data-episode-id="${CSS.escape(episodeId)}"]`);
  const status = document.querySelector(`[data-episode-status="${CSS.escape(episodeId)}"]`);
  try {
    const episode = readEditedEpisode(episodeId);
    if (!episode.script) throw new Error('Naskah episode masih kosong.');
    busy = true; setBusy(button, true, 'GENERATE...');
    setStatus(status, 'Menganalisis delivery dan membuat audio...');
    const blob = await generateEpisodeBlob(episode);
    addEpisodeAudioResult(episode, blob);
    setStatus(status, 'Audio episode berhasil dibuat.');
    setStatus($('#acVoGenerateStatus'), `Audio episode ${episode.episode} berhasil dibuat.`);
  } catch (error) { setStatus(status, `Gagal: ${error.message}`); }
  finally { busy = false; setBusy(button, false); }
}

async function generateAllEpisodeAudios() {
  if (busy) return;
  const buttons = $('#acGenerateAllEpisodes');
  const textareas = [...document.querySelectorAll('.ac-episode-script')];
  if (!textareas.length) {
    setStatus($('#acVoGenerateStatus'), 'Bersihkan naskah serial terlebih dahulu agar editor episode tersedia.');
    return;
  }
  busy = true; setBusy(buttons, true, 'MEMPROSES SEMUA EPISODE...');
  setStatus($('#acVoGenerateStatus'), 'Menyiapkan profil narator dan antrean audio episode...');
  try {
    const episodes = textareas.map(textarea => readEditedEpisode(textarea.dataset.episodeId));
    if (episodes.some(item => !item.script)) throw new Error('Ada naskah episode yang masih kosong.');
    const profile = await ensureSeriesVoiceProfile();
    const pending = episodes.filter(episode => {
      const existing = seriesVoiceAudioResults.get(episode.episodeId);
      if (!existing || existing.script !== episode.script.trim()) return true;
      if (existing.imported) return false;
      return existing.voiceId !== profile.voice_id || existing.language !== profile.language;
    });
    if (!pending.length) {
      setStatus($('#acVoGenerateStatus'), 'Semua audio masih sesuai dengan naskah dan profil suara saat ini.');
      return;
    }
    const pendingIds = new Set(pending.map(episode => episode.episodeId));
    let completedThisRun = 0;
    for (let i = 0; i < episodes.length; i++) {
      const episode = episodes[i];
      if (!pendingIds.has(episode.episodeId)) continue;
      setStatus($('#acVoGenerateStatus'), `Generate episode ${i + 1}/${episodes.length}...`);
      const blob = await generateEpisodeBlob(episode);
      addEpisodeAudioResult(episode, blob);
      completedThisRun++;
      const status = document.querySelector(`[data-episode-status="${CSS.escape(episode.episodeId)}"]`);
      setStatus(status, 'Selesai — audio tersedia di daftar hasil.');
    }
    setStatus($('#acVoGenerateStatus'), `Selesai. ${completedThisRun} audio baru dibuat; hasil yang sudah selesai dipertahankan.`);
  } catch (error) {
    setStatus($('#acVoGenerateStatus'), `Generate otomatis terhenti: ${error.message}`);
  } finally { busy = false; setBusy(buttons, false); }
}

async function generateCurrentVoiceSource() {
  if (busy) return;
  try {
    const source = getVoiceOverSource();
    if (source.type === 'serial') {
      setStatus($('#acVoGenerateStatus'), 'Editor episode tersedia tepat di bawah tombol Bersihkan dan Siapkan Naskah VO.');
      return;
    }
    const script = $('#voiceOverScript')?.value.trim() || source.script;
    if (!script) throw new Error('Naskah VO masih kosong.');
    busy = true; setBusy($('#acGenerateSingleVoice'), true, 'MEMBUAT AUDIO...');
    const result = await generateSingleTTS(script);
    const blob = getAudioFromTTSResult(result);
    setGeneratedAudio(blob, 'animacuan-voiceover.wav');
    const host = $('#acVoiceAudioResults');
    host.innerHTML = '';
    const card = document.createElement('div'); card.className = 'ac-vo-audio-item';
    card.innerHTML = '<strong>Voice Over — Naskah Tunggal</strong>';
    const audio = document.createElement('audio'); audio.controls = true; audio.src = generatedVoiceUrl;
    const linkButton = document.createElement('button'); linkButton.type = 'button'; linkButton.textContent = '⬇ UNDUH AUDIO';
    linkButton.addEventListener('click', downloadVoiceOver);
    card.append(audio, linkButton); host.appendChild(card);
    setStatus($('#acVoGenerateStatus'), 'Audio naskah tunggal berhasil dibuat.');
  } catch (error) { setStatus($('#acVoGenerateStatus'), `Gagal membuat audio: ${error.message}`); }
  finally { busy = false; setBusy($('#acGenerateSingleVoice'), false); }
}

function initializeVoiceOver() {
  buildVoiceOverWorkspace();
  const sourceSelect = $('#voiceOverSource');
  if (sourceSelect) sourceSelect.addEventListener('change', updateVoiceOverWorkspaceMode);
}

// Override serial generator: never merge episode audio files.
async function generateSerialVoiceOver() {
  const source = getVoiceOverSource();
  if (source.type !== 'serial') throw new Error('Sumber yang dipilih bukan naskah serial.');
  const editors = [...document.querySelectorAll('.ac-episode-script')];
  const episodes = editors.length
    ? editors.map(editor => readEditedEpisode(editor.dataset.episodeId))
    : source.episodes;
  if (!episodes.length) throw new Error('Belum ada episode untuk dibuat audionya.');
  if (episodes.some(episode => !episode.script.trim())) {
    throw new Error('Ada naskah episode yang kosong. Periksa editor sebelum generate.');
  }
  const results = [];
  await ensureSeriesVoiceProfile();
  for (let index = 0; index < episodes.length; index++) {
    const episode = episodes[index];
    setStatus($('#voiceOverGenerateStatus'), `Memproses audio episode ${index + 1}/${episodes.length}...`);
    const blob = await generateEpisodeBlob(episode);
    addEpisodeAudioResult(episode, blob);
    results.push({ episode, blob });
  }
  return results;
}

// The compact integrated workspace owns the serial flow; legacy single audio
// controls remain available for backward compatibility but are not duplicated.
async function initializeApp() {
  initializeCharacterGuide();
  initializeAIProvider();
  initializeVoiceOver();
  initializeStoryboard();
  initializeGeminiAccountManager();
  try { await loadLibrary(); }
  catch (error) { setStatus(narrationStyleNote, `Katalog gaya gagal dimuat: ${error.message}`); }
  updateStoryFormatUI();
  updateCharacterGuideStatus();
  $('#characterGuide')?.addEventListener('input', updateCharacterGuideStatus);
  await Promise.all([checkEngine(), loadApiKeyStatus(), loadProviderStatus()]);
  updateVoiceOverWorkspaceMode();
}

initializeApp();
