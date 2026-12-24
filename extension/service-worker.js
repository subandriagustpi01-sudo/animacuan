
const CHATGPT_URL = 'https://chatgpt.com/';

const CHATGPT_MATCHES = [
  'https://chatgpt.com/*',
  'https://chat.openai.com/*'
];

const CONTENT_SCRIPT_FILE = 'chatgpt-content.js';
const CONTENT_SCRIPT_TARGET = 'ANIMACUAN_CHATGPT_CONTENT';
const WORKER_MESSAGE_TARGET = 'ANIMACUAN_CHATGPT';

const DEFAULT_TIMEOUT = 600000;

// ==========================================
// LOCAL ENGINE AUTO-START
// ==========================================

const NATIVE_HOST_NAME = 'com.animacuan.local_engine';
const LOCAL_ENGINE_URL = 'http://127.0.0.1:8765';
const LOCAL_ENGINE_HEALTH_URL = `${LOCAL_ENGINE_URL}/health`;

const LOCAL_ENGINE_START_TIMEOUT = 45000;
const LOCAL_ENGINE_RETRY_INTERVAL = 1000;

let localEngineStartPromise = null;

async function checkLocalEngine() {
  try {
    const response = await fetch(LOCAL_ENGINE_HEALTH_URL, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) {
      return {
        ok: false,
        connected: false,
        message: `Local Engine merespons dengan HTTP ${response.status}.`
      };
    }

    const data = await response.json().catch(() => ({}));

    return {
      ok: true,
      connected: true,
      message: 'Local Engine aktif dan API siap digunakan.',
      data
    };
  } catch (error) {
    return {
      ok: false,
      connected: false,
      message: 'Local Engine belum merespons.'
    };
  }
}

async function startLocalEngineNative() {
  if (!chrome.runtime.sendNativeMessage) {
    throw new Error(
      'Native Messaging tidak tersedia. Periksa izin nativeMessaging pada manifest.json.'
    );
  }

  return await new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(
      NATIVE_HOST_NAME,
      {
        action: 'START_LOCAL_ENGINE',
        projectPath: 'E:\\ANIMACUAN\\local-engine',
        serverFile: 'server.mjs',
        host: '127.0.0.1',
        port: 8765
      },
      response => {
        const runtimeError = chrome.runtime.lastError;

        if (runtimeError) {
          reject(
            new Error(
              `Native Host gagal dihubungi: ${runtimeError.message}`
            )
          );
          return;
        }

        if (!response || response.ok !== true) {
          reject(
            new Error(
              response?.message ||
              'Native Host gagal menjalankan Local Engine.'
            )
          );
          return;
        }

        resolve(response);
      }
    );
  });
}

async function waitForLocalEngine(timeout = LOCAL_ENGINE_START_TIMEOUT) {
  const started = Date.now();

  while (Date.now() - started < timeout) {
    const status = await checkLocalEngine();

    if (status.connected) {
      return status;
    }

    await delay(LOCAL_ENGINE_RETRY_INTERVAL);
  }

  throw new Error(
    'Local Engine belum siap setelah menunggu. Periksa Native Host dan server.mjs.'
  );
}

async function ensureLocalEngine() {
  // Jika API sudah aktif, tidak perlu menjalankan server lagi.
  const currentStatus = await checkLocalEngine();

  if (currentStatus.connected) {
    return {
      ok: true,
      connected: true,
      started: false,
      message: 'Local Engine sudah aktif.'
    };
  }

  // Hindari menjalankan proses start berulang secara bersamaan.
  if (localEngineStartPromise) {
    return await localEngineStartPromise;
  }

  localEngineStartPromise = (async () => {
    try {
      console.log('ANIMACUAN: meminta Native Host menjalankan Local Engine.');

      const nativeResult = await startLocalEngineNative();

      console.log(
        'ANIMACUAN: Native Host memberikan respons:',
        nativeResult
      );

      const healthStatus = await waitForLocalEngine();

      return {
        ok: true,
        connected: true,
        started: true,
        message: 'Local Engine berhasil dijalankan dan siap digunakan.',
        health: healthStatus
      };
    } catch (error) {
      console.error('ANIMACUAN Local Engine:', error);

      return {
        ok: false,
        connected: false,
        started: false,
        message: error.message
      };
    } finally {
      localEngineStartPromise = null;
    }
  })();

  return await localEngineStartPromise;
}

