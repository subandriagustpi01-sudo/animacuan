(() => {
  "use strict";
  if (window.__ANIMACUAN_GEMINI_CANVAS_BRIDGE_V2__) return;
  window.__ANIMACUAN_GEMINI_CANVAS_BRIDGE_V2__ = true;

  const TARGET = "ANIMACUAN_GEMINI_CONTENT";
  const APP_SOURCE = "ANIMACUAN_APP";
  const pending = new Map();
  let bridgeReady = false;
  let lastScenes = [];
  let activeId = null;
  let cancelled = false;

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const isSupportedCanvasHost = () => {
    const url = location.href;

    return (
      location.hostname === "gemini.google.com" ||
      location.hostname === "share.gemini.google" ||
      location.hostname.endsWith(".scf.usercontent.goog") ||
      (
        url.startsWith("blob:https://") &&
        url.includes(".scf.usercontent.goog/")
      )
    );
  };

  function makeId() {
    return "animacuan-ext-" + Date.now() + "-" + Math.random().toString(36).slice(2, 9);
  }

  function onAppMessage(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== APP_SOURCE) return;

    if (data.type === "ANIMACUAN_READY") {
      bridgeReady = true;
      return;
    }
    if (data.type === "ANIMACUAN_ALL_RESULTS") {
      bridgeReady = true;
      lastScenes = Array.isArray(data.scenes) ? data.scenes : [];
      return;
    }
    if (data.type === "ANIMACUAN_SCENE_ACCEPTED" || data.type === "ANIMACUAN_SCENE_STATUS") {
      bridgeReady = true;
      return;
    }
    if (data.type === "ANIMACUAN_SCENE_RESULT" || data.type === "ANIMACUAN_SCENE_ERROR") {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      activeId = null;
      if (data.type === "ANIMACUAN_SCENE_ERROR" || data.status === "error") {
        entry.reject(new Error(data.error || "Canvas gagal membuat gambar."));
      } else if (typeof data.imageUrl === "string" && data.imageUrl.startsWith("data:image/")) {
        entry.resolve({
          ok: true,
          dataUrl: data.imageUrl,
          mimeType: data.imageUrl.slice(5, data.imageUrl.indexOf(";")) || "image/png",
          source: "animacuan-canvas-bridge",
          sceneNumber: data.sceneNumber
        });
      } else {
        entry.reject(new Error("Canvas menyelesaikan scene tetapi data gambar tidak diterima."));
      }
    }
  }

  window.addEventListener("message", onAppMessage, false);

  function askAppForResults() {
    window.postMessage({ type: "ANIMACUAN_GET_RESULTS" }, "*");
  }

  async function probeApp() {
    bridgeReady = false;
    for (let attempt = 0; attempt < 12; attempt++) {
      askAppForResults();
      await wait(250);
      if (bridgeReady) return true;
    }
    return false;
  }

  async function status() {
    const isGeminiPage = isSupportedCanvasHost();
    if (!isGeminiPage) {
      return { ok: true, ready: false, loggedIn: false, app: "Bukan halaman Gemini", url: location.href };
    }
    const ready = await probeApp();
    return {
      ok: true,
      ready,
      loggedIn: ready,
      loginRequired: !ready,
      active: pending.size > 0,
      app: ready ? "ANIMACUAN Image Generator" : "Canvas ANIMACUAN belum siap",
      sceneCount: lastScenes.length,
      url: location.href
    };
  }

  async function generate(message) {
    if (pending.size > 0) throw new Error("Masih ada scene yang sedang dikirim ke Canvas.");
    if (!isSupportedCanvasHost()) {
      throw new Error("Tab yang aktif bukan halaman Gemini.");
    }
    if (!await probeApp()) {
      throw new Error("Bridge aplikasi ANIMACUAN Image Generator belum merespons. Muat ulang halaman Canvas dan coba lagi.");
    }

    const prompt = String(message.prompt || "").trim();
    if (!prompt) throw new Error("Prompt gambar kosong.");

    const id = makeId();
    const sceneNumber = Number(message.sceneNumber) > 0 ? Number(message.sceneNumber) : (lastScenes.length + 1);
    const ratio = ["9:16", "16:9", "4:3", "1:1", "3:4"].includes(message.ratio) ? message.ratio : "9:16";

    cancelled = false;
    activeId = id;

    const resultPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        activeId = null;
        reject(new Error("Canvas belum mengirim hasil gambar dalam 6 menit. Periksa tab Canvas."));
      }, 360000);
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
    });

    window.postMessage({
      type: "ANIMACUAN_ADD_SCENE",
      id,
      sceneNumber,
      prompt,
      ratio
    }, "*");

    try {
      const result = await resultPromise;
      if (cancelled) throw new Error("Permintaan dibatalkan.");
      return result;
    } finally {
      if (pending.has(id)) pending.delete(id);
      if (activeId === id) activeId = null;
    }
  }

  function cancel() {
    cancelled = true;
    if (activeId && pending.has(activeId)) {
      const entry = pending.get(activeId);
      pending.delete(activeId);
      entry.reject(new Error("Permintaan dibatalkan dari ANIMACUAN."));
      activeId = null;
    }
    return { ok: true, message: "Permintaan pembatalan dicatat. Proses yang sudah berjalan di Canvas mungkin tetap selesai." };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target !== TARGET) return false;
    if (message.action === "PING") {
      status().then(sendResponse).catch(error => sendResponse({ ok: false, ready: false, message: error.message }));
      return true;
    }
    if (message.action === "CANCEL_GENERATION") {
      sendResponse(cancel());
      return false;
    }
    if (message.action === "GENERATE_IMAGE") {
      generate(message).then(sendResponse).catch(error => sendResponse({ ok: false, message: error.message || "Canvas gagal membuat gambar." }));
      return true;
    }
    sendResponse({ ok: false, message: "Perintah Gemini tidak dikenal." });
    return false;
  });

  console.info("[ANIMACUAN] Bridge resmi Canvas ANIMACUAN aktif.");
})();