
/* ============================================================
   STORYBOARD & ANIMASI — VIDEO NARASI
   Scene segmentation berjalan lokal. Tidak membuat ulang naskah/VO.
   ============================================================ */
let storyboardScenes = [];
let storyboardEpisodeGroups = [];
let storyboardCanvasCancel = false;
let storyboardCanvasActive = null;
const STORYBOARD_IMAGE_DB = "animacuan_storyboard_images_v1";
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

function storyboardBuildMotionProfile(scene, visualStyle) {
  const duration = Math.max(3, Math.min(8, Number(scene.durationSeconds) || 8));
  const styleText = [visualStyle && visualStyle.name, visualStyle && visualStyle.family, visualStyle && visualStyle.prompt].filter(Boolean).join(' ').toLowerCase();
  const narration = String(scene.narration || '').toLowerCase();
  let styleMotion = 'gerak sinematik natural yang lembut, stabil, dan sesuai medium visual';
  if (['watercolor','cat air','painter','oil paint','lukisan'].some(x => styleText.includes(x))) styleMotion = 'gerak painterly halus; tekstur dan cahaya bergerak lembut tanpa mengubah bentuk ilustrasi';
  else if (['clay','plastisin','stop-motion','toy','mainan','balok'].some(x => styleText.includes(x))) styleMotion = 'animasi stop-motion bertahap dengan gerak kecil; pertahankan bentuk dan material karakter';
  else if (['pixel','8-bit','retro game'].some(x => styleText.includes(x))) styleMotion = 'animasi pixel-art terbatas; pertahankan grid, palet, dan bentuk pixel';
  else if (['paper','kolase','cut-out','origami'].some(x => styleText.includes(x))) styleMotion = 'gerak stop-motion lapisan kertas; elemen bergeser sedikit dengan bayangan konsisten';
  else if (['silhouette','siluet','shadow'].some(x => styleText.includes(x))) styleMotion = 'gerak siluet dan kamera dramatis; pertahankan kontur siluet';
  else if (['3d','cgi','render','isometric','miniatur'].some(x => styleText.includes(x))) styleMotion = 'gerak 3D halus dengan parallax kedalaman dan tanpa deformasi karakter';
  else if (['anime','manga','manhwa','komik'].some(x => styleText.includes(x))) styleMotion = 'gerak ilustrasi anime/komik terkontrol; gerak kecil rambut, pakaian, gestur, dan latar jika relevan';
  else if (['photo','fotografi','realistic','realistis','dokumenter','film'].some(x => styleText.includes(x))) styleMotion = 'gerak kamera dan lingkungan realistis seperti footage dokumenter';
  else if (['stickman','doodle','flat','infografis'].some(x => styleText.includes(x))) styleMotion = 'gerak grafis sederhana dan terbaca; hindari perubahan desain';
  const cameras = ['slow push-in perlahan menuju fokus utama','slow pan horizontal mengikuti fokus adegan','subtle dolly-out untuk memperlihatkan konteks','slow tilt dari detail objek menuju fokus','gentle parallax antara foreground dan background'];
  const camera = cameras[(Math.max(1, Number(scene.sceneNumber) || 1) - 1) % cameras.length];
  let environment = 'beri satu gerak lingkungan kecil yang sudah didukung latar, seperti cahaya lembut, bayangan bergeser, debu, atau dedaunan; jangan menambah elemen baru';
  if (['hujan','gerimis','badai'].some(x => narration.includes(x))) environment = 'jika hujan terlihat atau disebut, tetes hujan bergerak alami dan pantulan air bergetar halus';
  else if (['angin','bertiup','daun','pohon'].some(x => narration.includes(x))) environment = 'jika sesuai latar, daun dan kain bergerak pelan tertiup angin';
  else if (['sungai','air','laut','ombak','danau'].some(x => narration.includes(x))) environment = 'jika air ada dalam adegan, permukaan air dan pantulannya bergerak lembut';
  else if (['asap','api','lilin','lampu'].some(x => narration.includes(x))) environment = 'jika sumber cahaya, api, atau asap ada, nyala dan asap bergerak halus';
  let subject = 'jangan memaksa karakter bergerak jika tidak didukung narasi; bila hadir, gunakan gerak mikro kepala, bahu, tangan, atau kain tanpa mengubah identitas dan tanpa detail mata';
  if (['berjalan','melangkah','pergi','berlari'].some(x => narration.includes(x))) subject = 'jika tokoh melakukan perjalanan, tampilkan langkah atau pergeseran tubuh singkat sesuai narasi';
  else if (['mengambil','memegang','meletakkan','membuka','menutup','menunjuk'].some(x => narration.includes(x))) subject = 'jika tindakan objek disebut, gerakkan tangan dan objek hanya sesuai tindakan dalam narasi';
  else if (['menangis','sedih','kecewa','takut','marah','tersenyum','tertawa'].some(x => narration.includes(x))) subject = 'jika emosi disebut, tunjukkan melalui mulut, alis, bahu, tangan, dan bahasa tubuh; area mata tetap polos';
  let pacing = '1 gerak utama yang lambat dan stabil';
  if (duration <= 4) pacing = 'hanya 1 gerak utama yang sangat halus';
  else if (duration < 7) pacing = '1 gerak kamera utama ditambah 1 gerak pendukung yang halus';
  else pacing = '1 gerak kamera utama ditambah maksimal 2 gerak pendukung kecil';
  return { duration_seconds: Number(duration.toFixed(2)), motion_style: styleMotion, camera_motion: camera, environment_motion: environment, character_or_object_motion: subject, motion_pacing: pacing, continuity: 'gerakan dimulai dan berakhir halus; pertahankan komposisi, karakter, pakaian, warna, proporsi, dan properti; tanpa morphing, flicker, atau jitter', safety_lock: 'tidak ada mata atau tanda menyerupai mata; jangan menambah karakter, objek penting, lokasi, atau aksi yang tidak didukung naskah' };
}
function storyboardGetVisualRules() {
  const rules = window.__animacuanStyleLibrary?.globalVisualRules;
  const required = ["noVisibleEyes", "faceRule", "characterSource", "composition", "expression", "storyFidelity", "stylePriority"];
  if (!rules || required.some(key => !rules[key])) {
    throw new Error("Aturan keras visual ANIMACUAN tidak lengkap. Periksa globalVisualRules pada styles.json.");
  }
  return rules;
}