// ==========================================
// EXTENSION LIFECYCLE
// ==========================================

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({
      openPanelOnActionClick: true
    });
  } catch (error) {
    console.error('ANIMACUAN: gagal mengatur side panel:', error);
  }

  // Coba memastikan Local Engine aktif setelah instalasi atau update.
  ensureLocalEngine().then(result => {
    console.log('ANIMACUAN Local Engine startup:', result.message);
  });
});

chrome.runtime.onStartup.addListener(() => {
  console.log('ANIMACUAN Service Worker aktif.');

  ensureLocalEngine().then(result => {
    console.log('ANIMACUAN Local Engine startup:', result.message);
  });
});

// ==========================================
// GENERAL HELPERS
// ==========================================

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isChatGPTUrl(url = '') {
  return (
    url.startsWith('https://chatgpt.com/') ||
    url.startsWith('https://chat.openai.com/')
  );
}

async function findChatGPTTab() {
  const tabs = await chrome.tabs.query({
    url: CHATGPT_MATCHES
  });

  return tabs.find(tab => isChatGPTUrl(tab.url)) || null;
}

async function openChatGPTTab() {
  // Gunakan tab ChatGPT yang sudah ada tanpa membawanya ke depan.
  const tab = await findChatGPTTab();
  if (tab) return tab;

  // Chrome tetap memerlukan tab DOM untuk memakai sesi login ChatGPT Web.
  // Tab dibuat tidak aktif agar pengguna tetap berada di ANIMACUAN.
  return await chrome.tabs.create({
    url: CHATGPT_URL,
    active: false
  });
}

async function waitForTabReady(tabId, timeout = 30000) {
  const started = Date.now();

  while (Date.now() - started < timeout) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);

    if (!tab) {
      throw new Error('Tab ChatGPT tidak ditemukan.');
    }

    if (tab.status === 'complete' && isChatGPTUrl(tab.url)) {
      return tab;
    }

    await delay(500);
  }

  throw new Error(
    'Halaman ChatGPT belum selesai dimuat. Tunggu beberapa saat lalu coba lagi.'
  );
}

// ==========================================
// CHATGPT CONTENT SCRIPT BRIDGE
// ==========================================

async function sendContentMessage(tabId, action, payload = {}) {
  return await chrome.tabs.sendMessage(tabId, {
    target: CONTENT_SCRIPT_TARGET,
    action,
    ...payload
  });
}

async function injectContentScript(tabId) {
  if (!chrome.scripting?.executeScript) {
    throw new Error(
      'Izin scripting belum tersedia. Periksa manifest.json dan muat ulang ekstensi.'
    );
  }

  await chrome.scripting.executeScript({
    target: {
      tabId
    },
    files: [
      CONTENT_SCRIPT_FILE
    ]
  });
}

async function ensureContentScript(tabId) {
  try {
    const response = await sendContentMessage(tabId, 'PING');

    if (response?.ok) {
      return response;
    }
  } catch (error) {
    console.warn(
      'ANIMACUAN: content script belum merespons. Mencoba injeksi.',
      error.message
    );
  }

  await injectContentScript(tabId);

  for (let attempt = 0; attempt < 10; attempt++) {
    await delay(500);

    try {
      const response = await sendContentMessage(tabId, 'PING');

      if (response?.ok) {
        return response;
      }
    } catch (error) {
      // Lanjutkan percobaan sampai batas waktu.
    }
  }

  throw new Error(
    'chatgpt-content.js belum merespons setelah injeksi. Periksa content script dan izin ekstensi.'
  );
}

async function getChatGPTConnectionStatus() {
  const tab = await findChatGPTTab();

  if (!tab) {
    return {
      ok: true,
      connected: false,
      ready: false,
      loggedIn: false,
      inputAvailable: false,
      tabFound: false,
      message: 'Tab ChatGPT belum dibuka.'
    };
  }

  try {
    await waitForTabReady(tab.id);

    const contentStatus = await ensureContentScript(tab.id);

    const loggedIn = contentStatus.loggedIn === true;
    const inputAvailable = contentStatus.inputAvailable === true;

    return {
      ok: true,
      connected: loggedIn && inputAvailable,
      ready: loggedIn && inputAvailable,
      loggedIn,
      inputAvailable,
      tabFound: true,
      tabId: tab.id,
      message: !loggedIn
        ? 'ChatGPT belum login. Silakan login terlebih dahulu.'
        : !inputAvailable
          ? 'Kolom percakapan ChatGPT belum siap.'
          : 'ChatGPT siap digunakan.'
    };
  } catch (error) {
    return {
      ok: false,
      connected: false,
      ready: false,
      loggedIn: false,
      inputAvailable: false,
      tabFound: true,
      tabId: tab.id,
      message: error.message
    };
  }
}

