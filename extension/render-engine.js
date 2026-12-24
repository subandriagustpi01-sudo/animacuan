/* ANIMACUAN local MP4 renderer.
 * Independent implementation using locally bundled Mediabunny + WebCodecs.
 * Based on the rendering approach audited in Tuyul Konten; no runtime dependency.
 */
import {
  Output, Mp4OutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource,
  getFirstEncodableVideoCodec, getFirstEncodableAudioCodec
} from "./vendor/mediabunny.min.mjs";

const DB_NAME = "animacuan_storyboard_images_v1";
const DB_STORE = "images";
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, Number(v) || 0));

function openImageDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Database gambar storyboard tidak bisa dibuka."));
  });
}
async function readSceneImage(key) {
  const db = await openImageDb();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || "");
      req.onerror = () => reject(req.error || new Error("Gambar scene gagal dibaca."));
    });
  } finally { db.close(); }
}
async function sceneBitmap(scene) {
  const key = scene.imageKey || "";
  if (!key) throw new Error("Scene " + (scene.sceneNumber || "?") + " belum memiliki gambar.");
  const dataUrl = await readSceneImage(key);
  if (!dataUrl) throw new Error("Gambar Scene " + (scene.sceneNumber || "?") + " tidak ditemukan di penyimpanan lokal.");
  const response = await fetch(dataUrl);
  return createImageBitmap(await response.blob());
}
function coverRect(iw, ih, w, h) {
  const scale = Math.max(w / iw, h / ih);
  return { w: iw * scale, h: ih * scale };
}
function drawScene(ctx, bitmap, scene, progress, index, W, H) {
  const { w, h } = coverRect(bitmap.width, bitmap.height, W, H);
  const ease = progress * progress * (3 - 2 * progress);
  const mode = index % 4;
  const zoom = mode === 1 ? 1.08 - .08 * ease : mode === 0 ? 1 + .08 * ease : 1.06;
  const pan = mode === 2 ? -.025 + .05 * ease : mode === 3 ? .025 - .05 * ease : 0;
  ctx.drawImage(bitmap, (W - w * zoom) / 2 + pan * W, (H - h * zoom) / 2, w * zoom, h * zoom);
}
function drawSubtitle(ctx, cue, style, W, H, t) {
  if (!style.subtitleEnabled || !cue) return;
  const fontSize = clamp(style.fontSize, 18, 96) * (W / (style.ratio === "16:9" ? 1920 : 1080));
  const x = W * clamp(style.subtitleX ?? 50, 5, 95) / 100;
  const y = H * clamp(style.subtitleY ?? 82, 5, 95) / 100;
  ctx.save();
  ctx.font = "700 " + Math.max(18, fontSize) + "px " + (style.font || "Arial") + ", sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineJoin = "round"; ctx.lineWidth = Math.max(2, fontSize * .12);
  ctx.strokeStyle = style.outlineColor || "#000000";
  ctx.fillStyle = style.textColor || "#FFFFFF";
  const words = String(cue.text || "").split(/\s+/);
  const per = clamp(style.wordsPerLine, 3, 5);
  const lines = [];
  for (let i = 0; i < words.length; i += per) lines.push(words.slice(i, i + per).join(" "));
  const lineH = fontSize * 1.2;
  const startY = y - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => {
    const yy = startY + i * lineH;
    ctx.strokeText(line, x, yy);
    ctx.fillText(line, x, yy);
  });
  ctx.restore();
}
function drawWatermark(ctx, style, W, H) {
  if (!style.watermarkEnabled || !style.textEnabled || !String(style.watermarkText || "").trim()) return;
  ctx.save();
  ctx.globalAlpha = clamp(style.watermarkOpacity, 10, 100) / 100;
  ctx.fillStyle = style.watermarkColor || "#FFFFFF";
  ctx.font = "700 " + Math.max(18, W * clamp(style.watermarkSize, 5, 35) / 100 * .18) + "px Arial,sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.shadowColor = "#000000"; ctx.shadowBlur = 5;
  ctx.fillText(String(style.watermarkText).slice(0, 60), W * clamp(style.watermarkX ?? 84, 5, 95) / 100, H * clamp(style.watermarkY ?? 15, 5, 95) / 100, W * .85);
  ctx.restore();
}
function getCue(cues, time) {
  return (cues || []).find(c => time >= Number(c.start) && time <= Number(c.end)) || null;
}
async function createWritableTarget(fileHandle) {
  const writable = await fileHandle.createWritable();
  let failed = false;
  const stream = new WritableStream({
    write: chunk => writable.write(chunk).catch(error => { failed = true; throw error; }),
    close: () => (failed ? writable.abort() : writable.close()),
    abort: () => writable.abort().catch(() => {})
  });
  return { target: new StreamTarget(stream, { chunked: true }), abort: () => stream.abort?.() };
}
async function renderAttempt({ scenes, audioBuffer, style, fileHandle, width, height, fps, onProgress, signal }, hardwareAcceleration) {
  const videoCodec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height, hardwareAcceleration });
  if (!videoCodec) throw new Error("Browser ini tidak menyediakan encoder video WebCodecs yang cocok.");
  const audioCodec = await getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: audioBuffer.numberOfChannels, sampleRate: audioBuffer.sampleRate });
  let target;
  if (fileHandle) target = (await createWritableTarget(fileHandle)).target;
  else target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: fileHandle ? false : "in-memory" }), target });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("RAM tidak cukup untuk membuat kanvas render.");
  const video = new CanvasSource(canvas, { codec: videoCodec, bitrate: Math.round(width * height * 2), keyFrameInterval: 4, hardwareAcceleration });
  output.addVideoTrack(video, { frameRate: fps });
  const audio = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: 128000 }) : null;
  if (audio) output.addAudioTrack(audio);
  const bitmaps = [];
  try {
    await output.start();
    if (audio) { await audio.add(audioBuffer); audio.close(); }
    const timeline = scenes.map((scene, i) => ({
      scene, start: Math.max(0, Number(scene.startSeconds) || 0),
      end: Math.max(0.1, Number(scene.endSeconds) || ((Number(scene.startSeconds) || 0) + (Number(scene.durationSeconds) || 5))), i
    }));
    const last = timeline[timeline.length - 1];
    const duration = Math.max(audioBuffer.duration, last.end) + .8;
    const frames = Math.ceil(duration * fps);
    let activeIndex = 0;
    let activeBitmap = null;
    for (let frame = 0; frame < frames; frame++) {
      if (signal?.aborted) throw new Error("Render dibatalkan.");
      const t = frame / fps;
      while (activeIndex < timeline.length - 1 && t >= timeline[activeIndex].end) {
        if (activeBitmap) { activeBitmap.close(); bitmaps.splice(bitmaps.indexOf(activeBitmap), 1); activeBitmap = null; }
        activeIndex++;
      }
      const item = timeline[activeIndex];
      if (!activeBitmap) {
        activeBitmap = await sceneBitmap(item.scene);
        bitmaps.push(activeBitmap);
      }
      const span = Math.max(.1, item.end - item.start);
      const p = clamp((t - item.start) / span, 0, 1);
      ctx.fillStyle = "#101010"; ctx.fillRect(0, 0, width, height);
      drawScene(ctx, activeBitmap, item.scene, p, item.i, width, height);
      const cue = getCue(style.cues, t);
      drawSubtitle(ctx, cue, style, width, height, t);
      drawWatermark(ctx, style, width, height);
      await video.add(t, 1 / fps);
      if (frame % fps === 0) onProgress?.(frame / frames);
    }
    video.close();
    await output.finalize();
    onProgress?.(1);
    return fileHandle ? null : new Blob([target.buffer], { type: "video/mp4" });
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    bitmaps.forEach(bitmap => { try { bitmap.close(); } catch {} });
  }
}
async function renderMp4(options) {
  let lastError;
  const attempts = [
    { width: options.width, height: options.height, hw: "no-preference" },
    { width: options.width, height: options.height, hw: "prefer-software" },
    { width: options.width > options.height ? 1280 : 720, height: options.width > options.height ? 720 : 1280, hw: "prefer-software" }
  ];
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    if (i) options.onStatus?.("Percobaan sebelumnya gagal. Mencoba encoder alternatif " + a.width + "×" + a.height + "...");
    try {
      return await renderAttempt({ ...options, width: a.width, height: a.height }, a.hw);
    } catch (error) {
      lastError = error;
      if (options.signal?.aborted) throw error;
      console.warn("[ANIMACUAN RENDER] attempt", i + 1, error);
      if (/disk|file|permission/i.test(String(error.message || ""))) break;
    }
  }
  throw new Error("Render gagal: " + (lastError?.message || "kesalahan tidak diketahui") + ". Tutup tab lain dan coba kembali; jika masih gagal, gunakan 720p.");
}
async function decodeAudio(blob) {
  const context = new AudioContext();
  try { return await context.decodeAudioData(await blob.arrayBuffer()); }
  finally { await context.close(); }
}
async function getRenderSource() {
  if (typeof window.ANIMACUAN_RENDER_SOURCE !== "function") throw new Error("Data Voice Over belum tersambung ke renderer.");
  const source = window.ANIMACUAN_RENDER_SOURCE();
  if (!source?.audioBlob) throw new Error("Audio Voice Over belum tersedia. Generate atau impor audio terlebih dahulu.");
  if (!source?.key) throw new Error("Episode aktif tidak ditemukan.");
  const key = "animacuan_storyboard_v2_" + String(source.key).replace(/[^a-zA-Z0-9_-]/g, "_");
  const saved = JSON.parse(localStorage.getItem(key) || "null");
  if (!saved?.scenes?.length) throw new Error("Storyboard belum tersedia untuk episode ini.");
  const missing = saved.scenes.filter(scene => !scene.imageKey);
  if (missing.length) throw new Error("Ada " + missing.length + " scene yang belum memiliki gambar.");
  return { source, scenes: saved.scenes };
}
async function startRender() {
  const button = $("exportButton"), message = $("exportMessage");
  if (!button || button.dataset.busy === "1") return;
  let fileHandle = null;
  try {
    if (window.__ANIMACUAN_VIDEO_MODE === "animation") {
      if (message) message.textContent = "Renderer Video Animasi belum dipasang. Mesin ini khusus Video Narasi.";
      return;
    }
    if (window.showSaveFilePicker) {
      fileHandle = await window.showSaveFilePicker({
        suggestedName: "ANIMACUAN-" + new Date().toISOString().slice(0, 10) + ".mp4",
        types: [{ description: "Video MP4", accept: { "video/mp4": [".mp4"] } }]
      });
    }
    button.dataset.busy = "1"; button.disabled = true;
    const setStatus = text => { if (message) message.textContent = text; };
    setStatus("Memeriksa Voice Over dan storyboard...");
    const { source, scenes } = await getRenderSource();
    const audioBuffer = await decodeAudio(source.audioBlob);
    const sw = window.ANIMACUAN_SUBTITLE_WATERMARK?.getState?.() || {};
    const ratio = document.querySelector('input[name="format"]:checked')?.value || "9:16";
    const width = ratio === "16:9" ? 1280 : 720;
    const height = ratio === "16:9" ? 720 : 1280;
    const style = { ...sw, ratio, cues: window.ANIMACUAN_SUBTITLE_WATERMARK?.getCues?.() || [] };
    const audioPlan = window.ANIMACUAN_AUDIO?.getPlan?.() || { music: [], sfx: [] };
    const hasMusic = (audioPlan.music || []).some(item => item.applied && item.libraryFile);
    const hasSfx = (audioPlan.sfx || []).some(item => item.applied && item.libraryFile);
    const notices = [];
    if (sw.logoEnabled && sw.watermarkEnabled) notices.push("logo watermark belum ikut dirender");
    if (hasMusic || hasSfx) notices.push("musik/SFX Library belum ikut dicampur");
    setStatus((notices.length ? "Catatan: " + notices.join("; ") + ". " : "") +
      "Menyiapkan render " + scenes.length + " scene, " + Math.round(audioBuffer.duration) + " detik...");
    const renderedBlob = await renderMp4({
      scenes, audioBuffer, style, fileHandle, width, height, fps: 24,
      onProgress: p => setStatus("Merender video... " + Math.round(p * 100) + "%"),
      onStatus: setStatus
    });
    if (fileHandle) {
      setStatus("Render MP4 selesai. File sudah disimpan.");
    } else if (renderedBlob) {
      const url = URL.createObjectURL(renderedBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "ANIMACUAN-" + new Date().toISOString().slice(0, 10) + ".mp4";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setStatus("Render selesai. Unduhan MP4 sudah dimulai melalui browser.");
    } else {
      throw new Error("Browser tidak mengembalikan file MP4.");
    }
  } catch (error) {
    if (message) message.textContent = "Render gagal: " + (error?.message || error);
    console.error("[ANIMACUAN RENDER]", error);
  } finally {
    button.dataset.busy = "0";
    button.disabled = false;
  }
}
function initRenderEngine() {
  const button = $("exportButton"), message = $("exportMessage");
  if (!button) return;
  button.disabled = false;
  button.querySelector("small")?.remove();
  button.addEventListener("click", startRender);
  if (message) message.textContent = "Renderer lokal siap. Video Narasi akan disimpan sebagai MP4.";
}
initRenderEngine();
