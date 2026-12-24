(() => {
  "use strict";
  const KEY = "animacuan_canvas_pending_scene_v1";
  const DB = "animacuan_storyboard_images_v1";
  const $ = id => document.getElementById(id);
  let payload = null, activeIndex = 0, generating = false, cancelRequested = false;
  let currentGroup = null;

  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("images")) request.result.createObjectStore("images"); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Database gambar gagal dibuka."));
    });
  }
  async function saveImage(key, dataUrl) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("images", "readwrite");
      tx.objectStore("images").put(dataUrl, key);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error("Gambar gagal disimpan.")); };
    });
  }
  async function readImage(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("images", "readonly"), req = tx.objectStore("images").get(key);
      req.onsuccess = () => { db.close(); resolve(req.result || ""); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }
  function imageKey(scene) { return scene.imageKey || (scene.groupKey + "__scene_" + String(scene.sceneNumber).padStart(3, "0")); }
  function setStatus(text, type) {
    $("sceneStatus").textContent = text;
    $("sceneStatus").className = "status" + (type ? " " + type : "");
  }
  function promptFor(scene) { return scene.prompt || ("Buat satu gambar storyboard sinematik berdasarkan JSON berikut:\n\n" + JSON.stringify(scene.promptJson || {}, null, 2)); }
  function currentScene() { return payload?.scenes?.[activeIndex] || null; }
  async function render() {
    if (!payload) return;
    $("projectTitle").textContent = payload.projectTitle || "Project ANIMACUAN";
    $("sceneCount").textContent = payload.scenes.length + " SCENE";
    const list = $("sceneList"); list.replaceChildren();
    for (let i = 0; i < payload.scenes.length; i++) {
      const scene = payload.scenes[i], button = document.createElement("button");
      button.type = "button"; button.className = "scene-item" + (i === activeIndex ? " active" : "") + (scene.generated ? " done" : "");
      const strong = document.createElement("strong"); strong.textContent = "SCENE " + String(scene.sceneNumber || i + 1).padStart(2, "0");
      const span = document.createElement("span"); span.textContent = scene.narration || "Scene storyboard";
      button.append(strong, span); button.addEventListener("click", () => { activeIndex = i; render().catch(showError); });
      list.appendChild(button);
    }
    const scene = currentScene(); if (!scene) return;
    $("sceneNumber").textContent = "SCENE " + String(scene.sceneNumber || activeIndex + 1).padStart(2, "0");
    $("sceneNarration").textContent = scene.narration || "Scene storyboard";
    $("sceneTiming").textContent = (scene.startSeconds != null ? Number(scene.startSeconds).toFixed(1) + " dtk" : "") +
      (scene.endSeconds != null ? " — " + Number(scene.endSeconds).toFixed(1) + " dtk" : "");
    $("promptEditor").value = promptFor(scene);
    const preview = $("preview"); preview.replaceChildren();
    const src = await readImage(imageKey(scene)).catch(() => "");
    if (src) {
      const img = document.createElement("img"); img.src = src; img.alt = "Gambar storyboard scene " + scene.sceneNumber; preview.appendChild(img);
      setStatus(scene.statusText || "GAMBAR SIAP", "done");
    } else {
      const empty = document.createElement("div"); empty.className = "preview-empty";
      const strong = document.createElement("strong"); strong.textContent = "GAMBAR BELUM ADA";
      const span = document.createElement("span"); span.textContent = "Tekan GENERATE untuk membuat gambar scene ini.";
      empty.append(strong, span); preview.appendChild(empty);
      setStatus(scene.statusText || "MENUNGGU");
    }
    $("generateButton").disabled = generating;
    $("cancelButton").disabled = !generating;
    $("uploadButton").disabled = generating;
    $("copyButton").disabled = generating;
  }
  function showError(error) { setStatus(error?.message || String(error), "error"); }
  function sendEngine(action, data = {}, timeout = 260000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error("Waktu tunggu mesin gambar habis.")); } }, timeout);
      chrome.runtime.sendMessage({ target: "ANIMACUAN_IMAGE_ENGINE", action, ...data }, response => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) return reject(new Error(runtimeError.message));
        if (!response || response.ok === false) return reject(new Error(response?.message || "Mesin gambar tidak merespons."));
        resolve(response);
      });
    });
  }
  function syncGroupToStoryboard(scene) {
    try {
      const key = String(scene.storageKey || ("animacuan_storyboard_v2_" + String(scene.groupKey || "single").replace(/[^a-zA-Z0-9_-]/g, "_")));
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved && Array.isArray(saved.scenes)) {
        const target = saved.scenes.find(item => Number(item.sceneNumber) === Number(scene.sceneNumber));
        if (target) {
          target.imageKey = scene.imageKey; target.generated = Boolean(scene.generated);
          target.statusText = scene.statusText || "Gambar berhasil dibuat.";
        }
        localStorage.setItem(key, JSON.stringify(saved));
      }
    } catch (error) { console.warn("Sinkronisasi storyboard:", error); }
  }
  async function persistSceneImage(scene, dataUrl) {
    const key = imageKey(scene);
    await saveImage(key, dataUrl);
    scene.imageKey = key; scene.generated = true; scene.statusText = "Gambar berhasil dibuat di Canvas ANIMACUAN.";
    syncGroupToStoryboard(scene);
    await chrome.storage.local.set({ [KEY]: payload });
    const sceneIndex = payload.scenes.indexOf(scene);
    chrome.runtime.sendMessage({
      target: "ANIMACUAN_STORYBOARD_UI",
      action: "IMAGE_READY",
      groupKey: scene.groupKey,
      sceneIndex,
      sceneNumber: scene.sceneNumber,
      imageKey: key
    }, () => void chrome.runtime.lastError);
  }
  async function generateCurrent() {
    if (generating) return;
    const scene = currentScene(); if (!scene) return;
    generating = true; cancelRequested = false;
    scene.statusText = "Mengirim prompt ke mesin gambar Gemini Web...";
    $("generateButton").disabled = true; $("cancelButton").disabled = false;
    setStatus("MENGIRIM PROMPT...", "running");
    try {
      const result = await sendEngine("GENERATE_STORYBOARD_IMAGE", { prompt: $("promptEditor").value.trim() || promptFor(scene) });
      if (cancelRequested) throw new Error("Proses dibatalkan.");
      await persistSceneImage(scene, result.dataUrl);
      await render();
      setStatus("GAMBAR BERHASIL DIBUAT", "done");
    } catch (error) {
      scene.statusText = error.message || "Generate gagal.";
      syncGroupToStoryboard(scene);
      showError(error);
    } finally {
      generating = false;
      $("generateButton").disabled = false; $("cancelButton").disabled = true;
    }
  }
  async function generateQueue() {
    for (let i = activeIndex; i < payload.scenes.length; i++) {
      if (cancelRequested) break;
      activeIndex = i; await render();
      await generateCurrent();
      if (cancelRequested) break;
      if (!payload.scenes[i].generated) break;
    }
    if (cancelRequested) setStatus("ANTREAN DIBATALKAN", "error");
    else if (payload.scenes.every(scene => scene.generated)) setStatus("ANTREAN SCENE SELESAI", "done");
    else setStatus("ANTREAN TERHENTI — periksa scene yang gagal, lalu lanjutkan.", "error");
  }
  async function cancel() {
    cancelRequested = true;
    setStatus("MEMBATALKAN GENERATE...", "running");
    try { await sendEngine("CANCEL_STORYBOARD_IMAGE", {}, 12000); }
    catch (error) { setStatus("Permintaan batal dikirim. " + error.message, "error"); }
  }
  async function upload(file) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Pilih gambar PNG, JPG, atau WEBP.");
    const scene = currentScene(); if (!scene) throw new Error("Scene belum dipilih.");
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("Gambar gagal dibaca.")); reader.readAsDataURL(file);
    });
    await persistSceneImage(scene, dataUrl);
    scene.statusText = "Gambar manual berhasil diunggah dan menggantikan hasil sebelumnya.";
    syncGroupToStoryboard(scene); await render(); setStatus("UPLOAD BERHASIL", "done");
  }
  async function load() {
    const stored = await chrome.storage.local.get(KEY); payload = stored[KEY] || null;
    if (!payload || !Array.isArray(payload.scenes) || !payload.scenes.length) {
      $("sceneList").textContent = "Belum ada scene yang dikirim dari Storyboard.";
      setStatus("MENUNGGU DATA STORYBOARD"); return;
    }
    activeIndex = Math.max(0, Math.min(Number(payload.activeIndex) || 0, payload.scenes.length - 1));
    await render();
    if (payload.autoStart) {
      const queue = Boolean(payload.queueAll);
      payload.autoStart = false;
      await chrome.storage.local.set({ [KEY]: payload });
      if (queue) await generateQueue(); else await generateCurrent();
    }
  }
  $("generateButton").addEventListener("click", () => generateCurrent().catch(showError));
  $("cancelButton").addEventListener("click", () => cancel().catch(showError));
  $("uploadButton").addEventListener("click", () => $("uploadInput").click());
  $("uploadInput").addEventListener("change", async e => { try { await upload(e.target.files?.[0]); } catch (error) { showError(error); } finally { e.target.value = ""; } });
  $("copyButton").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("promptEditor").value); setStatus("PROMPT BERHASIL DISALIN", "done"); } catch (error) { showError(error); } });
  chrome.runtime.onMessage.addListener(message => {
    if (message?.target === "ANIMACUAN_CANVAS_UI" && message.action === "CANCEL_REQUESTED") {
      cancelRequested = true;
      setStatus("PERMINTAAN BATAL DITERIMA", "error");
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[KEY] && !generating) { payload = changes[KEY].newValue; render().catch(showError); }
  });
  load().catch(showError);
})();