async function connectChatGPT() {
  const tab = await openChatGPTTab();

  await waitForTabReady(tab.id);

  let status;

  try {
    status = await ensureContentScript(tab.id);
  } catch (error) {
    return {
      ok: false,
      connected: false,
      ready: false,
      tabOpened: true,
      tabId: tab.id,
      message: error.message
    };
  }

  const loggedIn = status.loggedIn === true;
  const inputAvailable = status.inputAvailable === true;

  return {
    ok: true,
    tabOpened: true,
    connected: loggedIn && inputAvailable,
    ready: loggedIn && inputAvailable,
    loggedIn,
    inputAvailable,
    tabId: tab.id,
    message: !loggedIn
      ? 'ChatGPT terbuka. Silakan login terlebih dahulu.'
      : !inputAvailable
        ? 'ChatGPT terbuka, tetapi kolom chat belum siap.'
        : 'ChatGPT berhasil tersambung dan siap digunakan.'
  };
}

async function sendPromptToChatGPT(prompt, options = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('Prompt kosong. Tidak ada instruksi yang dikirim.');
  }

  const tab = await findChatGPTTab();

  if (!tab) {
    throw new Error(
      'Sesi ChatGPT Web belum tersambung. Tekan Sambung ChatGPT sekali; tab akan dibuka di latar belakang.'
    );
  }

  await waitForTabReady(tab.id);

  const status = await ensureContentScript(tab.id);

  if (status.loggedIn !== true) {
    throw new Error(
      'ChatGPT belum login. Login terlebih dahulu pada tab ChatGPT.'
    );
  }

  if (status.inputAvailable !== true) {
    throw new Error(
      'Kolom percakapan ChatGPT belum tersedia. Tunggu halaman selesai dimuat.'
    );
  }

  const timeout = Math.max(
    Number(options.timeout) || DEFAULT_TIMEOUT,
    185000
  );

  const result = await Promise.race([
    sendContentMessage(tab.id, 'SEND_PROMPT', {
      prompt: prompt.trim(),
      timeout
    }),

    delay(timeout + 10000).then(() => {
      throw new Error(
        'Waktu tunggu respons ChatGPT habis. Periksa tab ChatGPT.'
      );
    })
  ]);

  if (!result || result.ok === false) {
    throw new Error(
      result?.message || 'ChatGPT gagal memproses prompt.'
    );
  }

  const responseText =
    result.text ||
    result.response ||
    result.result?.text ||
    result.result?.response ||
    '';

  if (typeof responseText !== 'string' || !responseText.trim()) {
    throw new Error(
      'ChatGPT belum memberikan teks jawaban yang dapat dibaca ANIMACUAN.'
    );
  }

  return {
    ok: true,
    text: responseText,
    response: responseText,
    tabId: tab.id
  };
}


// ==========================================
// GEMINI WEB IMAGE BRIDGE — TANPA IMAGE API BERBAYAR
// ==========================================
// URL aplikasi Canvas ANIMACUAN milik pengguna yang sudah pernah diuji berhasil.
const GEMINI_IMAGE_URL = "https://share.gemini.google/1p05SGetOek8";
const GEMINI_IMAGE_URL_MATCHES = [
  "https://gemini.google.com/*",
  "https://share.gemini.google/*"
];
const GEMINI_CONTENT_TARGET = "ANIMACUAN_GEMINI_CONTENT";
let activeGeminiImageTabId = null;
let activeGeminiImageFrameId = null;
let geminiImageBusy = false;

function sendGeminiTabMessage(tabId, action, payload = {}, frameId = null) {
  return new Promise((resolve, reject) => {
    const message = { target: GEMINI_CONTENT_TARGET, action, ...payload };
    const callback = response => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response || {});
    };
    if (Number.isInteger(frameId)) {
      chrome.tabs.sendMessage(tabId, message, { frameId }, callback);
    } else {
      chrome.tabs.sendMessage(tabId, message, callback);
    }
  });
}

