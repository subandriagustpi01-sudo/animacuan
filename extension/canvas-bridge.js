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