function storyboardCleanStyleDirection(value) {
  return String(value || "")
    .replace(/ANIMACUAN hard rule:[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function storyboardBuildSceneIntent(scene) {
  const narration = String(scene.narration || "").trim();
  return {
    source_narration: narration,
    visual_goal: "Terjemahkan hanya momen inti yang benar-benar dinyatakan atau tersirat langsung oleh narasi ini.",
    subject_and_action: "Identifikasi subjek, tindakan, lokasi, waktu, dan benda penting hanya dari narasi serta Character Guide. Jika tidak disebut, jangan mengarang.",
    emotional_read: "Sampaikan emosi melalui gestur, postur, jarak, benda, pencahayaan, dan komposisi; bukan melalui detail mata.",
    continuity: "Adegan harus terasa sebagai bagian dari cerita dan mempertahankan kesinambungan karakter, properti, serta lokasi yang memang sudah ditetapkan."
  };
}

function storyboardBuildCharacterLock(characterGuide, rules) {
  return {
    source_of_truth: "DETAIL KARAKTER pada tahap Karakter adalah referensi desain tunggal dan tidak boleh ditafsirkan ulang.",
    exact_reference: String(characterGuide || "").trim(),
    identity_lock: rules.characterSource,
    allowed_scene_variation: [
      "pose dan gestur yang didukung narasi",
      "aktivitas yang didukung narasi",
      "ekspresi non-mata",
      "sudut kamera dan framing",
      "pencahayaan dan latar yang didukung narasi"
    ],
    forbidden_changes: [
      "mengganti atau mengarang identitas maupun jumlah karakter",
      "mengubah bentuk wajah, rambut, penutup kepala, pakaian, warna, proporsi, usia visual, atau ciri khas",
      "mengganti desain karakter antar-scene",
      "menambahkan aksesori atau properti pribadi yang tidak ada pada Character Guide"
    ]
  };
}

function storyboardBuildFaceAndExpressionLock(rules) {
  return {
    eye_visibility: "NONE",
    face_surface: "Area mata harus berupa permukaan polos, rata, utuh, dan menyatu dengan material wajah.",
    hard_rule: rules.faceRule,
    expression_method: rules.expression,
    glasses_rule: "Jika Character Guide menetapkan kacamata, tampilkan hanya bingkai solid; area di belakang bingkai tetap kosong tanpa mata atau bentuk menyerupai mata.",
    prohibited_visual_marks: [
      "bola mata, pupil, iris, sklera",
      "kelopak, bulu mata, rongga atau soket mata",
      "garis, titik, lubang, highlight, pantulan, atau bayangan yang terbaca sebagai mata",
      "pola, ornamen, lipatan, atau tekstur yang menyerupai sepasang mata"
    ]
  };
}

function storyboardBuildCompositionRules(rules, sceneIntent) {
  return {
    priority: "Pilih komposisi paling jelas untuk menceritakan momen tanpa memaksa menampilkan wajah atau seluruh tubuh.",
    preferred: [
      "lingkungan dan suasana tempat",
      "benda penting yang disebut narasi",
      "detail tangan saat melakukan tindakan",
      "sudut belakang atau samping",
      "siluet dan bayangan tubuh tanpa detail wajah",
      "potongan tubuh atau close-up objek"
    ],
    full_subject_policy: "Tampilkan seluruh karakter hanya bila diperlukan untuk memahami adegan; area mata tetap polos dan aturan identitas tetap terkunci.",
    hard_rule: rules.composition,
    scene_basis: sceneIntent.visual_goal
  };
}

function storyboardBuildStyleDirection(visualStyle) {
  const family = visualStyle?.family || "Gaya Narasi ANIMACUAN";
  const name = visualStyle?.name || "Gaya visual ANIMACUAN";
  const prompt = storyboardCleanStyleDirection(visualStyle?.prompt || "cinematic narrative illustration");
  return {
    family,
    name,
    art_direction: prompt,
    controls_only: [
      "medium dan teknik rendering",
      "tekstur material dan permukaan",
      "palet warna",
      "pencahayaan dan atmosfer",
      "bahasa komposisi dan kamera",
      "tingkat detail lingkungan"
    ],
    must_not_control: [
      "identitas atau desain karakter",
      "jumlah karakter dan isi cerita",
      "bentuk wajah atau detail area mata",
      "aksi yang tidak didukung narasi",
      "perubahan pakaian, warna, proporsi, atau ciri khas"
    ]
  };
}

function storyboardCompileVisualScene(scene, source, characterGuide, visualStyle) {
  const rules = storyboardGetVisualRules();
  const sceneIntent = storyboardBuildSceneIntent(scene);
  const characterLock = storyboardBuildCharacterLock(characterGuide, rules);
  const faceLock = storyboardBuildFaceAndExpressionLock(rules);
  const composition = storyboardBuildCompositionRules(rules, sceneIntent);
  const style = storyboardBuildStyleDirection(visualStyle);
  const motion = storyboardBuildMotionProfile(scene, visualStyle);

  const sections = [
    "TUGAS: Buat satu frame storyboard vertikal 9:16 untuk satu momen inti scene. Frame harus terbaca jelas, sinematik, dan setia pada sumber.",
    "SUMBER CERITA:\n" + JSON.stringify(sceneIntent, null, 2),
    "REFERENSI KARAKTER TERKUNCI:\n" + JSON.stringify(characterLock, null, 2),
    "ATURAN WAJAH DAN AREA MATA — PRIORITAS MUTLAK:\n" + JSON.stringify(faceLock, null, 2),
    "KOMPOSISI VISUAL:\n" + JSON.stringify(composition, null, 2),
    "ARAHAN GAYA — HANYA UNTUK BAHASA VISUAL:\n" + JSON.stringify(style, null, 2),
    "KESETIAAN CERITA:\n" + rules.storyFidelity,
    "URUTAN PRIORITAS:\n1. " + rules.stylePriority + "\n2. Detail Karakter terkunci.\n3. Narasi dan kontinuitas cerita.\n4. Gaya visual terpilih hanya pada aspek yang diizinkan.\n5. Preferensi komposisi dan kamera.",
    "LARANGAN TAMBAHAN: tanpa teks, subtitle, logo, watermark, panel ganda, kolase, atau elemen dekoratif yang tidak diminta.",
    "ARAHAN GERAK UNTUK TAHAP VIDEO (BUKAN PERUBAHAN DESAIN FRAME):\n" + JSON.stringify(motion, null, 2)
  ];

  return {
    schema: "ANIMACUAN_STORYBOARD_SCENE_V3",
    compiler: {
      name: "ANIMACUAN Visual Rule Compiler",
      version: 3,
      rule_source: "styles.json.globalVisualRules",
      style_is_subordinate: true,
      character_identity_is_locked: true,
      visible_eyes_allowed: false
    },
    episode: source.title,
    scene_number: scene.sceneNumber,
    time_start: storyboardFormatTime(scene.startSeconds),
    time_end: storyboardFormatTime(scene.endSeconds),
    duration_seconds: Number(scene.durationSeconds.toFixed(2)),
    narration: scene.narration,
    scene_intent: sceneIntent,
    character_reference: characterLock,
    face_and_expression_lock: faceLock,
    composition_rules: composition,
    visual_style: style,
    visual_prompt_sections: {
      scene: sceneIntent,
      character: characterLock,
      face: faceLock,
      composition,
      art_direction: style,
      story_fidelity: rules.storyFidelity,
      priority: rules.stylePriority
    },
    visual_prompt: sections.join("\n\n"),
    motion_storytelling: motion,
    motion_prompt: [
      "Buat klip bergerak selama " + motion.duration_seconds + " detik.",
      "Terapkan gerakan sesuai medium gaya terpilih: " + motion.motion_style + ".",
      "Kamera: " + motion.camera_motion + ".",
      "Lingkungan: " + motion.environment_motion + ".",
      "Karakter atau objek: " + motion.character_or_object_motion + ".",
      "Tempo: " + motion.motion_pacing + ".",
      "Kontinuitas: " + motion.continuity + ".",
      "Kunci keselamatan visual: " + motion.safety_lock + ".",
      "Jangan mengubah identitas, wajah, pakaian, warna, proporsi, atau ciri khas karakter selama gerakan."
    ].join(" "),
    camera_direction: "Pilih wide, medium, close-up objek, over-shoulder, atau sudut belakang sesuai kebutuhan narasi. Jangan memilih framing yang membuka detail mata.",
    lighting_and_mood: "Pencahayaan mengikuti art direction gaya, tetapi intensitas dan suasana harus berasal dari emosi, tempat, dan waktu yang didukung narasi.",
    visual_restrictions: [
      rules.faceRule,
      rules.characterSource,
      rules.composition,
      rules.expression,
      rules.storyFidelity,
      "Gaya visual tidak boleh mengubah aturan keras, identitas karakter, atau isi cerita."
    ],
    negative_prompt: [
      "eyes, eyeballs, pupils, iris, sclera, eyelids, eyelashes, eye sockets",
      "eye lines, dots, holes, highlights, reflections, eye-shaped shadows, eye-like marks",
      "eyes behind glasses, visible eyes, facial eye details",
      "redesigned character, changed identity, changed face shape, changed hairstyle",
      "changed head covering, changed clothes, changed colors, changed proportions",
      "extra characters, extra limbs, unsupported actions, unrelated objects or events",
      "text, captions, subtitles, logo, watermark, collage, split panel"
    ].join(", ")
  };
}

function storyboardBuildPromptJson(scene, source, characterGuide, visualStyle) {
  return storyboardCompileVisualScene(scene, source, characterGuide, visualStyle);
}

function storyboardStorageKey(key) {
  return "animacuan_storyboard_v2_" + String(key || "single").replace(/[^a-zA-Z0-9_-]/g, "_");
}
function storyboardOpenImageDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STORYBOARD_IMAGE_DB, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("images")) request.result.createObjectStore("images"); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Penyimpanan gambar tidak dapat dibuka."));
  });
}
async function storyboardSaveImage(key, dataUrl) {
  const db = await storyboardOpenImageDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("images", "readwrite");
    tx.objectStore("images").put(dataUrl, key);
    tx.oncomplete = () => { db.close(); window.dispatchEvent(new CustomEvent("animacuan:storyboard-image-saved", { detail: { key } })); resolve(true); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error("Gambar gagal disimpan.")); };
  });
}
async function storyboardLoadImage(key) {
  if (!key) return "";
  const db = await storyboardOpenImageDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("images", "readonly"), request = tx.objectStore("images").get(key);
    request.onsuccess = () => { const value = request.result || ""; db.close(); resolve(value); };
    request.onerror = () => { db.close(); reject(request.error || new Error("Gambar tidak dapat dibaca.")); };
  });
}
function storyboardImageKey(groupKey, sceneNumber) {
  return String(groupKey) + "__scene_" + String(sceneNumber).padStart(3, "0");
}
function saveStoryboardScenes() {
  try {
    const groups = storyboardEpisodeGroups.length ? storyboardEpisodeGroups : [{ key: storyboardSourceKey, title: "Storyboard", scenes: storyboardScenes }];
    for (const group of groups) localStorage.setItem(storyboardStorageKey(group.key), JSON.stringify({
      version: 2, sourceKey: group.key, title: group.title,
      scenes: group.scenes.map(scene => ({ ...scene, imageDataUrl: undefined }))
    }));
    return true;
  } catch (error) { console.warn("Storyboard tidak dapat disimpan:", error); return false; }
}
function storyboardGetGroupScene(groupIndex, sceneIndex) {
  const group = storyboardEpisodeGroups[groupIndex];
  return group && group.scenes[sceneIndex] ? group.scenes[sceneIndex] : null;
}
function storyboardIsVertical() {
  return document.querySelector('input[name="format"]:checked')?.value !== "16:9";
}
function storyboardReadImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Gambar tidak dapat dibaca."));
    reader.readAsDataURL(file);
  });
}
async function storyboardPublishCanvasGallery(options = {}) {
  const foundIndex = Number.isInteger(options.groupIndex) ? options.groupIndex : storyboardEpisodeGroups.findIndex(group => group.key === storyboardSourceKey);
  const groupIndex = Math.max(0, foundIndex);
  const group = storyboardEpisodeGroups[groupIndex] || { key: storyboardSourceKey, title: "Storyboard", scenes: storyboardScenes };
  const scenes = group.scenes.map(scene => ({
    sceneNumber: scene.sceneNumber,
    narration: scene.narration || "",
    startSeconds: scene.startSeconds,
    endSeconds: scene.endSeconds,
    promptJson: scene.promptJson,
    prompt: storyboardPromptFromJson(scene.promptJson),
    imageKey: scene.imageKey || storyboardImageKey(group.key, scene.sceneNumber),
    groupKey: group.key,
    groupTitle: group.title,
    storageKey: storyboardStorageKey(group.key),
    generated: Boolean(scene.generated),
    statusText: scene.statusText || ""
  }));
  await chrome.storage.local.set({
    animacuan_canvas_pending_scene_v1: {
      version: 2,
      projectTitle: document.querySelector("#pmWorkspaceTitle")?.textContent || "Project ANIMACUAN",
      videoType: "Video Narasi",
      createdAt: new Date().toISOString(),
      scenes,
      activeIndex: Number(options.activeIndex) || 0,
      autoStart: Boolean(options.autoStart),
      queueAll: Boolean(options.queueAll)
    }
  });
}
async function storyboardUploadSceneImage(groupIndex, sceneIndex, file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Pilih gambar PNG, JPG, atau WEBP.");
  const scene = storyboardGetGroupScene(groupIndex, sceneIndex), group = storyboardEpisodeGroups[groupIndex];
  if (!scene || !group) throw new Error("Scene tujuan tidak ditemukan.");
  const imageKey = scene.imageKey || storyboardImageKey(group.key, scene.sceneNumber);
  await storyboardSaveImage(imageKey, await storyboardReadImageFile(file));
  scene.imageKey = imageKey; scene.generated = true;
  scene.statusText = "Gambar manual berhasil diunggah dan menggantikan hasil sebelumnya.";
  saveStoryboardScenes();
  await storyboardPublishCanvasGallery({ groupIndex });
  renderStoryboardScenes();
  setStatus($("#sceneStatus"), "Gambar Scene " + (sceneIndex + 1) + " berhasil diunggah.");
}
async function storyboardCopyScenePrompt(groupIndex, sceneIndex) {
  const editor = document.querySelector('.storyboard-json-editor[data-group-index="' + groupIndex + '"][data-scene-index="' + sceneIndex + '"]');
  const scene = storyboardGetGroupScene(groupIndex, sceneIndex); if (!scene) return;
  try {
    if (editor) scene.promptJson = JSON.parse(editor.value);
    await navigator.clipboard.writeText(storyboardPromptFromJson(scene.promptJson));
    saveStoryboardScenes(); setStatus($("#sceneStatus"), "Prompt Scene " + (sceneIndex + 1) + " berhasil disalin.");
  } catch (error) { setStatus($("#sceneStatus"), "Gagal menyalin prompt: " + error.message); }
}
function renderStoryboardScenes() {
  const host = $("#sceneResults"); if (!host) return;
  const groups = storyboardEpisodeGroups.length ? storyboardEpisodeGroups : (storyboardScenes.length ? [{ key: storyboardSourceKey, title: "Storyboard", scenes: storyboardScenes }] : []);
  if (!groups.length) { host.innerHTML = ""; return; }
  host.innerHTML = groups.map((group, groupIndex) =>
    '<section class="storyboard-episode-group" data-storyboard-episode="' + escapeHTML(group.key) + '">' +
    '<div class="storyboard-episode-heading"><strong>' + escapeHTML(group.title) + '</strong><button type="button" class="secondary" data-render-episode="' + escapeHTML(group.key) + '">RENDER MP4 EPISODE INI</button><button type="button" class="primary" data-generate-episode="' + groupIndex + '"' + (document.documentElement.dataset.storyboardGeneratingEpisode !== undefined ? ' disabled' : '') + '>' + (document.documentElement.dataset.storyboardGeneratingEpisode !== undefined ? 'SEDANG MEMPROSES...' : 'GENERATE OTOMATIS') + '</button></div>' +
    '<div class="storyboard-episode-scenes ' + (storyboardIsVertical() ? 'storyboard-two-scenes-row' : 'storyboard-one-scene-row') + '">' + group.scenes.map((scene, index) => {
      const globalIndex = groupIndex + ":" + index, imageKey = scene.imageKey || storyboardImageKey(group.key, scene.sceneNumber);
      const imageMarkup = '<div class="storyboard-image-placeholder" data-scene-image="' + escapeHTML(imageKey) + '">GAMBAR BELUM DIUNGGAH</div>';
      return '<article class="storyboard-scene-card" data-scene-card="' + globalIndex + '">' +
        '<div class="storyboard-scene-header"><span class="storyboard-scene-number">SCENE ' + String(index + 1).padStart(2, "0") + '</span>' +
        '<span class="storyboard-scene-time">' + storyboardFormatTime(scene.startSeconds) + " — " + storyboardFormatTime(scene.endSeconds) + " · " + scene.durationSeconds.toFixed(1) + ' dtk</span></div>' +
        '<div class="storyboard-narration">' + escapeHTML(scene.narration) + '</div><div class="storyboard-image-frame">' + imageMarkup + '</div>' +
        '<label for="storyboardJson' + groupIndex + '_' + index + '">JSON PROMPT SCENE</label>' +
        '<textarea id="storyboardJson' + groupIndex + '_' + index + '" class="storyboard-json-editor" data-group-index="' + groupIndex + '" data-scene-index="' + index + '" spellcheck="false">' + escapeHTML(JSON.stringify(scene.promptJson, null, 2)) + '</textarea>' +
        '<p class="storyboard-scene-generation-status" data-scene-status="' + globalIndex + '">' + escapeHTML(scene.statusText || "Siap dibuat.") + '</p>' +
        '<input type="file" accept="image/png,image/jpeg,image/webp" hidden data-upload-scene="' + globalIndex + '">' +
        '<div class="storyboard-scene-actions">' +
          '<button type="button" class="primary" data-generate-scene="' + globalIndex + '">' + (scene.generated ? 'GENERATE ULANG' : 'GENERATE') + '</button>' +
          '<button type="button" class="secondary" data-cancel-scene="' + globalIndex + '">BATAL</button>' +
          '<button type="button" class="secondary" data-open-upload="' + globalIndex + '">UPLOAD</button>' +
          '<button type="button" class="secondary" data-copy-scene-prompt="' + globalIndex + '">SALIN</button>' +
        '</div></article>';
    }).join("") + '</div></section>').join("");
  host.querySelectorAll("[data-render-episode]").forEach(button => button.addEventListener("click", () => {
    if (typeof window.ANIMACUAN_RENDER_EPISODE === "function") window.ANIMACUAN_RENDER_EPISODE(button.dataset.renderEpisode, "Episode " + button.dataset.renderEpisode, button);
    else setStatus($("#sceneStatus"), "Renderer MP4 belum siap. Muat ulang ANIMACUAN.");
  }));
  host.querySelectorAll(".storyboard-json-editor").forEach(editor => editor.addEventListener("change", () => {
    try { saveStoryboardSceneJson(Number(editor.dataset.sceneIndex), Number(editor.dataset.groupIndex)); setStatus($("#sceneStatus"), "Perubahan JSON tersimpan otomatis."); }
    catch (error) { setStatus($("#sceneStatus"), "JSON belum valid: " + error.message); }
  }));
  host.querySelectorAll("[data-generate-scene]").forEach(button => button.addEventListener("click", () => {
    const [g, i] = button.dataset.generateScene.split(":").map(Number); generateStoryboardScene(g, i);
  }));
  host.querySelectorAll("[data-cancel-scene]").forEach(button => button.addEventListener("click", () => {
    const [g, i] = button.dataset.cancelScene.split(":").map(Number);
    cancelStoryboardGeneration(g, i);
  }));
  host.querySelectorAll("[data-open-upload]").forEach(button => button.addEventListener("click", () => host.querySelector('[data-upload-scene="' + button.dataset.openUpload + '"]')?.click()));
  host.querySelectorAll("[data-upload-scene]").forEach(input => input.addEventListener("change", async () => {
    const [g, i] = input.dataset.uploadScene.split(":").map(Number);
    try { await storyboardUploadSceneImage(g, i, input.files?.[0]); }
    catch (error) { setStatus($("#sceneStatus"), "Upload gagal: " + error.message); }
    finally { input.value = ""; }
  }));
  host.querySelectorAll("[data-copy-scene-prompt]").forEach(button => button.addEventListener("click", () => {
    const [g, i] = button.dataset.copyScenePrompt.split(":").map(Number); storyboardCopyScenePrompt(g, i);
  }));
  // Tombol episode ditangani satu kali melalui event delegation di #sceneResults.
  storyboardRestoreImages();
}
async function storyboardRestoreImages() {
  const host = $("#sceneResults"); if (!host) return;
  for (const node of host.querySelectorAll("[data-scene-image]")) {
    try {
      const dataUrl = await storyboardLoadImage(node.dataset.sceneImage);
      if (!dataUrl || !node.isConnected) continue;
      const img = document.createElement("img"); img.className = "storyboard-generated-image";
      img.alt = "Hasil gambar storyboard"; img.src = dataUrl; img.dataset.sceneImage = node.dataset.sceneImage; node.replaceWith(img);
    } catch (error) { console.warn(error); }
  }
}
function saveStoryboardSceneJson(index, groupIndex = 0) {
  const editor = document.querySelector('.storyboard-json-editor[data-group-index="' + groupIndex + '"][data-scene-index="' + index + '"]');
  const scene = storyboardGetGroupScene(groupIndex, index);
  if (!editor || !scene) return false;
  const parsed = JSON.parse(editor.value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON harus berupa satu objek scene.");
  scene.promptJson = parsed; saveStoryboardScenes(); return true;
}
async function copyStoryboardSceneJson(index, groupIndex = 0) {
  const editor = document.querySelector('.storyboard-json-editor[data-group-index="' + groupIndex + '"][data-scene-index="' + index + '"]');
  if (!editor) return;
  try { JSON.parse(editor.value); await navigator.clipboard.writeText(editor.value); setStatus($("#sceneStatus"), "JSON scene berhasil disalin."); }
  catch (error) { setStatus($("#sceneStatus"), "Tidak dapat menyalin JSON: " + error.message); }
}
const ANIMACUAN_GEMINI_CANVAS_URL = "https://share.gemini.google/1p05SGetOek8";

function storyboardEngineRequest(action, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ target: "ANIMACUAN_IMAGE_ENGINE", action, ...payload }, response => {
      const error = chrome.runtime.lastError;
      if (error) return reject(new Error(error.message));
      if (!response || response.ok === false) return reject(new Error(response?.message || "Mesin gambar tidak merespons."));
      resolve(response);
    });
  });
}