async function waitForGeminiTab(tabId, timeout = 45000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("Tab Gemini tidak ditemukan.");
    const url = String(tab.url || "");
    if (tab.status === "complete" && (
      url.startsWith("https://gemini.google.com/") ||
      url.startsWith("https://share.gemini.google/") ||
      url.startsWith("https://accounts.google.com/")
    )) return tab;
    await delay(400);
  }
  throw new Error("Gemini belum selesai dimuat. Coba lagi sebentar.");
}

async function ensureGeminiAppFrame(tabId) {
  if (!chrome.scripting?.executeScript) {
    throw new Error("API scripting tidak tersedia. Periksa izin ekstensi lalu muat ulang ANIMACUAN.");
  }

  // Gunakan identitas frame aplikasi yang sudah terbukti berhasil pada pengujian
  // sebelumnya. Canvas berjalan di iframe preview SCF, sering kali memakai URL blob:.
  // Jangan memilih frame utama Gemini hanya karena host-nya cocok.
  let inspectedFrames = [];
  let appFrame = null;
  // Aplikasi Canvas sering selesai dirender beberapa detik SETELAH tab Gemini
  // berstatus complete. Ulangi pemindaian frame agar tidak memberi status
  // menunggu aplikasi hanya karena pemeriksaan pertama terlalu dini.
  for (let scan = 0; scan < 24; scan++) {
    try {
      inspectedFrames = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => ({
          title: document.title || "",
          url: location.href || ""
        })
      });
    } catch (error) {
      if (scan === 23) {
        throw new Error("Tidak dapat memeriksa frame Canvas Gemini: " + error.message);
      }
    }

    appFrame = inspectedFrames.find(item => {
      const title = String(item.result?.title || "").trim();
      const url = String(item.result?.url || "");
      return title === "ANIMACUAN Image Generator" &&
        url.includes(".scf.usercontent.goog/");
    });

    if (appFrame && Number.isInteger(appFrame.frameId)) break;
    await delay(500);
  }

  if (!appFrame || !Number.isInteger(appFrame.frameId)) {
    const found = inspectedFrames
      .map(item => ({
        frameId: item.frameId,
        title: item.result?.title || "",
        url: item.result?.url || ""
      }))
      .filter(item => item.title || item.url.includes("scf.usercontent.goog"));
    throw new Error(
      found.length
        ? "Frame Canvas ditemukan, tetapi judul aplikasi tidak cocok. Hasil pemeriksaan: " + JSON.stringify(found)
        : "Aplikasi ANIMACUAN Image Generator belum terdeteksi di dalam Canvas Gemini setelah menunggu 12 detik. Pastikan tampilan aplikasi sudah muncul."
    );
  }

  const frameId = appFrame.frameId;
  let status = null;

  // Coba bridge yang sudah aktif terlebih dahulu.
  try {
    status = await sendGeminiTabMessage(tabId, "PING", {}, frameId);
  } catch {}

  // Jika content script belum terpasang pada dokumen blob, injeksikan langsung
  // ke frame yang telah ditemukan berdasarkan judul aplikasi.
  if (!status?.ok || status?.app !== "ANIMACUAN Image Generator" || status?.ready !== true) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        files: ["gemini-content.js"]
      });
    } catch (error) {
      throw new Error("Frame Canvas ditemukan (frameId " + frameId +
        "), tetapi bridge tidak dapat dipasang: " + error.message);
    }

    // Pulihkan batas tunggu yang dulu berhasil pada sesi Gemini yang lambat.
    for (let attempt = 0; attempt < 24; attempt++) {
      await delay(500);
      try {
        status = await sendGeminiTabMessage(tabId, "PING", {}, frameId);
        if (status?.ok && status?.app === "ANIMACUAN Image Generator" && status?.ready === true) break;
      } catch {}
    }
  }

  if (!status?.ok || status?.app !== "ANIMACUAN Image Generator" || status?.ready !== true) {
    throw new Error(
      "Frame ANIMACUAN Image Generator ditemukan (frameId " + frameId +
      "), tetapi bridge belum siap. Muat ulang halaman Canvas, tunggu pratinjau tampil, lalu coba lagi."
    );
  }

  return { frameId, status };
}

