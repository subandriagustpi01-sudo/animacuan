
/* ============================================================
   STORYBOARD & ANIMASI — VIDEO NARASI
   Scene segmentation berjalan lokal. Tidak membuat ulang naskah/VO.
   ============================================================ */
let storyboardScenes = [];
let storyboardImportedAudioBlob = null;
let storyboardImportedAudioUrl = "";
let storyboardAudioBlobRef = null;
let storyboardAudioObjectUrl = "";
let storyboardAudioDuration = 0;
let storyboardSourceKey = "single";

function storyboardCountWords(value) {
  const matches = String(value || "").match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

function storyboardEpisodeKey(episode, index) {
  return episode.episodeId || ("episode_" + String(episode.episode || index + 1).padStart(2, "0"));
}

function storyboardFormatTime(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(safe / 60);
  const remaining = safe % 60;
  return String(minutes).padStart(2, "0") + ":" + String(remaining).padStart(2, "0");
}

function getStoryboardCurrentSource() {
  const source = getVoiceOverSource();
  if (source.type === "single") {
    const audioItem = seriesVoiceAudioResults.get("single");
    return {
      type: "single",
      key: "single",
      title: source.title || "Voice Over",
      script: (audioItem && audioItem.script) || getVoiceOverScript() || source.script,
      audioBlob: storyboardImportedAudioBlob || (audioItem && audioItem.blob) || generatedVoiceBlob,
      audioUrl: storyboardImportedAudioUrl || (audioItem && audioItem.url) || generatedVoiceUrl
    };
  }

  const select = $("#sceneEpisodeSelect");
  const selectedId = select && select.value;
  const index = source.episodes.findIndex((episode, i) => storyboardEpisodeKey(episode, i) === selectedId);
  const episodeIndex = index >= 0 ? index : 0;
  const episode = source.episodes[episodeIndex];
  if (!episode) throw new Error("Episode untuk Storyboard tidak ditemukan.");
  const key = storyboardEpisodeKey(episode, episodeIndex);
  const audioItem = seriesVoiceAudioResults.get(key);
  return {
    type: "serial",
    key: key,
    title: "Episode " + (episode.episode || episodeIndex + 1) + " — " + (episode.title || ""),
    script: (audioItem && audioItem.script) || episode.script || "",
    audioBlob: storyboardImportedAudioBlob || (audioItem && audioItem.blob) || null,
    audioUrl: storyboardImportedAudioUrl || (audioItem && audioItem.url) || ""
  };
}

function clearStoryboardImportedAudio() {
  storyboardImportedAudioBlob = null;
  if (storyboardImportedAudioUrl) URL.revokeObjectURL(storyboardImportedAudioUrl);
  storyboardImportedAudioUrl = "";
}

function updateStoryboardAudioPreview(source) {
  const player = $("#sceneAudioPlayer");
  const info = $("#sceneAudioInfo");
  if (!player) return;
  let url = source.audioUrl || "";
  if (!url && source.audioBlob) {
    if (storyboardAudioBlobRef !== source.audioBlob) {
      if (storyboardAudioObjectUrl) URL.revokeObjectURL(storyboardAudioObjectUrl);
      storyboardAudioObjectUrl = URL.createObjectURL(source.audioBlob);
      storyboardAudioBlobRef = source.audioBlob;
    }
    url = storyboardAudioObjectUrl;
  }
  if (url) {
    if (player.getAttribute("src") !== url) {
      player.setAttribute("src", url);
      player.load();
    }
    player.hidden = false;
    if (info) info.textContent = "Audio Voice Over tersedia. Putar untuk memeriksa sumber audio sebelum menyusun scene.";
  } else {
    player.removeAttribute("src");
    player.hidden = true;
    storyboardAudioDuration = 0;
    if (info) info.textContent = "Audio belum tersedia di sesi ini. Impor file WAV/MP3 Voice Over yang sudah dibuat pada tahap Voice Over.";
  }
}

function updateStoryboardSourceUI() {
  const select = $("#sceneEpisodeSelect");
  const info = $("#sceneSourceInfo");
  try {
    const source = getVoiceOverSource();
    if (source.type === "serial" && select) {
      const options = source.episodes.map((episode, index) => {
        const id = storyboardEpisodeKey(episode, index);
        return '<option value="' + escapeHTML(id) + '">Episode ' +
          escapeHTML(episode.episode || index + 1) + " — " +
          escapeHTML(episode.title || "Tanpa judul") + "</option>";
      }).join("");
      const previous = select.value;
      select.innerHTML = options;
      select.hidden = false;
      if (source.episodes.some((episode, index) => storyboardEpisodeKey(episode, index) === previous)) {
        select.value = previous;
      } else if (source.episodes.length) {
        select.value = storyboardEpisodeKey(source.episodes[0], 0);
      }
    } else if (select) {
      select.hidden = true;
      select.innerHTML = "";
    }
    const current = getStoryboardCurrentSource();
    storyboardSourceKey = current.key;
    const wordCount = storyboardCountWords(current.script);
    if (info) info.textContent = current.title + " · " + wordCount.toLocaleString("id-ID") +
      " kata · " + (getCharacterGuide() ? "Detail Karakter tersedia" : "Detail Karakter belum diisi");
    updateStoryboardAudioPreview(current);
  } catch (error) {
    if (info) info.textContent = error.message;
    if (select) select.hidden = true;
    const player = $("#sceneAudioPlayer");
    if (player) player.hidden = true;
  }
}

function storyboardSplitText(script, targetWords) {
  const paragraphs = String(script || "").replace(/\r/g, "").split(/\n\s*\n+/).map(item => item.trim()).filter(Boolean);
  const sentences = [];
  for (const paragraph of paragraphs) {
    const parts = paragraph.match(/[^.!?…]+(?:[.!?…]+|$)/g) || [paragraph];
    for (const part of parts) {
      const sentence = part.trim();
      if (sentence) sentences.push(sentence);
    }
  }
  const chunks = [];
  let current = [];
  let currentWords = 0;
  for (const sentence of sentences) {
    const words = storyboardCountWords(sentence);
    if (current.length && currentWords >= Math.max(5, targetWords * 0.55) &&
        currentWords + words > targetWords * 1.35) {
      chunks.push({ text: current.join(" "), words: currentWords });
      current = [];
      currentWords = 0;
    }
    current.push(sentence);
    currentWords += words;
    if (currentWords >= targetWords * 1.15) {
      chunks.push({ text: current.join(" "), words: currentWords });
      current = [];
      currentWords = 0;
    }
  }
  if (current.length) chunks.push({ text: current.join(" "), words: currentWords });
  return chunks.filter(item => item.text.trim());
}

function storyboardBuildPromptJson(scene, source, characterGuide, visualStyle) {
  const styleName = visualStyle && visualStyle.name ? visualStyle.name : "Gaya visual ANIMACUAN";
  const stylePrompt = visualStyle && visualStyle.prompt ? visualStyle.prompt : "cinematic narrative illustration, vertical 9:16, no text, no watermark";
  const visualPrompt = [
    "BUAT SATU PANEL STORYBOARD untuk momen inti narasi scene ini.",
    "NARASI SCENE: " + scene.narration,
    "STYLE LOCK (medium, tekstur, palet, pencahayaan, komposisi): " + stylePrompt,
    "DETAIL KARAKTER TERKUNCI — gunakan Character Guide sebagai satu-satunya sumber desain. Salin identitas, pakaian, warna, proporsi, usia visual, rambut/penutup kepala, dan ciri khas persis. Jangan menciptakan ulang atau mengubah karakter. Setiap scene memakai referensi karakter yang sama; hanya pose, gestur, ekspresi non-mata, aktivitas, sudut kamera, pencahayaan, dan latar boleh berubah.",
    "ATURAN KERAS AREA MATA: area mata wajib polos, rata, dan menyatu dengan material wajah. DILARANG menggambar mata dalam bentuk apa pun: bola mata, pupil, iris, sklera, kelopak, bulu mata, rongga mata, garis, titik, highlight, bayangan, lubang, atau tanda menyerupai mata. Kacamata hanya bingkai solid; tidak boleh ada mata atau bentuk mata di belakang bingkai.",
    "KOMPOSISI: utamakan lingkungan, benda penting, detail tangan, objek, sudut belakang/samping, siluet, atau potongan tubuh. Hindari menampilkan seluruh makhluk hidup secara utuh jika adegan dapat disampaikan melalui komposisi alternatif.",
    "EKSPRESI: hanya melalui alis, mulut, arah kepala, bahu, tangan, gestur, dan bahasa tubuh. Jangan memberi tanda apa pun di area mata.",
    "KESETIAAN CERITA: jangan menambah tokoh, benda penting, lokasi, kejadian, atau tindakan yang tidak didukung naskah dan Character Guide.",
    "PRIORITAS: aturan keras ANIMACUAN dan Character Guide mengalahkan style reference. Style hanya mengatur medium, tekstur, palet, pencahayaan, komposisi, dan bahasa kamera."
  ].join("\n\n");
  return {
    schema: "ANIMACUAN_STORYBOARD_SCENE_V2",
    episode: source.title,
    scene_number: scene.sceneNumber,
    time_start: storyboardFormatTime(scene.startSeconds),
    time_end: storyboardFormatTime(scene.endSeconds),
    duration_seconds: Number(scene.durationSeconds.toFixed(2)),
    narration: scene.narration,
    character_reference: characterGuide,
    character_consistency: "Character Guide adalah sumber tunggal dan terkunci; identitas dan desain tidak boleh berubah antar-scene.",
    visual_style: styleName,
    visual_style_lock: stylePrompt,
    visual_prompt: visualPrompt,
    camera_direction: "Pilih wide, medium, close-up objek, over-shoulder, atau sudut belakang sesuai narasi. Hindari framing yang memaksa detail mata. Jaga kesinambungan antarscene.",
    lighting_and_mood: "Ikuti style lock terpilih, lalu sesuaikan intensitas cahaya dan suasana dengan emosi serta waktu kejadian dalam naskah.",
    visual_restrictions: [
      "Area mata polos dan rata; tidak ada mata, bola mata, pupil, iris, sklera, kelopak, bulu mata, rongga, garis, titik, highlight, bayangan, atau tanda menyerupai mata.",
      "Kacamata hanya bingkai solid tanpa mata atau bentuk mata di belakangnya.",
      "Character Guide adalah sumber tunggal; jangan ubah identitas, wajah, rambut, pakaian, warna, proporsi, atau ciri khas.",
      "Utamakan lingkungan, objek, detail tangan, siluet, sudut belakang/samping, atau potongan tubuh; hindari penggambaran seluruh makhluk hidup secara utuh jika tidak diperlukan.",
      "Ekspresi melalui alis, mulut, arah kepala, bahu, gestur, dan bahasa tubuh.",
      "Jangan menambah karakter, lokasi, benda, atau peristiwa di luar naskah."
    ],
    negative_prompt: "eyes, eyeballs, pupils, iris, sclera, eyelids, eyelashes, eye sockets, eye lines, eye dots, eye highlights, eye shadows, eye-like marks, eyes behind glasses, extra characters, redesigned character, changed face, changed hairstyle, changed clothes, changed proportions, inconsistent costume, unrelated events, text, watermark"
  };
}

function storyboardStorageKey(key) {
  return "animacuan_storyboard_v1_" + String(key || "single").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function saveStoryboardScenes() {
  try {
    localStorage.setItem(storyboardStorageKey(storyboardSourceKey), JSON.stringify({
      version: 1,
      sourceKey: storyboardSourceKey,
      scenes: storyboardScenes
    }));
    return true;
  } catch (error) {
    console.warn("Storyboard tidak dapat disimpan di penyimpanan lokal:", error);
    return false;
  }
}

function renderStoryboardScenes() {
  const host = $("#sceneResults");
  if (!host) return;
  if (!storyboardScenes.length) {
    host.innerHTML = "";
    return;
  }
  host.innerHTML = storyboardScenes.map((scene, index) => {
    const jsonText = JSON.stringify(scene.promptJson, null, 2);
    return '<article class="storyboard-scene-card" data-scene-card="' + index + '">' +
      '<div class="storyboard-scene-header"><span class="storyboard-scene-number">SCENE ' +
      String(index + 1).padStart(2, "0") + '</span><span class="storyboard-scene-time">' +
      storyboardFormatTime(scene.startSeconds) + " — " + storyboardFormatTime(scene.endSeconds) +
      " · " + scene.durationSeconds.toFixed(1) + " dtk</span></div>" +
      '<div class="storyboard-narration">' + escapeHTML(scene.narration) + '</div>' +
      '<label for="storyboardJson' + index + '">JSON PROMPT SCENE</label>' +
      '<textarea id="storyboardJson' + index + '" class="storyboard-json-editor" data-scene-index="' +
      index + '" spellcheck="false">' + escapeHTML(jsonText) + '</textarea>' +
      '<div class="storyboard-scene-actions">' +
      '<button type="button" class="secondary" data-save-scene-json="' + index + '">SIMPAN JSON</button>' +
      '<button type="button" class="secondary" data-copy-scene-json="' + index + '">SALIN JSON</button>' +
      '</div></article>';
  }).join("");
  host.querySelectorAll("[data-save-scene-json]").forEach(button => {
    button.addEventListener("click", () => saveStoryboardSceneJson(Number(button.dataset.saveSceneJson)));
  });
  host.querySelectorAll("[data-copy-scene-json]").forEach(button => {
    button.addEventListener("click", () => copyStoryboardSceneJson(Number(button.dataset.copySceneJson)));
  });
}

function saveStoryboardSceneJson(index) {
  const editor = document.querySelector('.storyboard-json-editor[data-scene-index="' + index + '"]');
  if (!editor || !storyboardScenes[index]) return;
  try {
    const parsed = JSON.parse(editor.value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON harus berupa satu objek scene.");
    }
    storyboardScenes[index].promptJson = parsed;
    saveStoryboardScenes();
    setStatus($("#sceneStatus"), "JSON Scene " + (index + 1) + " berhasil disimpan.");
  } catch (error) {
    setStatus($("#sceneStatus"), "JSON belum valid: " + error.message);
  }
}

async function copyStoryboardSceneJson(index) {
  const editor = document.querySelector('.storyboard-json-editor[data-scene-index="' + index + '"]');
  if (!editor) return;
  try {
    JSON.parse(editor.value);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(editor.value);
    } else {
      editor.focus();
      editor.select();
      if (!document.execCommand("copy")) throw new Error("Browser menolak penyalinan otomatis.");
    }
    setStatus($("#sceneStatus"), "JSON Scene " + (index + 1) + " berhasil disalin.");
  } catch (error) {
    setStatus($("#sceneStatus"), "Tidak dapat menyalin JSON: " + error.message);
  }
}

function waitForStoryboardAudioDuration(player) {
  if (player && Number.isFinite(player.duration) && player.duration > 0) {
    return Promise.resolve(player.duration);
  }
  return new Promise(resolve => {
    if (!player || !player.getAttribute("src")) return resolve(0);
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      const duration = Number.isFinite(player.duration) ? player.duration : 0;
      resolve(duration > 0 ? duration : 0);
    };
    player.addEventListener("loadedmetadata", done, { once: true });
    player.addEventListener("error", done, { once: true });
    setTimeout(done, 4500);
    try { player.load(); } catch { done(); }
  });
}

