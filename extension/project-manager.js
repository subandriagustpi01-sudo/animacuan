(() => {
  'use strict';

  const API_BASE = 'http://127.0.0.1:8765';
  const ACTIVE_KEY = 'animacuan_active_project_id';
  const OPEN_AFTER_RELOAD_KEY = 'animacuan_project_open_after_reload';
  const DAY_MS = 24 * 60 * 60 * 1000;

  let activeProject = null;
  let saving = false;
  let saveQueued = false;
  let restoring = false;
  let saveTimer = null;
  let stageScrollTimer = null;
  let observer = null;
  let lastSaveError = '';
  const uploadedAssetFingerprints = new Map();

  const $pm = (selector, root = document) => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  async function api(path, options = {}) {
    const response = await fetch(API_BASE + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('Respons Local Engine tidak dapat dibaca.'); }
    if (!response.ok || data?.ok === false) throw new Error(data?.message || 'Permintaan Project Manager gagal.');
    return data;
  }

  function addStyles() {
    if ($pm('#projectManagerStyles')) return;
    const style = document.createElement('style');
    style.id = 'projectManagerStyles';
    style.textContent = `
      #projectHome{padding:18px 14px 36px;color:#edf3fb;min-height:70vh}
      #projectHome .pm-hero{padding:20px 16px;border:1px solid #405675;border-radius:16px;background:linear-gradient(145deg,#1c3150,#101d31);margin:12px 0 18px}
      #projectHome h1{font-size:21px;margin:0 0 7px;color:#f2d28e;letter-spacing:.4px}
      #projectHome h2{font-size:15px;margin:20px 0 10px;color:#f2d28e}
      #projectHome p{font-size:12px;line-height:1.55;color:#bdcadd;margin:4px 0}
      #projectHome .pm-actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px}
      #projectHome button,#projectWorkspaceBar button{border:1px solid #627b9c;border-radius:9px;padding:11px 12px;font-weight:800;cursor:pointer;background:#253d5e;color:#f4f7fc}
      #projectHome button.pm-primary{background:#d5ad61;color:#182338;border-color:#e3c27e}
      #projectHome .pm-card{border:1px solid #3b526f;background:#172941;border-radius:12px;padding:12px;margin:9px 0}
      #projectHome .pm-card-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
      #projectHome .pm-title{display:inline-block;max-width:100%;font-size:14px;font-weight:900;color:#172338;background:linear-gradient(135deg,#f4d58f,#d5ad61);border:1px solid #f8dfaa;border-radius:8px;padding:7px 10px;overflow-wrap:anywhere;box-shadow:0 2px 8px rgba(0,0,0,.18)}
      #pmHistoryProjects .pm-title{text-transform:uppercase}
      #projectHome .pm-type{display:inline-block;margin-top:6px;padding:3px 7px;border-radius:5px;background:#344c6c;color:#f3d69a;font-size:10px;font-weight:900;letter-spacing:.35px}
      #projectHome .pm-meta{font-size:11px;color:#aebed2;margin-top:7px}
      #projectHome .pm-card-actions{display:flex;gap:7px;margin-top:10px}
      #projectHome .pm-card-actions button{padding:7px 10px;font-size:11px}
      #projectHome .pm-card-actions .pm-delete{background:#482b35;border-color:#80505d}
      #projectHome .pm-warning{color:#ffd28a!important;background:#4b3b25;border-radius:7px;padding:7px;margin-top:8px}
      #projectHome .pm-empty{padding:16px;text-align:center;border:1px dashed #526984;border-radius:10px;color:#aebed2;font-size:12px}
      #projectHome .pm-form{margin-top:14px;padding:14px;border:1px solid #536a89;border-radius:12px;background:#172941}
      #projectHome .pm-form label{display:block;font-size:11px;font-weight:800;margin:10px 0 5px;color:#dce5f0}
      #projectHome .pm-form input,#projectHome .pm-form select{box-sizing:border-box;width:100%;padding:10px;border-radius:8px;border:1px solid #526986;background:#0f1d30;color:#f5f7fb}
      #projectHome .pm-form-actions{display:flex;gap:8px;margin-top:12px}
      #projectHome .pm-form-actions button{flex:1}
      #projectWorkspaceBar{position:sticky;top:0;z-index:1000;display:flex;align-items:center;gap:8px;padding:9px 10px;margin:0 -10px 12px;background:#0d192a;border-bottom:1px solid #3c526e}
      #projectWorkspaceBar .pm-workspace-title{min-width:0;flex:1;font-size:12px;font-weight:800;color:#f3d69a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #projectWorkspaceBar button{padding:7px 9px;font-size:10px;white-space:nowrap}
      #projectWorkspaceBar .pm-save-state{font-size:10px;color:#9eb2c9;white-space:nowrap}
      @media(max-width:360px){#projectHome .pm-actions{grid-template-columns:1fr}#projectWorkspaceBar{flex-wrap:wrap}}
    `;
    document.head.appendChild(style);
  }

  function buildHome() {
    if ($pm('#projectHome')) return;
    const home = document.createElement('section');
    home.id = 'projectHome';
    home.innerHTML = `
      <div class="pm-hero">
        <h1>PROJECT MANAGER</h1>
        <p>Semua pekerjaan ANIMACUAN tersimpan di komputer ini. Buka kembali project tanpa mengulang hasil AI yang sudah dibuat.</p>
        <div class="pm-actions">
          <button class="pm-primary" id="pmNewProject" type="button">＋ PROJECT BARU</button>
          <button id="pmShowHistory" type="button">▤ RIWAYAT PROJECT</button>
        </div>
      </div>
      <section id="pmRecentSection">
        <h2>TERAKHIR DIKERJAKAN</h2>
        <div id="pmRecentProject"></div>
      </section>
      <section id="pmHistorySection" hidden>
        <h2>RIWAYAT PROJECT</h2>
        <div id="pmHistoryProjects"></div>
      </section>
      <p id="pmHomeStatus" aria-live="polite"></p>
    `;
    const main = $pm('#workspaceMain') || document.querySelector('main');
    main?.parentNode?.insertBefore(home, main);
    if (main) main.hidden = true;
    $pm('#pmNewProject', home).addEventListener('click', createNewProject);
    $pm('#pmShowHistory', home).addEventListener('click', () => {
      const history = $pm('#pmHistorySection');
      history.hidden = !history.hidden;
      if (!history.hidden) history.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function showStatus(message, isError = false) {
    const el = $pm('#pmHomeStatus') || $pm('#pmSaveState');
    if (el) {
      el.textContent = message;
      el.style.color = isError ? '#ffb0b0' : '#a9c5e4';
    }
  }

  async function createNewProject() {
    const button = $pm('#pmNewProject');
    if (!button || button.disabled) return;
    button.disabled = true;
    button.textContent = 'MENYIAPKAN...';
    try {
      const result = await api('/projects', {
        method: 'POST',
        body: JSON.stringify({ title: 'Project Baru', videoType: 'Belum dipilih' })
      });
      localStorage.removeItem(OPEN_AFTER_RELOAD_KEY);
      await openProject(result.project.id, { startAtTop: true });
      if (activeProject?.id !== result.project.id) {
        throw new Error('Project sudah dibuat, tetapi halaman utama gagal dibuka. Silakan coba dari Riwayat Project.');
      }
    } catch (error) {
      showStatus('Project gagal dibuka: ' + error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = '＋ PROJECT BARU';
    }
  }

  function formatDate(value) {
    if (!value) return 'Belum ada aktivitas';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Tanggal tidak diketahui';
    return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function isOlderThan30Days(project) {
    const date = new Date(project.updatedAt || project.createdAt).getTime();
    return Number.isFinite(date) && Date.now() - date > 30 * DAY_MS;
  }

  function projectCard(project, compact = false) {
    const oldWarning = isOlderThan30Days(project)
      ? '<p class="pm-warning">⚠ Project ini sudah lebih dari 30 hari tidak diperbarui. Project tetap disimpan dan tidak dihapus otomatis.</p>' : '';
    return `
      <article class="pm-card" data-project-id="${esc(project.id)}">
        <div class="pm-card-top">
          <div>
            <div class="pm-title">${esc(project.title || 'Tanpa Judul')}</div>
            ${project.videoType && !['Belum dipilih','BELUM DIPILIH',''].includes(String(project.videoType).trim()) ? `<span class="pm-type">${esc(String(project.videoType).toUpperCase())}</span>` : ''}
            <div class="pm-meta">${project.status === 'completed' ? 'Selesai' : 'Belum selesai'} · Terakhir dibuka: ${esc(formatDate(project.lastOpenedAt || project.updatedAt))}</div>
          </div>
        </div>
        ${oldWarning}
        <div class="pm-card-actions">
          <button type="button" data-open-project="${esc(project.id)}">${compact ? 'BUKA' : 'LANJUTKAN'}</button>
          <button class="pm-delete" type="button" data-delete-project="${esc(project.id)}">HAPUS</button>
        </div>
      </article>
    `;
  }

  async function refreshHome() {
    try {
      const result = await api('/projects');
      const projects = Array.isArray(result.projects) ? result.projects : [];
      const recent = [...projects].sort((a, b) =>
        new Date(b.updatedAt || b.lastOpenedAt || 0) - new Date(a.updatedAt || a.lastOpenedAt || 0)
      )[0];
      $pm('#pmRecentProject').innerHTML = recent ? projectCard(recent, true) : '<div class="pm-empty">Belum ada project. Klik PROJECT BARU untuk memulai.</div>';
      $pm('#pmHistoryProjects').innerHTML = projects.length
        ? projects.map(project => projectCard(project)).join('')
        : '<div class="pm-empty">Riwayat project masih kosong.</div>';
      bindProjectCardActions();
      showStatus(`${projects.length} project tersimpan di E:\\ANIMACUAN\\projects.`);
    } catch (error) {
      $pm('#pmRecentProject').innerHTML = '<div class="pm-empty">Local Engine belum terhubung. Jalankan server ANIMACUAN terlebih dahulu.</div>';
      $pm('#pmHistoryProjects').innerHTML = '';
      showStatus('Project Manager belum dapat membaca folder project: ' + error.message, true);
    }
  }

  function bindProjectCardActions() {
    document.querySelectorAll('[data-open-project]').forEach(button => {
      button.addEventListener('click', () => openProject(button.dataset.openProject));
    });
    document.querySelectorAll('[data-delete-project]').forEach(button => {
      button.addEventListener('click', async () => {
        const id = button.dataset.deleteProject;
        const card = button.closest('.pm-card');
        const title = card?.querySelector('.pm-title')?.textContent || 'project ini';
        if (!confirm(`Hapus "${title}" beserta seluruh data dan asset-nya secara permanen? Tindakan ini tidak dapat dibatalkan.`)) return;
        button.disabled = true;
        try {
          await api('/projects/' + encodeURIComponent(id), { method: 'DELETE' });
          if (activeProject?.id === id) activeProject = null;
          await refreshHome();
        } catch (error) {
          showStatus('Project gagal dihapus: ' + error.message, true);
          button.disabled = false;
        }
      });
    });
  }

  function buildWorkspaceBar() {
    if ($pm('#projectWorkspaceBar')) return;
    const bar = document.createElement('div');
    bar.id = 'projectWorkspaceBar';
    bar.innerHTML = `
      <div class="pm-workspace-actions">
        <button id="pmBackToTop" type="button">↑ KEMBALI KE ATAS</button>
        <button id="pmBackHome" type="button">← BERANDA</button>
        <button id="pmMarkComplete" type="button">TANDAI SELESAI</button>
      </div>
      <div class="pm-workspace-meta">
        <div class="pm-workspace-title" id="pmWorkspaceTitle">Project</div>
        <span class="pm-save-state" id="pmSaveState">Tersimpan</span>
      </div>
    `;
    const main = $pm('#workspaceMain') || document.querySelector('main');
    main?.insertBefore(bar, main.firstChild);
    $pm('#pmBackHome').addEventListener('click', async () => {
      await saveNow();
      activeProject = null;
      localStorage.removeItem(ACTIVE_KEY);
      showHome();
    });
    $pm('#pmMarkComplete').addEventListener('click', async () => {
      if (!activeProject) return;
      activeProject.status = activeProject.status === 'completed' ? 'in_progress' : 'completed';
      await saveNow();
      updateWorkspaceBar();
    });
    $pm('#pmBackToTop').addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function updateWorkspaceBar() {
    if (!activeProject) return;
    $pm('#pmWorkspaceTitle').textContent = activeProject.title + ' · ' + activeProject.videoType;
    $pm('#pmMarkComplete').textContent = activeProject.status === 'completed' ? 'TANDAI BELUM SELESAI' : 'TANDAI SELESAI';
  }

  function showHome() {
    const main = $pm('#workspaceMain') || document.querySelector('main');
    if (main) main.hidden = true;
    $pm('#projectHome').hidden = false;
    refreshHome();
  }

  function showWorkspace() {
    $pm('#projectHome').hidden = true;
    const main = $pm('#workspaceMain') || document.querySelector('main');
    if (main) main.hidden = false;
    buildWorkspaceBar();
    updateWorkspaceBar();
  }

  function safeClone(value) {
    try { return JSON.parse(JSON.stringify(value)); } catch { return null; }
  }

  function captureControls() {
    const controls = {};
    document.querySelectorAll('#workspaceMain [id]').forEach(el => {
      if (!('value' in el) || el.type === 'password' || el.type === 'file' || el.type === 'button' || el.type === 'submit') return;
      if (el.id === 'audioMusicEnabled' || el.id === 'audioSfxEnabled') return;
      controls[el.id] = {
        value: el.value,
        checked: 'checked' in el ? el.checked : undefined,
        tag: el.tagName,
        type: el.type || ''
      };
    });
    return controls;
  }

  function captureLocalStorage() {
    const saved = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (
        key.startsWith('animacuan_storyboard_v2_') ||
        key === 'animacuan_master_voice_profile_v1' ||
        key === 'animacuan_narration_style_id' || key === 'animacuan_selected_ai_provider' ||
        key === 'animacuan_audio_plan_v1'
      )) saved[key] = localStorage.getItem(key);
    }
    return saved;
  }

  function getAppState() {
    const state = {};
    const names = [
      'generatedIdeas','selectedIdea','originalScript','improvedScript','scriptSourceMode',
      'originalSerialEpisodes','improvedSerialEpisodes','serialEpisodes','serialStoryTitle',
      'voiceStyleData','activeSeriesId','activeSeriesVoiceProfile','cleanedVoiceScript',
      'lastGeneratedScriptMode','generatedVoiceFilename','selectedNarrationStyle',
      'selectedAIProvider','selectedStoryboardMode','storyboardScenes','storyboardEpisodeGroups',
      'storyboardSourceKey','storyboardAudioDuration'
    ];
    const appValues = {
      generatedIdeas, selectedIdea, originalScript, improvedScript, scriptSourceMode,
      originalSerialEpisodes, improvedSerialEpisodes, serialEpisodes, serialStoryTitle,
      voiceStyleData, activeSeriesId, activeSeriesVoiceProfile, cleanedVoiceScript,
      lastGeneratedScriptMode, generatedVoiceFilename, selectedNarrationStyle,
      selectedAIProvider, storyboardScenes, storyboardEpisodeGroups, storyboardSourceKey,
      storyboardAudioDuration
    };
    for (const [name, value] of Object.entries(appValues)) state[name] = safeClone(value);
    try { state.episodeVoiceDelivery = [...episodeVoiceDelivery.entries()]; } catch {}
    try { state.seriesVoiceAnalysisApplied = seriesVoiceAnalysisApplied; } catch {}
    try {
      state.seriesVoiceAudioResults = [...seriesVoiceAudioResults.entries()].map(([id, item]) => ({
        id, title:item.title, filename:item.filename, script:item.script,
        voiceId:item.voiceId, language:item.language, imported:item.imported,
        assetName: 'series-audio-' + id.replace(/[^A-Za-z0-9_-]/g,'_') + '.bin'
      }));
    } catch {}
    state.videoType = activeProject?.videoType || 'Belum dipilih';
    return state;
  }


  function dataUrlToBlob(dataUrl) {
    const [head, data] = String(dataUrl).split(',');
    const mime = (head.match(/data:([^;]+)/) || [,'application/octet-stream'])[1];
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i=0;i<binary.length;i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type:mime });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Asset tidak dapat dibaca.'));
      reader.readAsDataURL(blob);
    });
  }

  async function uploadAsset(name, blobOrDataUrl) {
    const cacheKey = activeProject.id + ':' + name;
    const fingerprint = blobOrDataUrl instanceof Blob
      ? blobOrDataUrl
      : String(blobOrDataUrl).length + ':' + String(blobOrDataUrl).slice(0,96) + ':' + String(blobOrDataUrl).slice(-96);
    if (uploadedAssetFingerprints.get(cacheKey) === fingerprint) return;
    const dataUrl = typeof blobOrDataUrl === 'string' ? blobOrDataUrl : await blobToDataUrl(blobOrDataUrl);
    await api('/projects/' + activeProject.id + '/assets/' + encodeURIComponent(name), {
      method:'PUT', body:JSON.stringify({ dataUrl })
    });
    uploadedAssetFingerprints.set(cacheKey, fingerprint);
  }

  async function downloadAsset(name) {
    const result = await api('/projects/' + activeProject.id + '/assets/' + encodeURIComponent(name));
    return result.dataUrl || '';
  }

  async function getStoryboardImageEntries() {
    if (typeof STORYBOARD_IMAGE_DB === 'undefined') return [];
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open(STORYBOARD_IMAGE_DB,1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('images'))request.result.createObjectStore('images');};
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    return new Promise((resolve,reject) => {
      const tx=db.transaction('images','readonly'), store=tx.objectStore('images');
      const keys=store.getAllKeys(), values=store.getAll();
      tx.oncomplete=()=>{db.close();resolve(keys.result.map((key,index)=>({key:String(key),dataUrl:values.result[index]})));};
      tx.onerror=()=>{db.close();reject(tx.error);};
    });
  }

  async function replaceStoryboardImageEntries(entries) {
    if (typeof STORYBOARD_IMAGE_DB === 'undefined') return;
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open(STORYBOARD_IMAGE_DB,1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('images'))request.result.createObjectStore('images');};
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('images','readwrite'), store=tx.objectStore('images');
      store.clear();
      for(const item of entries||[]) store.put(item.dataUrl,item.key);
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onerror=()=>{db.close();reject(tx.error);};
    });
  }

  async function captureAssets() {
    const assets = {};
    const images = await getStoryboardImageEntries();
    assets.storyboardImages = [];
    for (let i=0;i<images.length;i++) {
      const assetName = 'storyboard-image-' + String(i).padStart(4,'0') + '.bin';
      await uploadAsset(assetName, images[i].dataUrl);
      assets.storyboardImages.push({ key:images[i].key, assetName });
    }

    if (generatedVoiceBlob instanceof Blob) {
      assets.generatedVoice = 'generated-voice.bin';
      await uploadAsset(assets.generatedVoice, generatedVoiceBlob);
    }
    if (storyboardImportedAudioBlob instanceof Blob) {
      assets.storyboardImportedAudio = 'storyboard-imported-audio.bin';
      await uploadAsset(assets.storyboardImportedAudio, storyboardImportedAudioBlob);
    }

    assets.seriesAudio = [];
    for (const [id,item] of seriesVoiceAudioResults.entries()) {
      if (!(item.blob instanceof Blob)) continue;
      const assetName = 'series-audio-' + id.replace(/[^A-Za-z0-9_-]/g,'_') + '.bin';
      await uploadAsset(assetName,item.blob);
      assets.seriesAudio.push({id,assetName});
    }
    return assets;
  }

  async function captureSnapshot() {
    try { if (typeof saveStoryboardScenes === 'function') saveStoryboardScenes(); } catch {}
    const assets = await captureAssets();
    return {
      version:1,
      savedAt:new Date().toISOString(),
      currentStage:activeProject?.currentStage || 'idea',
      controls:captureControls(),
      appState:getAppState(),
      localStorage:captureLocalStorage(),
      assets
    };
  }

  async function saveNow() {
    if (!activeProject || restoring) return;
    if (saving) { saveQueued = true; return; }
    saving = true;
    const state = $pm('#pmSaveState');
    if (state) state.textContent = 'Menyimpan...';
    try {
      const snapshot = await captureSnapshot();
      const meta = {
        title: activeProject.title,
        videoType: activeProject.videoType || 'Belum dipilih',
        status: activeProject.status || 'in_progress',
        currentStage: activeProject.currentStage || 'idea',
        snapshot
      };
      const result = await api('/projects/' + activeProject.id, {
        method:'PUT', body:JSON.stringify({ project:meta })
      });
      activeProject = { ...activeProject, ...result.project };
      lastSaveError = '';
      if (state) state.textContent = 'Tersimpan';
    } catch (error) {
      lastSaveError = error.message;
      if (state) { state.textContent = 'Gagal simpan'; state.title = error.message; }
      console.error('[ANIMACUAN PROJECT] Autosave gagal:',error);
    } finally {
      saving = false;
      updateWorkspaceBar();
      if (saveQueued && activeProject && !restoring) {
        saveQueued = false;
        scheduleSave();
      }
    }
  }

  function scheduleSave() {
    if (!activeProject || restoring) return;
    const state = $pm('#pmSaveState');
    if (state) state.textContent = 'Perubahan...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 1100);
  }

  window.addEventListener("animacuan:storyboard-image-saved", () => scheduleSave());

  function bindAutosave() {
    const main = $pm('#workspaceMain') || document.querySelector('main');
    if (!main || main.dataset.pmBound === '1') return;
    main.dataset.pmBound = '1';
    main.addEventListener('input', event => {
      const section = event.target.closest('.step');
      if (section?.id) activeProject.currentStage = section.id;
      if (event.target?.id === 'storyTitle' && activeProject) {
        activeProject.title = String(event.target.value || '').trim().slice(0, 180) || 'Project Baru';
        updateWorkspaceBar();
      }
      scheduleSave();
    }, true);
    main.addEventListener('change', event => {
      const section = event.target.closest('.step');
      if (section?.id) activeProject.currentStage = section.id;
      scheduleSave();
    }, true);
    main.addEventListener('click', event => {
      const section = event.target.closest('.step');
      if (section?.id && !event.target.closest('#projectWorkspaceBar')) activeProject.currentStage = section.id;
      scheduleSave();
    }, true);
    window.addEventListener('scroll', () => {
      if (!activeProject || restoring) return;
      clearTimeout(stageScrollTimer);
      stageScrollTimer = setTimeout(() => {
        const stages = [...document.querySelectorAll('#workspaceMain > .step, #workspaceMain .step[id]')]
          .filter(section => section.id && !section.hidden && section.getClientRects().length);
        const visible = stages.map(section => ({ section, top: section.getBoundingClientRect().top }))
          .filter(item => item.top < window.innerHeight * 0.65)
          .sort((a, b) => Math.abs(a.top - 110) - Math.abs(b.top - 110))[0];
        if (visible && activeProject.currentStage !== visible.section.id) {
          activeProject.currentStage = visible.section.id;
          scheduleSave();
        }
      }, 250);
    }, { passive: true });
    observer = new MutationObserver(mutations => {
      const appChanged = mutations.some(mutation => {
        const target = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
        return !target?.closest('#projectWorkspaceBar');
      });
      if (appChanged) scheduleSave();
    });
    observer.observe(main, { subtree:true, childList:true, characterData:true });
    window.addEventListener('pagehide', () => { if (activeProject) saveNow(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && activeProject) saveNow();
    });
    setInterval(() => { if (activeProject && !saving) saveNow(); }, 15000);
  }

  function clearProjectLocalStorage() {
    const keys=[];
    for(let i=0;i<localStorage.length;i++){
      const key=localStorage.key(i);
      if(key?.startsWith('animacuan_storyboard_v2_')) keys.push(key);
    }
    keys.forEach(key=>localStorage.removeItem(key));
    localStorage.removeItem('animacuan_audio_plan_v1');
  }

  function restoreControls(controls) {
    if (!controls) return;
    for (const [id,data] of Object.entries(controls)) {
      if (id === 'audioMusicEnabled' || id === 'audioSfxEnabled') continue;
      const el=$pm('#'+CSS.escape(id));
      if(!el || !('value' in el) || el.type==='password' || el.type==='file') continue;
      try {
        if(typeof data.checked==='boolean' && 'checked' in el) el.checked=data.checked;
        if(data.value!==undefined) el.value=data.value;
      } catch {}
    }
  }

  function restoreAppState(state={}) {
    const names = [
      'generatedIdeas','selectedIdea','originalScript','improvedScript','scriptSourceMode',
      'originalSerialEpisodes','improvedSerialEpisodes','serialEpisodes','serialStoryTitle',
      'voiceStyleData','activeSeriesId','activeSeriesVoiceProfile','cleanedVoiceScript',
      'lastGeneratedScriptMode','generatedVoiceFilename','selectedNarrationStyle',
      'selectedAIProvider','storyboardScenes','storyboardEpisodeGroups','storyboardSourceKey',
      'storyboardAudioDuration'
    ];
    const assignable = [
      'generatedIdeas','selectedIdea','originalScript','improvedScript','scriptSourceMode',
      'originalSerialEpisodes','improvedSerialEpisodes','serialEpisodes','serialStoryTitle',
      'voiceStyleData','activeSeriesId','activeSeriesVoiceProfile','cleanedVoiceScript',
      'lastGeneratedScriptMode','generatedVoiceFilename','selectedNarrationStyle',
      'selectedAIProvider','storyboardScenes','storyboardEpisodeGroups','storyboardSourceKey',
      'storyboardAudioDuration'
    ];
    for (const name of assignable) {
      if (!Object.prototype.hasOwnProperty.call(state,name)) continue;
      switch(name) {
        case 'generatedIdeas': generatedIdeas=state[name]; break;
        case 'selectedIdea': selectedIdea=state[name]; break;
        case 'originalScript': originalScript=state[name]; break;
        case 'improvedScript': improvedScript=state[name]; break;
        case 'scriptSourceMode': scriptSourceMode=state[name]; break;
        case 'originalSerialEpisodes': originalSerialEpisodes=state[name]; break;
        case 'improvedSerialEpisodes': improvedSerialEpisodes=state[name]; break;
        case 'serialEpisodes': serialEpisodes=state[name]; break;
        case 'serialStoryTitle': serialStoryTitle=state[name]; break;
        case 'voiceStyleData': voiceStyleData=state[name]; break;
        case 'activeSeriesId': activeSeriesId=state[name]; break;
        case 'activeSeriesVoiceProfile': activeSeriesVoiceProfile=state[name]; break;
        case 'cleanedVoiceScript': cleanedVoiceScript=state[name]; break;
        case 'lastGeneratedScriptMode': lastGeneratedScriptMode=state[name]; break;
        case 'generatedVoiceFilename': generatedVoiceFilename=state[name]; break;
        case 'selectedNarrationStyle': selectedNarrationStyle=state[name]; break;
        case 'selectedAIProvider': selectedAIProvider=state[name]; break;
        case 'storyboardScenes': storyboardScenes=state[name]; break;
        case 'storyboardEpisodeGroups': storyboardEpisodeGroups=state[name]; break;
        case 'storyboardSourceKey': storyboardSourceKey=state[name]; break;
        case 'storyboardAudioDuration': storyboardAudioDuration=state[name]; break;
      }
    }
    try { episodeVoiceDelivery = new Map(state.episodeVoiceDelivery || []); } catch {}
    try { seriesVoiceAnalysisApplied = Boolean(state.seriesVoiceAnalysisApplied); } catch {}
    try { window.__animacuanSelectedNarrationStyle = state.selectedNarrationStyle || null; } catch {}
    try {
      generatedVoiceBlob = null;
      if (generatedVoiceUrl) { URL.revokeObjectURL(generatedVoiceUrl); generatedVoiceUrl = null; }
      const voicePlayer = $pm('#voiceOverPlayer'); if (voicePlayer) { voicePlayer.removeAttribute('src'); voicePlayer.hidden = true; }
      const voiceDownload = $pm('#downloadVoiceOverButton'); if (voiceDownload) voiceDownload.disabled = true;
      storyboardImportedAudioBlob = null;
      if (storyboardImportedAudioUrl) { URL.revokeObjectURL(storyboardImportedAudioUrl); storyboardImportedAudioUrl = null; }
      if (typeof seriesVoiceAudioResults !== 'undefined') {
        for(const item of seriesVoiceAudioResults.values()) if(item.url) URL.revokeObjectURL(item.url);
        seriesVoiceAudioResults.clear();
      }
    } catch {}
    if (state.videoType === 'Video Animasi' && typeof setStoryboardMode === 'function') setStoryboardMode('animation');
    else if (typeof setStoryboardMode === 'function') setStoryboardMode('narration');
  }

  async function restoreAssets(snapshot) {
    const assets=snapshot?.assets||{};
    // Snapshot lama atau autosave yang belum memuat daftar gambar tidak boleh
    // mengosongkan IndexedDB. Pulihkan hanya jika seluruh manifest berhasil.
    if (Array.isArray(assets.storyboardImages) && assets.storyboardImages.length > 0) {
      const images=[];
      let complete=true;
      for(const item of assets.storyboardImages){
        try{
          const dataUrl=await downloadAsset(item.assetName);
          if (!dataUrl) throw new Error('Asset gambar kosong.');
          images.push({key:item.key,dataUrl});
        }catch(error){
          complete=false;
          console.warn('Gambar project tidak dapat dipulihkan:',item.assetName,error);
        }
      }
      if (complete) await replaceStoryboardImageEntries(images);
      else console.warn('Pemulihan gambar dibatalkan agar gambar lokal yang masih ada tidak terhapus.');
    }

    if(assets.generatedVoice){
      try{
        const restoredVoiceBlob=dataUrlToBlob(await downloadAsset(assets.generatedVoice));
        if (typeof setGeneratedAudio === 'function') setGeneratedAudio(restoredVoiceBlob, generatedVoiceFilename || 'animacuan-voiceover.wav');
        else { generatedVoiceBlob=restoredVoiceBlob; generatedVoiceUrl=URL.createObjectURL(generatedVoiceBlob); }
      }catch(error){console.warn('Audio VO project tidak dapat dipulihkan:',error);}
    }
    if(assets.storyboardImportedAudio){
      try{
        storyboardImportedAudioBlob=dataUrlToBlob(await downloadAsset(assets.storyboardImportedAudio));
        if(storyboardImportedAudioUrl) URL.revokeObjectURL(storyboardImportedAudioUrl);
        storyboardImportedAudioUrl=URL.createObjectURL(storyboardImportedAudioBlob);
        if (typeof updateStoryboardSourceUI === 'function') updateStoryboardSourceUI();
      }catch(error){console.warn('Audio storyboard project tidak dapat dipulihkan:',error);}
    }
    try{
      if(typeof seriesVoiceAudioResults!=='undefined'){
        seriesVoiceAudioResults.clear();
        for(const entry of assets.seriesAudio||[]){
          const metadata=(snapshot.appState?.seriesVoiceAudioResults||[]).find(x=>x.id===entry.id)||{};
          const blob=dataUrlToBlob(await downloadAsset(entry.assetName));
          const url=URL.createObjectURL(blob);
          seriesVoiceAudioResults.set(entry.id,{...metadata,blob,url,filename:metadata.filename||entry.assetName});
        }
      }
    }catch(error){console.warn('Audio serial project tidak dapat dipulihkan:',error);}
  }

  async function resetWorkspaceForEmptyProject() {
    const main = $pm('#workspaceMain') || document.querySelector('main');
    main?.querySelectorAll('input,textarea,select').forEach(el => {
      if (el.type === 'password' || el.type === 'file' || el.type === 'button' || el.type === 'submit') return;
      if ('checked' in el) el.checked = el.defaultChecked;
      if (el.tagName === 'SELECT') el.selectedIndex = 0;
      else if ('defaultValue' in el) el.value = el.defaultValue;
    });
    generatedIdeas = [];
    selectedIdea = null;
    originalScript = '';
    improvedScript = '';
    scriptSourceMode = 'original';
    originalSerialEpisodes = [];
    improvedSerialEpisodes = [];
    serialEpisodes = [];
    serialStoryTitle = '';
    voiceStyleData = null;
    activeSeriesId = '';
    activeSeriesVoiceProfile = null;
    episodeVoiceDelivery = new Map();
    cleanedVoiceScript = '';
    lastGeneratedScriptMode = null;
    generatedVoiceBlob = null;
    if (generatedVoiceUrl) { URL.revokeObjectURL(generatedVoiceUrl); generatedVoiceUrl = null; }
    selectedNarrationStyle = null;
    window.__animacuanSelectedNarrationStyle = null;
    storyboardScenes = [];
    storyboardEpisodeGroups = [];
    storyboardSourceKey = '';
    storyboardAudioDuration = 0;
    storyboardImportedAudioBlob = null;
    if (storyboardImportedAudioUrl) { URL.revokeObjectURL(storyboardImportedAudioUrl); storyboardImportedAudioUrl = null; }
    if (typeof seriesVoiceAudioResults !== 'undefined') {
      for (const item of seriesVoiceAudioResults.values()) if (item.url) URL.revokeObjectURL(item.url);
      seriesVoiceAudioResults.clear();
    }
    try { await replaceStoryboardImageEntries([]); } catch {}
    try { if (typeof renderIdeas === 'function') renderIdeas(); } catch {}
    try { if (typeof renderSerialEpisodes === 'function') renderSerialEpisodes(); } catch {}
    try { if (typeof renderStoryboardScenes === 'function') renderStoryboardScenes(); } catch {}
    try { if (typeof setStoryboardMode === 'function') setStoryboardMode(activeProject?.videoType === 'Video Animasi' ? 'animation' : 'narration'); } catch {}
  }

  async function restoreSnapshot(snapshot={}) {
    restoring=true;
    try{
      clearProjectLocalStorage();
      if (!snapshot || (!snapshot.controls && !snapshot.appState && !snapshot.localStorage)) await resetWorkspaceForEmptyProject();
      for(const [key,value] of Object.entries(snapshot.localStorage||{})) localStorage.setItem(key,value);
      restoreAppState(snapshot.appState||{});
      try { if (typeof renderMasterVoiceProfile === 'function') renderMasterVoiceProfile(); } catch {}
      restoreControls(snapshot.controls||{});
      try { if (typeof updateAIProviderUI === 'function') updateAIProviderUI(); } catch {}
      await restoreAssets(snapshot);
      try{ if(typeof updateStoryFormatUI==='function') updateStoryFormatUI(); }catch{}
      try{ if(typeof renderIdeas==='function') renderIdeas(); }catch{}
      try{ if(typeof renderSerialEpisodes==='function') renderSerialEpisodes(); }catch{}
      try{ if(typeof renderStoryboardScenes==='function') renderStoryboardScenes(); }catch{}
      try{ if(typeof storyboardRestoreImages==='function') await storyboardRestoreImages(); }catch{}
      restoreControls(snapshot.controls||{});
      const musicOptIn = $pm('#audioMusicEnabled');
      const sfxOptIn = $pm('#audioSfxEnabled');
      if (musicOptIn) musicOptIn.checked = false;
      if (sfxOptIn) sfxOptIn.checked = false;
      try { window.ANIMACUAN_AUDIO?.reload?.(); } catch {}
      try{ if(typeof updateVoiceOverWorkspaceMode==='function') updateVoiceOverWorkspaceMode(); }catch{}
      try{ if(typeof renderEpisodeAudioResults==='function') renderEpisodeAudioResults(); }catch{}
    } finally {
      restoring=false;
    }
  }

  async function openProject(id, options = {}) {
    try{
      showStatus('Membuka project...');
      const result=await api('/projects/'+encodeURIComponent(id));
      activeProject={...result.project};
      localStorage.setItem(ACTIVE_KEY,id);
      showWorkspace();
      await restoreSnapshot(result.snapshot||{});
      const savedStage = result.snapshot?.currentStage || activeProject.currentStage;
      activeProject.currentStage = savedStage && $pm('#' + CSS.escape(savedStage)) ? savedStage : 'aiProviderSection';
      const titleInput = $pm('#storyTitle');
      if (titleInput && !String(titleInput.value || '').trim()) titleInput.value = activeProject.title || '';
      if (options.startAtTop) {
        activeProject.currentStage = 'aiProviderSection';
        setTimeout(() => {
          const main = $pm('#workspaceMain') || document.querySelector('main');
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
          if (main) main.scrollTop = 0;
          const firstStage = $pm('#aiProviderSection') || main?.querySelector('.step');
          if (firstStage) firstStage.scrollIntoView({ behavior: 'instant', block: 'start' });
        }, 80);
      } else {
        const stage=activeProject.currentStage;
        if(stage){
          setTimeout(()=>{
            const target=$pm('#'+CSS.escape(stage));
            if(target) target.scrollIntoView({behavior:'smooth',block:'start'});
          },250);
        }
      }
      bindAutosave();
      showStatus('Project berhasil dibuka. Data sebelumnya dipulihkan tanpa menjalankan ulang AI.');
      updateWorkspaceBar();
    }catch(error){
      showStatus('Project gagal dibuka: '+error.message,true);
    }
  }

  async function initialize() {
    addStyles();
    buildHome();
    buildWorkspaceBar();
    bindAutosave();
    window.addEventListener('animacuan:idea-selected', event => {
      const ideaTitle = String(event.detail?.title || '').trim().slice(0, 180);
      if (!activeProject || !ideaTitle) return;
      const titleInput = $pm('#storyTitle');
      if (titleInput && !String(titleInput.value || '').trim()) titleInput.value = ideaTitle;
      const projectTitle = String(titleInput?.value || '').trim().slice(0, 180) || ideaTitle;
      activeProject.title = projectTitle;
      updateWorkspaceBar();
      scheduleSave();
    });
    document.addEventListener('animacuan:video-mode-changed', event => {
      const videoType = event.detail?.videoType;
      if (!activeProject || !['Video Narasi', 'Video Animasi'].includes(videoType)) return;
      activeProject.videoType = videoType;
      updateWorkspaceBar();
      if (!restoring) scheduleSave();
    });
    const pending=localStorage.getItem(OPEN_AFTER_RELOAD_KEY);
    if(pending){
      localStorage.removeItem(OPEN_AFTER_RELOAD_KEY);
      await openProject(pending);
    }else{
      showHome();
    }
  }

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',initialize,{once:true});
  else initialize();
})();
