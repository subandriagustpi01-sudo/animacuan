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
    return r.width > 0 && r.height > 0 && s.display !== "none" &&
      s.visibility !== "hidden" && Number(s.opacity || 1) > 0;
  }
  function textOf(el) {
    return [el?.innerText, el?.textContent, el?.getAttribute?.("aria-label"),
      el?.getAttribute?.("title"), el?.getAttribute?.("placeholder")]
      .filter(Boolean).join(" ").replace(/\s+/g, " ").trim().toLowerCase();
  }

  // Canvas ANIMACUAN is a Gemini shared app, not the ordinary Gemini chat composer.
  function appComposer() {
    const selectors = [
      'textarea[placeholder*="Tulis gambar"]',
      'textarea[placeholder*="gambar yang mau dibuat"]',
      'input[placeholder*="Tulis gambar"]',
      '[contenteditable="true"][aria-label*="Tulis gambar"]',
      '[role="textbox"][aria-label*="Tulis gambar"]',
      'textarea[placeholder*="gambar"]',
      'input[placeholder*="gambar"]'
    ];
    for (const selector of selectors) {
      const found = [...document.querySelectorAll(selector)].filter(visible)
        .filter(el => !el.disabled && !el.readOnly);
      if (found.length) return found[found.length - 1];
    }
    // Placeholder text may be rendered on a wrapper or changed slightly.
    const generic = [...document.querySelectorAll("textarea,input,[contenteditable=true],[role=textbox]")]
      .filter(visible).filter(el => !el.disabled && !el.readOnly);
    return generic.find(el => /tulis gambar|gambar yang mau dibuat|prompt|deskripsi gambar|instruksi gambar/.test(textOf(el))) ||
      (generic.length === 1 ? generic[0] : generic.find(el => el instanceof HTMLTextAreaElement) || null);
  }

  function setValue(el, value) {
    el.focus();
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.replaceChildren(document.createTextNode(value));
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    }
  }

  function buttons() { return [...document.querySelectorAll("button,[role=button]")].filter(visible); }
  function createButton() {
    return buttons().find(el => /buat gambar|generate gambar|generate image/.test(textOf(el))) || null;
  }
  function choosePortraitRatio() {
    const candidates = [...document.querySelectorAll("button,[role=radio],[role=option],label")]
      .filter(visible);
    const ratio = candidates.find(el => /^9\s*:\s*16$/.test(textOf(el)) ||
      /9\s*:\s*16/.test(textOf(el)));
    if (ratio && !/selected|checked|true/.test(
      [ratio.getAttribute("aria-pressed"), ratio.getAttribute("aria-checked"),
       ratio.getAttribute("data-state"), ratio.className].join(" ").toLowerCase()
    )) ratio.click();
    return Boolean(ratio);
  }
  function imageSnapshot() {
    const map = new Map();
    for (const img of document.images) map.set(img, img.currentSrc || img.src || "");
    return map;
  }
  function newImageCandidates(before) {
    return [...document.images].map(img => ({ img, src: img.currentSrc || img.src || "" }))
      .filter(x => x.src && !/^data:image\/svg/i.test(x.src) &&
        x.img.complete && x.img.naturalWidth >= 256 && x.img.naturalHeight >= 256 &&
        before.get(x.img) !== x.src && visible(x.img));
  }
  async function imageToDataUrl(src) {
    if (src.startsWith("data:image/")) return src;
    const response = await fetch(src, { credentials: "include", cache: "no-store" });
    if (!response.ok) throw new Error("Gambar Canvas ANIMACUAN tidak dapat diambil (HTTP " + response.status + ").");
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new Error("Hasil Canvas ANIMACUAN bukan berkas gambar.");
    if (blob.size > 18 * 1024 * 1024) throw new Error("Ukuran gambar melebihi batas penyimpanan ANIMACUAN.");
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Gambar gagal dibaca."));
      reader.readAsDataURL(blob);
    });
  }
  function generationInProgress() {
    const t = buttons().map(textOf).join(" ");
    return /membuat gambar|sedang membuat|generating|proses\.\.\.|mohon tunggu/.test(t);
  }
  async function generate(prompt) {
    if (active) throw new Error("Proses pembuatan gambar sebelumnya masih berjalan.");
    if (!(location.href.startsWith("https://share.gemini.google/") || location.href.startsWith("https://gemini.google.com/share/"))) {
      throw new Error("Tab bukan halaman Gemini Canvas ANIMACUAN. Buka halaman share Canvas ANIMACUAN terlebih dahulu.");
    }
    const input = appComposer();
    if (!input) throw new Error("Kolom 'Tulis gambar yang mau dibuat...' pada Canvas ANIMACUAN tidak ditemukan. Pastikan aplikasi selesai dimuat dan akun Google sudah login.");
    const make = createButton();
    if (!make) throw new Error("Tombol 'Buat Gambar' Canvas ANIMACUAN tidak ditemukan. Halaman yang terbuka bukan aplikasi yang diharapkan atau belum selesai dimuat.");

    active = true; cancelRequested = false;
    const before = imageSnapshot();
    try {
      setValue(input, prompt);
      await wait(350);
      choosePortraitRatio(); // Default produksi ANIMACUAN: vertikal 9:16.
      await wait(200);
      const button = createButton();
      if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") {
        throw new Error("Tombol Buat Gambar belum aktif setelah prompt dimasukkan.");
      }
      button.click();

      let candidate = null, lastSrc = "", stable = 0;
      const started = Date.now();
      while (Date.now() - started < 300000) {
        if (cancelRequested) throw new Error("Pembuatan gambar dibatalkan.");
        const candidates = newImageCandidates(before);
        if (candidates.length) {
          const next = candidates[candidates.length - 1];
          if (next.src === lastSrc) stable++; else { lastSrc = next.src; stable = 1; }
          candidate = next;
          if (stable >= 3 && !generationInProgress()) {
            await wait(1200);
            if (cancelRequested) throw new Error("Pembuatan gambar dibatalkan.");
            const finalCandidates = newImageCandidates(before);
            const finalImage = finalCandidates.find(x => x.src === candidate.src) || candidate;
            return { ok: true, dataUrl: await imageToDataUrl(finalImage.src),
              mimeType: finalImage.img.currentSrc?.startsWith("data:") ? "image/png" : "image/png",
              source: "gemini-tuyulkonten", page: location.href };
          }
        }
        await wait(1000);
      }
      throw new Error("Canvas ANIMACUAN belum menampilkan gambar baru dalam 5 menit. Periksa halaman Gemini; prompt mungkin belum diproses atau proses gambar masih berjalan.");
    } finally {
      active = false;
      cancelRequested = false;
    }
  }
  function cancel() {
    cancelRequested = true;
    const stop = buttons().find(el => /batal|stop|hentikan/.test(textOf(el)));
    if (stop) stop.click();
    return { ok: true, stopped: Boolean(stop), message: stop ?
      "Perintah berhenti dikirim ke Canvas ANIMACUAN." :
      "Pembatalan dicatat; proses di halaman Gemini mungkin tetap berjalan." };
  }
  function status() {
    const isShare = location.href.startsWith("https://share.gemini.google/") || location.href.startsWith("https://gemini.google.com/share/");
    const input = appComposer();
    const make = createButton();
    const body = (document.body?.innerText || "").toLowerCase();
    const loginRequired = !input && /sign in|masuk ke akun|login/.test(body.slice(0, 2500));
    return { ok: true, ready: Boolean(isShare && input && make),
      loggedIn: Boolean(isShare && input), loginRequired, active,
      app: isShare ? "ANIMACUAN Image Generator" : "Halaman Gemini bukan Canvas ANIMACUAN",
      url: location.href };
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target !== TARGET) return false;
    if (message.action === "PING") { sendResponse(status()); return false; }
    if (message.action === "CANCEL_GENERATION") { sendResponse(cancel()); return false; }
    if (message.action === "GENERATE_IMAGE") {
      generate(String(message.prompt || "")).then(sendResponse)
        .catch(error => sendResponse({ ok: false, message: error.message || "Canvas ANIMACUAN gagal membuat gambar." }));
      return true;
    }
    sendResponse({ ok: false, message: "Perintah Gemini tidak dikenal." });
    return false;
  });
  console.info("[ANIMACUAN] Bridge Gemini Canvas ANIMACUAN aktif.");
})();