// Hanya satu tab Canvas Gemini; tidak membuka tab chrome-extension://.../canvas.html.
async function storyboardOpenGeminiCanvasWithWorkspace() {
  return await storyboardEngineRequest("OPEN_GEMINI_IMAGE_CANVAS");
}

async function storyboardOpenCanvasForScenes(groupIndex, sceneIndices, options = {}) {
  const group = storyboardEpisodeGroups[groupIndex];
  if (!group) throw new Error("Project storyboard tidak ditemukan.");
  const selectedScenes = sceneIndices
    .map(sceneIndex => ({ sceneIndex, scene: storyboardGetGroupScene(groupIndex, sceneIndex) }))
    .filter(item => item.scene);
  if (!selectedScenes.length) throw new Error("Tidak ada scene yang dapat disiapkan.");

  const connection = await storyboardOpenGeminiCanvasWithWorkspace();
  if (options.autoStart && !connection.ready) {
    throw new Error(connection.message || "Canvas sudah dibuka, tetapi bridge Image Generator belum siap. Tunggu halaman Canvas selesai dimuat, lalu coba generate lagi.");
  }

  if (options.autoStart) {
    let generatedCount = 0;
    let existingCount = 0;
    for (const { scene } of selectedScenes) {
      const imageKey = scene.imageKey || storyboardImageKey(group.key, scene.sceneNumber);
      let existingImage = "";
      if (!options.regenerateExisting) {
        try {
          existingImage = await storyboardLoadImage(imageKey);
        } catch (error) {
          console.warn("Gambar storyboard gagal diperiksa; scene akan dibuat ulang:", imageKey, error);
        }
      }
      // Jangan percaya generated=true sendirian. Hanya gambar yang benar-benar
      // ditemukan di IndexedDB yang boleh dilewati.
      if (!options.regenerateExisting && existingImage && String(existingImage).startsWith("data:image/")) {
        scene.imageKey = imageKey;
        scene.generated = true;
        scene.statusText = "Gambar tersedia dan tersimpan di perangkat.";
        existingCount++;
        continue;
      }
      scene.imageKey = imageKey;
      scene.generated = false;
      scene.statusText = "Gambar belum tersedia. Menyiapkan pembuatan ulang...";
      saveStoryboardScenes();
      renderStoryboardScenes();
      setStatus($("#sceneStatus"), "Mengirim prompt Scene " + scene.sceneNumber + " ke Canvas...");
      try {
        const ratio = storyboardIsVertical() ? "9:16" : "16:9";
        const result = await storyboardEngineRequest("GENERATE_STORYBOARD_IMAGE", {
          prompt: storyboardPromptFromJson(scene.promptJson),
          sceneNumber: scene.sceneNumber,
          ratio
        });
        if (!result.dataUrl || !String(result.dataUrl).startsWith("data:image/")) {
          throw new Error("Canvas tidak mengembalikan file gambar yang valid.");
        }
        await storyboardSaveImage(imageKey, result.dataUrl);
        // Verifikasi ulang setelah penyimpanan agar status tidak menyatakan
        // berhasil bila IndexedDB gagal menyimpan gambar.
        const savedImage = await storyboardLoadImage(imageKey);
        if (!savedImage || !String(savedImage).startsWith("data:image/")) {
          throw new Error("Gambar diterima tetapi tidak ditemukan setelah disimpan ke penyimpanan lokal.");
        }
        scene.imageKey = imageKey;
        scene.generated = true;
        scene.statusText = "Gambar berhasil dibuat dan diverifikasi tersimpan.";
        generatedCount++;
        saveStoryboardScenes();
        renderStoryboardScenes();
        setStatus($("#sceneStatus"), "Gambar Scene " + scene.sceneNumber + " berhasil dibuat (" + generatedCount + "/" + selectedScenes.length + ").");
      } catch (error) {
        scene.generated = false;
        scene.statusText = "Generate gagal: " + (error.message || String(error));
        saveStoryboardScenes();
        renderStoryboardScenes();
        setStatus($("#sceneStatus"), "Scene " + scene.sceneNumber + " gagal: " + (error.message || String(error)));
        throw error;
      }
    }
    return { generated: generatedCount, existing: existingCount, total: selectedScenes.length };
  } else {
    setStatus($("#sceneStatus"), "Canvas ANIMACUAN siap. Pilih Generate pada scene untuk membuat gambar.");
    return { generated: 0, existing: 0, total: selectedScenes.length };
  }
}
function storyboardPromptFromJson(json) {
  const composition = storyboardIsVertical() ? "vertikal 9:16" : "horizontal 16:9";
  return "Buat SATU gambar storyboard berdasarkan JSON scene berikut. Ikuti detail karakter dan aturan visual secara ketat. Jangan menambahkan teks, subtitle, watermark, panel, kolase, atau gambar tambahan. Komposisi " + composition + ". Hasil berupa satu frame sinematik.\\n\\nJSON SCENE:\\n" + JSON.stringify(json, null, 2);
}
async function storyboardGenerateOne(groupIndex, sceneIndex) {
  return await storyboardOpenCanvasForScenes(groupIndex, [sceneIndex]);
}
async function generateStoryboardScene(groupIndex, sceneIndex) {
  try {
    const scene = storyboardGetGroupScene(groupIndex, sceneIndex);
    if (!scene) throw new Error("Scene tidak ditemukan.");
    storyboardCanvasCancel = false;
    saveStoryboardSceneJson(sceneIndex, groupIndex);
    await storyboardOpenCanvasForScenes(groupIndex, [sceneIndex], { autoStart: true, queueAll: false, regenerateExisting: true });
    setStatus($("#sceneStatus"), "Gambar Scene " + (sceneIndex + 1) + " berhasil dibuat dan disimpan.");
  } catch (error) {
    setStatus($("#sceneStatus"), "Generate scene gagal disiapkan: " + error.message);
  }
}
async function generateStoryboardEpisode(groupIndex) {
  const group = storyboardEpisodeGroups[groupIndex];
  if (!group) {
    setStatus($("#sceneStatus"), "Generate otomatis tidak dapat dimulai: data episode tidak ditemukan.");
    return;
  }
  storyboardCanvasCancel = false;
  setStatus($("#sceneStatus"), "Tombol GENERATE OTOMATIS diterima. Menyiapkan " + group.scenes.length + " scene...");
  try {
    const result = await storyboardOpenCanvasForScenes(groupIndex, group.scenes.map((_, index) => index), { autoStart: true, queueAll: true });
    setStatus($("#sceneStatus"), "Selesai. " + result.generated + " gambar baru dibuat, " + result.existing + " gambar yang sudah tersedia dipertahankan dari total " + result.total + " scene.");
  } catch (error) {
    setStatus($("#sceneStatus"), "Generate otomatis gagal: " + error.message);
  }
}
async function cancelStoryboardGeneration(groupIndex = 0, sceneIndex = 0) {
  storyboardCanvasCancel = true;
  const scene = storyboardGetGroupScene(groupIndex, sceneIndex);
  if (scene) {
    scene.statusText = "Permintaan pembatalan dikirim ke Canvas ANIMACUAN.";
    saveStoryboardScenes();
  }
  try {
    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ target: "ANIMACUAN_IMAGE_ENGINE", action: "CANCEL_STORYBOARD_IMAGE" }, result => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result || {});
      });
    });
    setStatus($("#sceneStatus"), response.message || "Permintaan batal dikirim ke Canvas.");
  } catch (error) {
    setStatus($("#sceneStatus"), "Gagal mengirim perintah batal: " + error.message);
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
    const vo = getVoiceOverSource(), characterGuide = getCharacterGuide();
    if (!characterGuide) throw new Error("DETAIL KARAKTER masih kosong. Lengkapi tahap Karakter terlebih dahulu.");
    if (button) { button.disabled = true; button.dataset.originalText = button.textContent; button.textContent = "MENGANALISIS VO..."; }
    const targetWords = Math.max(8, Math.round(135 * (Number($("#sceneTargetSeconds")?.value) || 8) / 60));
    const visualStyle = selectedStoryboardVisualStyle();
    const sources = vo.type === "serial" ? vo.episodes.map((episode, index) => {
      const key = storyboardEpisodeKey(episode, index), audioItem = seriesVoiceAudioResults.get(key);
      return { type: "serial", key, title: "EPISODE " + (episode.episode || index + 1) + " — " + (episode.title || "Tanpa judul"),
        script: (audioItem && audioItem.script) || episode.script || "", audioBlob: audioItem?.blob || null, audioUrl: audioItem?.url || "" };
    }) : [getStoryboardCurrentSource()];
    if (!sources.length) throw new Error("Episode serial belum tersedia.");
    const groups = []; let totalWordsAll = 0, totalScenes = 0;
    for (const source of sources) {
      const script = String(source.script || "").trim();
      if (!script) throw new Error(source.title + ": naskah kosong.");
      const chunks = storyboardSplitText(script, targetWords);
      if (!chunks.length) throw new Error(source.title + ": tidak menghasilkan scene.");
      let audioDuration = 0;
      if (source.audioBlob || source.audioUrl) {
        const audio = document.createElement("audio"), url = source.audioUrl || URL.createObjectURL(source.audioBlob);
        audio.src = url;
        audioDuration = await new Promise(resolve => {
          let done = false; const finish = value => { if (done) return; done = true; resolve(value || 0); };
          audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) ? audio.duration : 0);
          audio.onerror = () => finish(0); setTimeout(() => finish(0), 3500);
        });
        if (!source.audioUrl) URL.revokeObjectURL(url);
      }
      const totalWords = chunks.reduce((sum, item) => sum + item.words, 0);
      const totalDuration = audioDuration > 0 ? audioDuration : totalWords / 135 * 60;
      let cursor = 0;
      const scenes = chunks.map((chunk, index) => {
        const duration = index === chunks.length - 1 ? Math.max(0.5, totalDuration - cursor) : totalDuration * chunk.words / Math.max(1, totalWords);
        const scene = { sceneNumber: index + 1, narration: chunk.text, words: chunk.words, startSeconds: cursor, endSeconds: cursor + duration, durationSeconds: duration };
        cursor += duration; scene.promptJson = storyboardBuildPromptJson(scene, source, characterGuide, visualStyle);
        scene.imageKey = storyboardImageKey(source.key, scene.sceneNumber); return scene;
      });
      try {
        const old = JSON.parse(localStorage.getItem(storyboardStorageKey(source.key)) || "null");
        for (const scene of scenes) {
          const previous = old?.scenes?.find(item => item.sceneNumber === scene.sceneNumber && item.narration === scene.narration);
          if (previous) { scene.promptJson = previous.promptJson || scene.promptJson; scene.generated = previous.generated || false; scene.statusText = previous.statusText || ""; scene.imageKey = previous.imageKey || scene.imageKey; }
        }
      } catch {}
      groups.push({ key: source.key, title: source.title, scenes }); totalWordsAll += totalWords; totalScenes += scenes.length;
    }
    storyboardEpisodeGroups = groups; storyboardScenes = groups[0]?.scenes || []; storyboardSourceKey = groups[0]?.key || "single";
    saveStoryboardScenes(); renderStoryboardScenes();
    const metrics = $("#sceneMetrics");
    if (metrics) { metrics.hidden = false; metrics.innerHTML =
      '<div class="storyboard-metric"><strong>' + totalScenes + '</strong><span>TOTAL SCENE</span></div>' +
      '<div class="storyboard-metric"><strong>' + totalWordsAll.toLocaleString("id-ID") + '</strong><span>KATA NARASI</span></div>' +
      '<div class="storyboard-metric"><strong>' + groups.length + '</strong><span>EPISODE</span></div>'; }
    setStatus($("#sceneStatus"), "Storyboard selesai disusun untuk " + groups.length + " episode. Setiap episode memiliki editor JSON dan antrean generate sendiri melalui Canvas.");
  } catch (error) { setStatus($("#sceneStatus"), "Storyboard belum dapat dibuat: " + error.message); }
  finally { if (button) { button.disabled = false; button.textContent = button.dataset.originalText || "ANALISIS VO & SUSUN SCENE"; } }
}