async function analyzeNarrationScenes() {
  const button = $("#analyzeNarrationScenesButton");
  if (button && button.disabled) return;
  try {
    const source = getStoryboardCurrentSource();
    const script = String(source.script || "").trim();
    if (!script) throw new Error("Naskah Voice Over belum tersedia. Selesaikan tahap Voice Over terlebih dahulu.");
    const characterGuide = getCharacterGuide();
    if (!characterGuide) throw new Error("DETAIL KARAKTER masih kosong. Lengkapi tahap Karakter terlebih dahulu agar desain karakter tidak dibuat ulang.");
    if (!source.audioBlob && !source.audioUrl) throw new Error("Audio Voice Over belum tersedia. Impor file WAV/MP3 yang sudah dibuat pada tahap Voice Over.");
    if (button) { button.disabled = true; button.dataset.originalText = button.textContent; button.textContent = "MENGANALISIS VO..."; }
    setStatus($("#sceneStatus"), "Membaca naskah, memeriksa durasi audio, dan membagi cerita menjadi scene...");
    const player = $("#sceneAudioPlayer");
    const actualDuration = await waitForStoryboardAudioDuration(player);
    const wordsPerMinute = 135;
    const targetSeconds = Number($("#sceneTargetSeconds") && $("#sceneTargetSeconds").value) || 8;
    const targetWords = Math.max(8, Math.round(wordsPerMinute * targetSeconds / 60));
    const chunks = storyboardSplitText(script, targetWords);
    if (!chunks.length) throw new Error("Naskah belum menghasilkan scene. Periksa isi naskah Voice Over.");
    const totalWords = chunks.reduce((sum, item) => sum + item.words, 0);
    const estimatedDuration = totalWords > 0 ? totalWords / wordsPerMinute * 60 : 0;
    const totalDuration = actualDuration > 0 ? actualDuration : estimatedDuration;
    let cursor = 0;
    const visualStyle = typeof selectedStoryboardVisualStyle === "function" ? selectedStoryboardVisualStyle() : "Gaya visual yang dipilih";
    storyboardScenes = chunks.map((chunk, index) => {
      const duration = index === chunks.length - 1
        ? Math.max(0.5, totalDuration - cursor)
        : totalDuration * (chunk.words / Math.max(1, totalWords));
      const scene = {
        sceneNumber: index + 1,
        narration: chunk.text,
        words: chunk.words,
        startSeconds: cursor,
        endSeconds: cursor + duration,
        durationSeconds: duration
      };
      cursor += duration;
      scene.promptJson = storyboardBuildPromptJson(scene, source, characterGuide, visualStyle);
      return scene;
    });
    storyboardSourceKey = source.key;
    saveStoryboardScenes();
    renderStoryboardScenes();
    const metrics = $("#sceneMetrics");
    if (metrics) {
      metrics.hidden = false;
      metrics.innerHTML =
        '<div class="storyboard-metric"><strong>' + storyboardScenes.length + '</strong><span>SCENE</span></div>' +
        '<div class="storyboard-metric"><strong>' + totalWords.toLocaleString("id-ID") + '</strong><span>KATA NARASI</span></div>' +
        '<div class="storyboard-metric"><strong>' + storyboardFormatTime(totalDuration) + '</strong><span>DURASI ' +
        (actualDuration > 0 ? "AUDIO" : "ESTIMASI") + '</span></div>';
    }
    setStatus($("#sceneStatus"), "Selesai: " + storyboardScenes.length + " scene tersusun. JSON prompt awal dibuat dari naskah, Detail Karakter, dan gaya visual. Waktu scene dibagi proporsional berdasarkan jumlah kata; bukan transkripsi timestamp kata per kata.");
  } catch (error) {
    setStatus($("#sceneStatus"), "Storyboard belum dapat dibuat: " + error.message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "ANALISIS VO & SUSUN SCENE";
    }
  }
}

