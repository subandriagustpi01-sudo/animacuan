/**
 * Tuyul Konten Canvas - jembatan di dalam iframe app Canvas.
 * Hanya membaca dan menekan elemen berpenanda data-tk, jadi tidak bergantung pada tampilan app.
 */
if (!window.__tkCanvasBridge) {
  window.__tkCanvasBridge = true;

  const one = (selector, root = document) => root.querySelector(selector);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const hasApp = () => !!one('[data-tk="prompt"]');
  // Nomor kartu mulai dari 1 lagi setelah dimuat ulang, jadi kunci kartu memuat id halaman
  const pageId = Math.random().toString(36).slice(2, 8);

  // Skin visual ANIMACUAN diterapkan pada ruang kerja Canvas tanpa mengubah fungsi app.
  function applyAnimacuanCanvasSkin() {
    if (!document.documentElement || document.getElementById("animacuan-canvas-skin")) return;
    const style = document.createElement("style");
    style.id = "animacuan-canvas-skin";
    style.textContent = `
      :root { color-scheme: dark !important; }
      html, body {
        background: #0b1424 !important;
        color: #edf2f8 !important;
      }
      body { font-family: Inter, "Segoe UI", Arial, sans-serif !important; }
      [data-tk="prompt"] {
        box-sizing: border-box !important;
        width: 100% !important;
        min-height: 150px !important;
        padding: 15px !important;
        border: 1px solid #40536e !important;
        border-radius: 13px !important;
        background: #111f33 !important;
        color: #f5f7fb !important;
        font: 13px/1.65 Inter, "Segoe UI", Arial, sans-serif !important;
        outline: none !important;
        box-shadow: inset 0 1px 2px #0005 !important;
      }
      [data-tk="prompt"]:focus {
        border-color: #d8a84e !important;
        box-shadow: 0 0 0 3px #d8a84e33 !important;
      }
      [data-tk="prompt"]::placeholder { color: #91a0b5 !important; }
      [data-tk="submit"] {
        min-height: 43px !important;
        padding: 10px 18px !important;
        border: 1px solid #edc878 !important;
        border-radius: 10px !important;
        background: linear-gradient(135deg, #e8bd68, #c58c32) !important;
        color: #17243a !important;
        font-weight: 850 !important;
        letter-spacing: .035em !important;
        box-shadow: 0 4px 14px #0004 !important;
        cursor: pointer !important;
      }
      [data-tk="submit"]:hover:not(:disabled) {
        filter: brightness(1.08) !important;
        transform: translateY(-1px);
      }
      [data-tk="submit"]:disabled { opacity: .48 !important; cursor: wait !important; }
      [data-tk="ratio"] {
        min-height: 34px !important;
        padding: 7px 12px !important;
        border: 1px solid #465a76 !important;
        border-radius: 9px !important;
        background: #192a42 !important;
        color: #dbe5f2 !important;
        font-weight: 700 !important;
      }
      [data-tk="ratio"][aria-pressed="true"] {
        border-color: #d8a84e !important;
        background: #3b3428 !important;
        color: #f5d58e !important;
        box-shadow: 0 0 0 2px #d8a84e26 !important;
      }
      [data-tk="job"] {
        overflow: hidden !important;
        border: 1px solid #344862 !important;
        border-radius: 14px !important;
        background: #132239 !important;
        color: #e8eef7 !important;
        box-shadow: 0 8px 24px #0003 !important;
      }
      [data-tk="image"] {
        display: block !important;
        max-width: 100% !important;
        border-radius: 10px !important;
      }
      [data-tk="error"] {
        padding: 9px 11px !important;
        border: 1px solid #9b4c55 !important;
        border-radius: 9px !important;
        background: #3a2029 !important;
        color: #ffd9dd !important;
      }
      #animacuan-canvas-brand {
        position: fixed !important;
        z-index: 2147483000 !important;
        top: 10px !important;
        right: 12px !important;
        padding: 6px 10px !important;
        border: 1px solid #d8a84e99 !important;
        border-radius: 999px !important;
        background: #101d31ee !important;
        color: #f0c875 !important;
        font: 800 10px/1.2 Inter, "Segoe UI", Arial, sans-serif !important;
        letter-spacing: .12em !important;
        pointer-events: none !important;
        box-shadow: 0 3px 12px #0005 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    document.documentElement.dataset.animacuanSkin = "active";
    if (!document.getElementById("animacuan-canvas-brand")) {
      const brand = document.createElement("div");
      brand.id = "animacuan-canvas-brand";
      brand.textContent = "ANIMACUAN CANVAS";
      (document.body || document.documentElement).appendChild(brand);
    }
  }
  applyAnimacuanCanvasSkin();
  const skinObserver = new MutationObserver(() => {
    if (!document.getElementById("animacuan-canvas-skin")) applyAnimacuanCanvasSkin();
  });
  skinObserver.observe(document.documentElement, { childList: true, subtree: true });

  // Pakai setter asli supaya state React di app ikut berubah.
  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function listJobs() {
    return [...document.querySelectorAll('[data-tk="job"]')].map((card) => {
      const img = one('[data-tk="image"]', card);
      const err = one('[data-tk="error"]', card);
      return {
        id: card.dataset.jobId,
        status: card.dataset.status,
        ratio: card.dataset.ratio,
        hasImage: !!(img && img.src),
        error: err ? err.textContent.trim() : "",
      };
    });
  }

  const maxJobId = () => listJobs().reduce((max, job) => Math.max(max, Number(job.id) || 0), 0);

  // Foto tokoh dititipkan ke app sebelum prompt dikirim, lalu menempel ke kartu berikutnya
  let refsSeq = 0;
  function sendRefs(references) {
    if (!document.documentElement.dataset.tkRefs) return Promise.reject(new Error("Canvas perlu diperbarui. Tutup tab Canvas ini, lalu klik Buka Canvas."));
    return new Promise((resolve, reject) => {
      const id = `tkr_${pageId}_${++refsSeq}`;
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error("App Canvas tidak menerima foto tokoh"));
      }, 5000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.tkRefsReady !== id) return;
        window.removeEventListener("message", onMessage);
        clearTimeout(timer);
        resolve();
      }
      window.addEventListener("message", onMessage);
      window.postMessage({ tkRefs: "set", id, references }, "*");
    });
  }

  async function submit({ prompt, ratio, references }) {
    const box = one('[data-tk="prompt"]');
    const button = one('[data-tk="submit"]');
    const pill = one(`[data-tk="ratio"][data-ratio="${ratio}"]`);
    if (!box || !button) throw new Error("Kotak prompt atau tombol submit tidak ditemukan");
    if (!pill) throw new Error(`Tombol rasio ${ratio} tidak ditemukan`);
    if (references && references.length) await sendRefs(references);

    const before = maxJobId();
    if (pill.getAttribute("aria-pressed") !== "true") {
      pill.click();
      await wait(50);
    }
    setValue(box, prompt);
    for (let i = 0; i < 20 && button.disabled; i++) await wait(50);
    if (button.disabled) throw new Error("Tombol submit tetap nonaktif setelah prompt diisi");
    button.click();

    for (let i = 0; i < 80; i++) {
      const latest = maxJobId();
      if (latest > before) return { jobKey: `${pageId}:${latest}` };
      await wait(100);
    }
    throw new Error("Kartu baru tidak muncul setelah submit");
  }

  async function readImage(img) {
    if (img.src.startsWith("data:")) return img.src;
    const blob = await (await fetch(img.src)).blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function poll({ jobKey }) {
    const [page, jobId] = String(jobKey).split(":");
    const card = page === pageId ? one(`[data-tk="job"][data-job-id="${jobId}"]`) : null;
    if (!card) return { status: "missing" };
    const status = card.dataset.status;
    if (status === "failed") {
      const err = one('[data-tk="error"]', card);
      return { status, error: err ? err.textContent.trim() : "" };
    }
    const img = one('[data-tk="image"]', card);
    if (status === "done" && img && img.src) return { status, dataUrl: await readImage(img) };
    return { status: "pending" };
  }

  // Teks dibuat oleh app Canvas lewat postMessage, karena fungsi app tidak terjangkau dari content script
  let textSeq = 0;
  function askText({ prompt, maxTokens, json, images }) {
    if (!document.documentElement.dataset.tkText) return Promise.reject(new Error("App Canvas ini belum mendukung teks"));
    if (images && images.length && !document.documentElement.dataset.tkVision) return Promise.reject(new Error("App Canvas ini belum mendukung foto"));
    return new Promise((resolve, reject) => {
      const id = `tk_${pageId}_${++textSeq}`;
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error("App Canvas tidak menjawab permintaan teks"));
      }, 280000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.tkTextResult !== id) return;
        window.removeEventListener("message", onMessage);
        clearTimeout(timer);
        if (event.data.ok) resolve({ text: event.data.text, model: event.data.model });
        else reject(new Error(event.data.error || "Canvas gagal membuat teks"));
      }
      window.addEventListener("message", onMessage);
      window.postMessage({ tkText: "generate", id, prompt, maxTokens, json, ...(images && images.length ? { images } : {}) }, "*");
    });
  }

  // Transkrip juga lewat postMessage, memakai jatah Gemini akun pengguna
  let audioSeq = 0;
  function askAudio({ audio, language }) {
    if (!document.documentElement.dataset.tkAudio) return Promise.reject(new Error("App Canvas ini belum mendukung transkrip"));
    return new Promise((resolve, reject) => {
      const id = `tka_${pageId}_${++audioSeq}`;
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error("App Canvas tidak menjawab permintaan transkrip"));
      }, 170000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.tkAudioResult !== id) return;
        window.removeEventListener("message", onMessage);
        clearTimeout(timer);
        if (event.data.ok) resolve({ text: event.data.text, model: event.data.model });
        else reject(new Error(event.data.error || "Canvas gagal mentranskrip"));
      }
      window.addEventListener("message", onMessage);
      window.postMessage({ tkAudio: "transcribe", id, audio, language }, "*");
    });
  }

  // Tuyul Gerak: permintaan Gemini utuh diteruskan ke app Canvas (pintu data-tk-raw)
  let rawSeq = 0;
  function askRaw({ model, body }) {
    if (!document.documentElement.dataset.tkRaw) return Promise.reject(new Error("App Canvas ini belum mendukung Tuyul Gerak. Buka Canvas versi terbaru."));
    return new Promise((resolve, reject) => {
      const id = `tkr_${pageId}_${++rawSeq}`;
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMessage);
        reject(new Error("App Canvas tidak menjawab permintaan Tuyul Gerak"));
      }, 280000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.tkRawResult !== id) return;
        window.removeEventListener("message", onMessage);
        clearTimeout(timer);
        if (event.data.ok) resolve({ status: event.data.status, json: event.data.json });
        else reject(new Error(event.data.error || "Canvas gagal menghubungi Gemini"));
      }
      window.addEventListener("message", onMessage);
      window.postMessage({ tkRaw: "call", id, model, body }, "*");
    });
  }

  let submitTurn = Promise.resolve();
  const handlers = {
    jobs: async () => ({ jobs: listJobs() }),
    // Satu kotak prompt dipakai bergantian, jadi kiriman yang datang bersamaan dibuat antre
    submit: (message) => {
      const turn = submitTurn.then(() => submit(message));
      submitTurn = turn.catch(() => {});
      return turn;
    },
    poll,
    text: askText,
    audio: askAudio,
    raw: askRaw,
  };

  chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    const handler = message && message.tkCanvas && handlers[message.tkCanvas];
    if (!handler || !hasApp()) return false;
    handler(message)
      .then((result) => respond({ ok: true, ...result }))
      .catch((err) => respond({ ok: false, error: err.message || String(err) }));
    return true;
  });
}