async function loadStoryboardSavedGroups() {
  try {
    let vo = null;
    try {
      vo = getVoiceOverSource();
    } catch (error) {
      // Saat aplikasi baru dibuka, naskah mungkin belum dibuat/dimuat.
      // Kondisi ini normal; tetap coba pulihkan storyboard video tunggal.
      if (!String(error?.message || error).includes("Naskah belum tersedia")) throw error;
      vo = { type: "single", episodes: [] };
    }
    const sources = vo.type === "serial"
      ? vo.episodes.map((episode, index) => ({ key: storyboardEpisodeKey(episode, index), title: "EPISODE " + (episode.episode || index + 1) + " — " + (episode.title || "Tanpa judul") }))
      : [{ key: "single", title: "VIDEO NARASI" }];
    const groups = [];
    for (const source of sources) {
      try {
        const saved = JSON.parse(localStorage.getItem(storyboardStorageKey(source.key)) || "null");
        if (saved && Array.isArray(saved.scenes) && saved.scenes.length) {
          groups.push({ key: source.key, title: saved.title || source.title, scenes: saved.scenes });
        }
      } catch (error) { console.warn("Data storyboard episode tidak dapat dibaca:", error); }
    }
    storyboardEpisodeGroups = groups;
    storyboardScenes = groups[0]?.scenes || [];
    storyboardSourceKey = groups[0]?.key || "single";
    if (groups.length) renderStoryboardScenes();
  } catch (error) { console.warn("Storyboard tersimpan belum dapat dimuat:", error); }
}