function setStoryboardMode(mode) {
  const narration = mode === "narration";
  const narrationButton = $("#videoNarrasiButton");
  const animationButton = $("#videoAnimasiButton");
  const narrationPanel = $("#videoNarrasiPanel");
  const animationPanel = $("#videoAnimasiPanel");
  if (narrationButton) {
    narrationButton.classList.toggle("active", narration);
    narrationButton.setAttribute("aria-pressed", String(narration));
  }
  if (animationButton) {
    animationButton.classList.toggle("active", !narration);
    animationButton.setAttribute("aria-pressed", String(!narration));
  }
  if (narrationPanel) narrationPanel.hidden = !narration;
  if (animationPanel) animationPanel.hidden = narration;
}

function selectedStoryboardVisualStyle() {
  const familyId = $("#narrationFamilySelect")?.value || "";
  const styleId = $("#narrationStyleSelect")?.value || "";
  const catalog = window.__animacuanStyleLibrary;
  const family = catalog?.families?.find(item => item.id === familyId);
  const style = family?.styles?.find(item => item.id === styleId);
  return {
    family: family?.name || "Gaya Narasi",
    name: style?.name || family?.name || "Gaya visual ANIMACUAN",
    prompt: style?.prompt || "cinematic narrative illustration, vertical 9:16, no text, no watermark"
  };
}