async function ensureGeminiImageTab() {
  const tabs = await chrome.tabs.query({ url: GEMINI_IMAGE_URL_MATCHES });
  // Share Canvas dapat dialihkan Google ke gemini.google.com/share/<id>.
  // Kedua alamat ini adalah tab aplikasi yang sama; gunakan tab yang sudah
  // terhubung, jangan membuat tab Canvas baru pada setiap permintaan scene.
  let tab = tabs.find(item => {
    const url = String(item.url || "");
    return url.startsWith("https://share.gemini.google/1p05SGetOek8") ||
      url.startsWith("https://gemini.google.com/share/");
  }) || null;

  if (!tab) {
    tab = await chrome.tabs.create({ url: GEMINI_IMAGE_URL, active: true });
  } else {
    tab = await chrome.tabs.update(tab.id, { active: true });
  }

  if (tab.windowId != null) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }

  await waitForGeminiTab(tab.id);
  if (String(tab.url || "").startsWith("https://accounts.google.com/")) {
    return { tab, frameId: null, status: { ok: true, ready: false, loggedIn: false, loginRequired: true } };
  }

  const bridge = await ensureGeminiAppFrame(tab.id);
  return { tab, frameId: bridge.frameId, status: bridge.status };
}

async function openGeminiImageCanvas() {
  // Tindakan BUKA hanya membuka tautan Canvas dan memfokuskan tab.
  // Jangan gagalkan pembukaan hanya karena bridge aplikasi belum siap:
  // Gemini dapat mengalihkan share URL ke gemini.google.com/share/... dan
  // aplikasi/bridge mungkin baru tersedia setelah halaman selesai dirender.
  const tabs = await chrome.tabs.query({ url: GEMINI_IMAGE_URL_MATCHES });
  let tab = tabs.find(item =>
    String(item.url || "").startsWith("https://share.gemini.google/1p05SGetOek8") ||
    String(item.url || "").startsWith("https://gemini.google.com/share/")
  ) || null;

  if (!tab) {
    tab = await chrome.tabs.create({ url: GEMINI_IMAGE_URL, active: true });
  } else {
    tab = await chrome.tabs.update(tab.id, { active: true });
  }
  if (tab.windowId != null) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }

  const loaded = await waitForGeminiTab(tab.id);
  const url = String(loaded.url || "");
  if (url.startsWith("https://accounts.google.com/")) {
    return {
      ok: true, ready: false, loggedIn: false, tabId: tab.id,
      message: "Halaman login Google terbuka. Login terlebih dahulu, lalu buka Canvas lagi."
    };
  }

  try {
    // Setelah tab terbuka, pastikan aplikasi di iframe benar-benar menjawab
    // handshake. Jangan tampilkan status "menunggu aplikasi" secara permanen.
    const bridge = await ensureGeminiAppFrame(tab.id);
    return {
      ok: true, ready: true, connected: true, loggedIn: true,
      tabId: tab.id, frameId: bridge.frameId,
      message: "Canvas ANIMACUAN terhubung dan siap menerima prompt."
    };
  } catch (error) {
    return {
      ok: true, ready: false, connected: false, loggedIn: true,
      tabId: tab.id,
      message: error.message || "Canvas terbuka, tetapi aplikasi belum merespons."
    };
  }
}
async function checkGeminiImageSession() {
  const { tab, frameId, status } = await ensureGeminiImageTab();
  return {
    ok: true, ready: Boolean(status.ready), loggedIn: Boolean(status.loggedIn),
    message: status.loggedIn ? "Akun Gemini siap untuk membuat gambar." :
      "Akun Google belum siap pada Canvas ANIMACUAN. Pastikan Anda sudah login di browser.",
    tabId: tab.id,
    frameId
  };
}
async function generateStoryboardImage(prompt, sceneNumber = null, ratio = "9:16") {
  if (geminiImageBusy) throw new Error("Masih ada proses generate gambar yang berjalan.");
  if (!String(prompt || "").trim()) throw new Error("Prompt gambar kosong.");
  geminiImageBusy = true;
  try {
    const { tab, frameId, status } = await ensureGeminiImageTab();
    activeGeminiImageTabId = tab.id;
    activeGeminiImageFrameId = frameId;
    if (!status.ready) throw new Error("Canvas ANIMACUAN belum siap. Periksa koneksi Canvas terlebih dahulu.");
    const result = await sendGeminiTabMessage(tab.id, "GENERATE_IMAGE", {
      prompt: String(prompt).trim(),
      sceneNumber: Number(sceneNumber) || undefined,
      ratio: ["9:16", "16:9", "4:3", "1:1", "3:4"].includes(ratio) ? ratio : "9:16"
    }, frameId);
    if (!result || result.ok !== true || !result.dataUrl) {
      throw new Error(result?.message || "Canvas tidak mengembalikan gambar. Periksa tab Canvas untuk melihat pesan error.");
    }
    return { ok: true, dataUrl: result.dataUrl, mimeType: result.mimeType || "image/png", tabId: tab.id };
  } finally {
    activeGeminiImageTabId = null;
    activeGeminiImageFrameId = null;
    geminiImageBusy = false;
  }
}
async function cancelStoryboardImage() {
  if (activeGeminiImageTabId === null) return { ok: true, cancelled: false, message: "Tidak ada proses gambar aktif." };
  try {
    const result = await sendGeminiTabMessage(activeGeminiImageTabId, "CANCEL_GENERATION", {}, activeGeminiImageFrameId);
    chrome.runtime.sendMessage({ target: "ANIMACUAN_CANVAS_UI", action: "CANCEL_REQUESTED" }, () => void chrome.runtime.lastError);
    return { ok: true, cancelled: true, message: result?.message || "Permintaan batal dikirim." };
  } catch (error) {
    return { ok: false, cancelled: false, message: error.message };
  }
}