function setStoryboardMode(mode) {
  const narration = mode === "narration";
  window.__ANIMACUAN_VIDEO_MODE = narration ? "narration" : "animation";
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

  // Beri tahu Project Manager setiap kali alur produksi dipilih atau dipulihkan.
  // Metadata project mengikuti mode storyboard yang benar-benar aktif.
  window.dispatchEvent(new CustomEvent("animacuan:video-mode-changed", {
    detail: {
      mode: narration ? "narration" : "animation",
      videoType: narration ? "Video Narasi" : "Video Animasi"
    }
  }));
}

function selectedStoryboardVisualStyle() {
  const selected = window.__animacuanSelectedNarrationStyle;
  if (selected) {
    return {
      family: selected.family || "Gaya Narasi",
      name: selected.name || "Gaya visual ANIMACUAN",
      prompt: selected.prompt || "cinematic narrative illustration, vertical 9:16, no text, no watermark"
    };
  }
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
  // Tangkap klik tombol episode pada level document (capture), sehingga tidak
  // bergantung pada elemen #sceneResults yang dapat dirender ulang.
  if (document.documentElement.dataset.episodeGenerateCaptureBound !== "true") {
    document.documentElement.dataset.episodeGenerateCaptureBound = "true";
    document.addEventListener("click", event => {
      const target = event.target instanceof Element ? event.target : event.target?.parentElement;
      const button = target?.closest("[data-generate-episode]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      const groupIndex = Number(button.dataset.generateEpisode);
      if (!Number.isInteger(groupIndex) || groupIndex < 0) {
        setStatus($("#sceneStatus"), "Nomor episode untuk generate otomatis tidak valid.");
        return;
      }
      // Hanya satu antrean Canvas boleh berjalan pada satu waktu.
      if (document.documentElement.dataset.storyboardGeneratingEpisode !== undefined) return;
      document.documentElement.dataset.storyboardGeneratingEpisode = String(groupIndex);
      document.querySelectorAll("[data-generate-episode]").forEach(item => {
        item.disabled = true;
        item.textContent = "SEDANG MEMPROSES...";
      });
      setStatus($("#sceneStatus"), "Klik GENERATE OTOMATIS diterima. Menyiapkan antrean episode...");
      generateStoryboardEpisode(groupIndex).finally(() => {
        delete document.documentElement.dataset.storyboardGeneratingEpisode;
        document.querySelectorAll("[data-generate-episode]").forEach(item => {
          item.disabled = false;
          item.textContent = "GENERATE OTOMATIS";
        });
      });
    }, true);
  }
  $("#goToNarrationStyleButton")?.addEventListener("click", () => $("#narrationStyleGallery")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  $("#videoNarrasiButton")?.addEventListener("click", () => setStoryboardMode("narration"));
  $("#videoAnimasiButton")?.addEventListener("click", () => setStoryboardMode("animation"));
  $("#analyzeNarrationScenesButton")?.addEventListener("click", analyzeNarrationScenes);
  function storyboardSetCanvasConnection(state, message) {
    const button = $("#openAnimacuanCanvasButton");
    const dot = $("#canvasConnectionDot");
    const label = $("#canvasConnectionText");
    const details = $("#canvasConnectionDetails");
    if (dot) dot.className = "canvas-connection-dot " + state;
    if (label) label.textContent = message;
    if (details) {
      details.textContent = message;
      details.style.borderColor = state === "connected" ? "rgba(34,197,94,.45)" : state === "connecting" ? "rgba(245,158,11,.45)" : "rgba(239,68,68,.35)";
      details.style.color = state === "connected" ? "#bbf7d0" : state === "connecting" ? "#fde68a" : "#fecaca";
    }
    if (button) {
      button.classList.toggle("is-connected", state === "connected");
      button.classList.toggle("is-connecting", state === "connecting");
      button.setAttribute("aria-label", "Buka Canvas ANIMACUAN — " + message);
    }
  }
  function storyboardCheckCanvasConnection() {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ target: "ANIMACUAN_IMAGE_ENGINE", action: "CHECK_GEMINI_IMAGE_SESSION" }, response => {
        const error = chrome.runtime.lastError;
        if (error) return reject(new Error(error.message));
        if (!response || response.ok === false) return reject(new Error(response?.message || "Canvas belum terhubung."));
        resolve(response);
      });
    });
  }
  storyboardSetCanvasConnection("disconnected", "Belum terhubung");
  $("#openAnimacuanCanvasButton")?.addEventListener("click", async () => {
    const button = $("#openAnimacuanCanvasButton");
    try {
      if (button) button.disabled = true;
      storyboardSetCanvasConnection("connecting", "Menghubungkan...");
      const status = await storyboardOpenGeminiCanvasWithWorkspace();
      if (status.ready) {
        storyboardSetCanvasConnection("connected", "Canvas terhubung");
        setStatus($("#sceneStatus"), "Canvas ANIMACUAN siap menerima prompt dan membuat gambar.");
      } else {
        // OPEN_GEMINI_IMAGE_CANVAS hanya memastikan tab dibuka.
        // Bridge belum siap bukan kegagalan membuka Canvas.
        storyboardSetCanvasConnection("disconnected", "Canvas terbuka — menunggu aplikasi");
        setStatus($("#sceneStatus"), status.message || "Tab Gemini Canvas sudah dibuka. Tunggu aplikasi ANIMACUAN Image Generator selesai dimuat sebelum membuat gambar.");
      }
    } catch (error) {
      const detail = error.message || String(error);
      storyboardSetCanvasConnection("disconnected", "Gagal: " + detail);
      setStatus($("#sceneStatus"), "Koneksi Canvas gagal: " + detail);
    } finally {
      if (button) button.disabled = false;
    }
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.target !== "ANIMACUAN_STORYBOARD_UI") return false;
    if (message.action === "IMAGE_READY") {
      const groupIndex = storyboardEpisodeGroups.findIndex(group => group.key === message.groupKey);
      if (groupIndex >= 0) {
        const scene = storyboardGetGroupScene(groupIndex, Number(message.sceneIndex));
        if (scene) {
          scene.imageKey = message.imageKey || scene.imageKey;
          scene.generated = true;
          scene.statusText = "Gambar berhasil dibuat.";
          saveStoryboardScenes();
          renderStoryboardScenes();
        }
      }
    } else if (message.action === "IMAGE_STATUS") {
      const groupIndex = storyboardEpisodeGroups.findIndex(group => group.key === message.groupKey);
      if (groupIndex >= 0) {
        const scene = storyboardGetGroupScene(groupIndex, Number(message.sceneIndex));
        if (scene) {
          scene.statusText = String(message.statusText || "Sedang membuat gambar...");
          setStatus($("#sceneStatus"), "Scene " + (Number(message.sceneIndex) + 1) + ": " + scene.statusText);
        }
      }
    }
    return false;
  });
  document.querySelectorAll('input[name="format"]').forEach(input => input.addEventListener("change", renderStoryboardScenes));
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
  window.addEventListener("storage", event => {
    if (event.key && event.key.startsWith("animacuan_storyboard_v2_")) {
      loadStoryboardSavedGroups();
      setStatus($("#sceneStatus"), "Gambar dari Canvas ANIMACUAN berhasil disinkronkan ke storyboard.");
    }
  });
  updateStoryboardSourceUI();
  loadStoryboardSavedGroups();
  setStoryboardMode("narration");
}
