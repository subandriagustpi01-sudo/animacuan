(() => {
  "use strict";
  if (window.__ANIMACUAN_GEMINI_IMAGE_BRIDGE__) return;
  window.__ANIMACUAN_GEMINI_IMAGE_BRIDGE__ = true;
  const TARGET = "ANIMACUAN_GEMINI_CONTENT";
  let active = false;
  let cancelRequested = false;

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  }
  function composer() {
    const selectors = [
      'rich-textarea [contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      'textarea',
      '[role="textbox"]'
    ];
    for (const selector of selectors) {
      const el = [...document.querySelectorAll(selector)].filter(visible).filter(x => !x.hasAttribute("disabled")).pop();
      if (el) return el;
    }
    return null;
  }
  function setComposerValue(el, value) {
    el.focus();
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.replaceChildren(document.createTextNode(value));
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    }
  }
  function labelOf(el) {
    return [el.getAttribute("aria-label"), el.getAttribute("data-tooltip"), el.getAttribute("title"), el.innerText, el.textContent]
      .filter(Boolean).join(" ").toLowerCase();
  }
  function sendButton(el) {
    const scope = el.closest("form") || document;
    const buttons = [...scope.querySelectorAll("button")].filter(visible).filter(b => !b.disabled);
    return buttons.find(b => /send|kirim|submit/.test(labelOf(b))) || buttons.find(b => b.querySelector("svg")) || null;
  }
  function stopButton() {
    return [...document.querySelectorAll("button")].filter(visible).find(b => /stop|hentikan/.test(labelOf(b))) || null;
  }
  function imageSnapshot() {
    const map = new Map();
    for (const img of document.images) map.set(img, img.currentSrc || img.src || "");
    return map;
  }
  function newImageCandidates(before) {
    return [...document.images].map(img => ({img, src: img.currentSrc || img.src || ""}))
      .filter(x => x.src && !x.src.startsWith("data:image/svg") &&
        x.img.complete && x.img.naturalWidth >= 256 && x.img.naturalHeight >= 256 &&
        (before.get(x.img) !== x.src));
  }
  async function imageToDataUrl(src) {
    const attempts = [
      () => fetch(src, { credentials: "include", cache: "no-store" }),
      () => fetch(src, { credentials: "omit", cache: "no-store" })
    ];
    let lastError;
    for (const attempt of attempts) {
      try {
        const response = await attempt();
        if (!response.ok) throw new Error("Gambar Gemini tidak dapat diambil (HTTP " + response.status + ").");
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) throw new Error("Hasil Gemini bukan berkas gambar.");
        if (blob.size > 18 * 1024 * 1024) throw new Error("Ukuran gambar melebihi batas penyimpanan ANIMACUAN.");
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(reader.error || new Error("Gambar gagal dibaca."));
          reader.readAsDataURL(blob);
        });
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error("Gambar hasil Gemini tidak dapat diimpor.");
  }
  async function generate(prompt) {
    if (active) throw new Error("Proses pembuatan gambar sebelumnya masih berjalan.");
    if (!composer()) throw new Error("Kolom Gemini belum tersedia. Pastikan akun Gemini sudah login.");
    active = true; cancelRequested = false;
    const before = imageSnapshot();
    try {
      const input = composer();
      if (!input) throw new Error("Kolom prompt Gemini tidak ditemukan.");
      setComposerValue(input, prompt);
      await wait(300);
      const send = sendButton(input);
      if (send) send.click();
      else input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      let candidate = null, stable = 0, lastSrc = "";
      const started = Date.now();
      while (Date.now() - started < 240000) {
        if (cancelRequested) throw new Error("Pembuatan gambar dibatalkan.");
        const candidates = newImageCandidates(before);
        if (candidates.length) {
          const next = candidates[candidates.length - 1];
          const src = next.src;
          if (src === lastSrc) stable++; else { lastSrc = src; stable = 1; }
          candidate = next;
          if (stable >= 3 && !stopButton()) {
            await wait(900);
            if (cancelRequested) throw new Error("Pembuatan gambar dibatalkan.");
            return { ok: true, dataUrl: await imageToDataUrl(candidate.src), mimeType: "image/png" };
          }
        }
        const bodyText = (document.body?.innerText || "").toLowerCase();
        if (/something went wrong|terjadi kesalahan|unable to generate|tidak dapat membuat gambar/.test(bodyText.slice(-5000)) && !stopButton()) {
          // Jangan berhenti karena pesan lama; tetap beri kesempatan respons terbaru.
        }
        await wait(900);
      }
      throw new Error("Gemini belum mengembalikan gambar dalam 4 menit. Periksa tab Gemini atau coba lagi.");
    } finally {
      active = false;
      cancelRequested = false;
    }
  }
  function cancel() {
    cancelRequested = true;
    const stop = stopButton();
    if (stop) stop.click();
    return { ok: true, stopped: Boolean(stop), message: stop ? "Perintah berhenti dikirim ke Gemini." : "Pembatalan dicatat." };
  }
  function status() {
    const input = composer();
    const body = (document.body?.innerText || "").toLowerCase();
    const loginRequired = !input && (/sign in|masuk|login/.test(body.slice(0, 4000)));
    return { ok: true, ready: Boolean(input), loggedIn: Boolean(input) && !loginRequired, active, url: location.href };
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target !== TARGET) return false;
    if (message.action === "PING") { sendResponse(status()); return false; }
    if (message.action === "CANCEL_GENERATION") { sendResponse(cancel()); return false; }
    if (message.action === "GENERATE_IMAGE") {
      generate(String(message.prompt || "")).then(sendResponse).catch(error => sendResponse({ ok: false, message: error.message || "Gemini gagal membuat gambar." }));
      return true;
    }
    sendResponse({ ok: false, message: "Perintah Gemini tidak dikenal." });
    return false;
  });
  console.info("[ANIMACUAN] Gemini image bridge aktif.");
})();