// ==========================================
// MESSAGE ROUTER
// ==========================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    !message ||
    (
      message.target !== WORKER_MESSAGE_TARGET &&
      message.type !== WORKER_MESSAGE_TARGET &&
      message.target !== "ANIMACUAN_IMAGE_ENGINE"
    )
  ) {
    return false;
  }

  const action = message.action;

  (async () => {
    try {
      let result;

      switch (action) {
        case "CHECK_GEMINI_IMAGE_SESSION":
          result = await checkGeminiImageSession();
          break;
        case "OPEN_GEMINI_IMAGE_CANVAS":
          result = await openGeminiImageCanvas();
          break;
        case "GENERATE_STORYBOARD_IMAGE":
          result = await generateStoryboardImage(message.prompt, message.sceneNumber, message.ratio);
          break;
        case "CANCEL_STORYBOARD_IMAGE":
          result = await cancelStoryboardImage();
          break;

        // Local Engine
        case 'ENSURE_LOCAL_ENGINE':
        case 'START_LOCAL_ENGINE':
          result = await ensureLocalEngine();
          break;

        case 'CHECK_LOCAL_ENGINE':
          result = await checkLocalEngine();
          break;

        // ChatGPT
        case 'OPEN_CHATGPT':
          result = await connectChatGPT();
          break;

        case 'CHECK_CHATGPT':
        case 'PING':
          result = await getChatGPTConnectionStatus();
          break;

        case 'SEND_TO_CHATGPT':
          result = await sendPromptToChatGPT(
            message.prompt,
            {
              timeout: message.timeout
            }
          );
          break;

        default:
          throw new Error(
            `Perintah ANIMACUAN tidak dikenal: ${action || 'kosong'}`
          );
      }

      sendResponse({
        ok: result.ok !== false,
        ...result
      });
    } catch (error) {
      console.error('ANIMACUAN Service Worker:', error);

      sendResponse({
        ok: false,
        connected: false,
        ready: false,
        message: error.message || 'Terjadi kesalahan komunikasi ANIMACUAN.'
      });
    }
  })();

  return true;
});

console.log('ANIMACUAN Service Worker siap.');


// ==========================================
// LOCAL ENGINE AUTO-CHECK WHEN WORKER STARTS
// ==========================================

// Manifest V3 Service Worker dapat dihentikan Chrome saat tidak digunakan.
// Ketika worker aktif kembali (misalnya saat side panel ANIMACUAN dibuka),
// periksa Local Engine dan jalankan melalui Native Host jika diperlukan.
ensureLocalEngine().then(result => {
  console.log('ANIMACUAN Local Engine worker activation:', result.message);
});