function initializeStoryboard() {
  $("#videoNarrasiButton")?.addEventListener("click", () => setStoryboardMode("narration"));
  $("#videoAnimasiButton")?.addEventListener("click", () => setStoryboardMode("animation"));
  $("#analyzeNarrationScenesButton")?.addEventListener("click", analyzeNarrationScenes);
  $("#sceneLoadAudioButton")?.addEventListener("click", () => $("#sceneAudioFileInput")?.click());
  $("#sceneAudioFileInput")?.addEventListener("change", event => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(file.name)) {
      setStatus($("#sceneStatus"), "File yang dipilih bukan file audio yang didukung.");
      event.target.value = "";
      return;
    }
    clearStoryboardImportedAudio();
    storyboardImportedAudioBlob = file;
    storyboardImportedAudioUrl = URL.createObjectURL(file);
    updateStoryboardSourceUI();
    setStatus($("#sceneStatus"), "Audio VO berhasil dimuat: " + file.name);
    event.target.value = "";
  });
  $("#sceneEpisodeSelect")?.addEventListener("change", () => {
    clearStoryboardImportedAudio();
    storyboardAudioDuration = 0;
    updateStoryboardSourceUI();
    setStatus($("#sceneStatus"), "Sumber episode diperbarui. Pilih audio episode yang sesuai atau impor audio VO-nya.");
  });
  $("#sceneAudioPlayer")?.addEventListener("loadedmetadata", event => {
    const duration = event.currentTarget.duration;
    storyboardAudioDuration = Number.isFinite(duration) ? duration : 0;
    const info = $("#sceneAudioInfo");
    if (info && storyboardAudioDuration > 0) info.textContent =
      "Durasi audio terdeteksi: " + storyboardFormatTime(storyboardAudioDuration) + ".";
  });
  $("#voiceOverSource")?.addEventListener("change", () => {
    clearStoryboardImportedAudio();
    updateStoryboardSourceUI();
  });
  updateStoryboardSourceUI();
  setStoryboardMode("narration");
}
