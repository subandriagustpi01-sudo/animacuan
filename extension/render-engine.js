/* ANIMACUAN local MP4 renderer.
 * Independent implementation using locally bundled Mediabunny + WebCodecs.
 * Based on the rendering approach audited in Tuyul Konten; no runtime dependency.
 */
import {
  Output, Mp4OutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource,
  getFirstEncodableVideoCodec, getFirstEncodableAudioCodec
} from "./vendor/mediabunny.min.mjs";

const API = "http://127.0.0.1:8765";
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
  const fontSize = clamp(style.fontSize,18,96) * (W / (style.ratio === "16:9" ? 1920 : 1080));
  const x = W * clamp(style.subtitleX ?? 50,5,95) / 100;
  const y = H * clamp(style.subtitleY ?? 82,5,95) / 100;
  const words = Array.isArray(cue.wordTimings) && cue.wordTimings.length
    ? cue.wordTimings : String(cue.text || "").trim().split(/\s+/).filter(Boolean).map((text,i,a)=>({text,start:Number(cue.start)+(Number(cue.end)-Number(cue.start))*i/a.length,end:Number(cue.start)+(Number(cue.end)-Number(cue.start))*(i+1)/a.length}));
  const per = clamp(style.wordsPerLine,3,5), lines=[];
  for(let i=0;i<words.length;i+=per) lines.push(words.slice(i,i+per));
  ctx.save();
  ctx.font = "700 "+Math.max(18,fontSize)+"px "+(style.font||"Arial")+", sans-serif";
  ctx.textAlign="left";ctx.textBaseline="middle";ctx.lineJoin="round";
  const lineH=fontSize*1.2;
  const widths=lines.map(line=>line.reduce((sum,w,i)=>sum+ctx.measureText(w.text).width+(i?ctx.measureText(" ").width:0),0));
  const maxW=Math.max(0,...widths), blockH=lines.length*lineH;
  const bgAlpha=clamp(style.subtitleBgOpacity??15,0,100)/100;
  if(bgAlpha){ctx.globalAlpha=bgAlpha;ctx.fillStyle=style.subtitleBgColor||"#000000";ctx.fillRect(x-maxW/2-fontSize*.3,y-blockH/2-fontSize*.15,maxW+fontSize*.6,blockH+fontSize*.3);ctx.globalAlpha=1;}
  lines.forEach((line,li)=>{let xx=x-widths[li]/2;const yy=y-blockH/2+(li+.5)*lineH;line.forEach((w,wi)=>{const active=style.karaokeEnabled&&t>=Number(w.start)&&t<Number(w.end);ctx.lineWidth=Math.max(2,fontSize*.12);ctx.strokeStyle=style.outlineColor||"#000000";ctx.fillStyle=active?(style.karaokeColor||"#F5D76E"):(style.textColor||"#FFFFFF");ctx.strokeText(w.text,xx,yy);ctx.fillText(w.text,xx,yy);xx+=ctx.measureText(w.text).width+(wi<line.length-1?ctx.measureText(" ").width:0);});});
  ctx.restore();
}

function drawWatermark(ctx, style, W, H, logo) {
  if(!style.watermarkEnabled)return;
  const hasText=style.textEnabled&&String(style.watermarkText||"").trim();
  const hasLogo=style.logoEnabled&&logo;
  if(!hasText&&!hasLogo)return;
  const x=W*clamp(style.watermarkX??84,5,95)/100,y=H*clamp(style.watermarkY??15,5,95)/100;
  ctx.save();ctx.globalAlpha=clamp(style.watermarkOpacity,10,100)/100;
  let cursor=x;
  if(hasLogo){const maxW=W*clamp(style.watermarkSize,5,35)/100*.95,maxH=H*.12,scale=Math.min(maxW/logo.width,maxH/logo.height,1),w=logo.width*scale,h=logo.height*scale;ctx.drawImage(logo,cursor-w/2,y-h/2,w,h);cursor+=w/2+Math.max(8,W*.008);}
  if(hasText){ctx.fillStyle=style.watermarkColor||"#FFFFFF";ctx.font="700 "+Math.max(18,W*clamp(style.watermarkSize,5,35)/100*.18)+"px Arial,sans-serif";ctx.textAlign=hasLogo?"left":"center";ctx.textBaseline="middle";ctx.shadowColor="#000000";ctx.shadowBlur=5;ctx.fillText(String(style.watermarkText).slice(0,60),cursor,y,W*.8);}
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
function sceneRange(item, scenes, total, type) {
  const hint=String(item.placement||item.scene||item.action||"").toLowerCase();
  const m=hint.match(/(?:scene|sc|adegan)\s*(\d+)(?:\s*(?:-|–|sampai|hingga)\s*(\d+))?/i);
  let first=m?Number(m[1]):Number(item.sceneNumber)||null,last=m&&m[2]?Number(m[2]):first;
  if(first==null){const words=hint.split(/[^\p{L}\p{N}]+/u).filter(x=>x.length>=4);let best=-1,score=0;scenes.forEach((s,i)=>{const n=words.filter(w=>String(s.narration||"").toLowerCase().includes(w)).length;if(n>score){score=n;best=i;}});if(best>=0)first=best+1;}
  if(first==null&&type==="music")return {start:0,end:total};
  if(!first||first<1||first>scenes.length)first=1;
  if(!last||last<first||last>scenes.length)last=first;
  const start=Math.max(0,Number(scenes[first-1].startSeconds)||0);
  const end=Math.min(total,Math.max(start+.1,Number(scenes[last-1].endSeconds)||total));
  return {start,end};
}
async function loadLibraryAudio(type,name){
  const response=await fetch(API+"/audio/file?type="+encodeURIComponent(type)+"&name="+encodeURIComponent(name),{cache:"no-store"});
  if(!response.ok)throw new Error("File "+type+" Library tidak dapat dibaca: "+name);
  return response.blob();
}
async function mixProjectAudio(voice,plan,scenes,onStatus){
  const context=new AudioContext({sampleRate:voice.sampleRate});
  try{
    const channels=Array.from({length:voice.numberOfChannels},(_,i)=>voice.getChannelData(i));
    const total=Math.max(voice.duration,Number(scenes[scenes.length-1]?.endSeconds)||0);
    // Detect narrator speech in 20 ms blocks and smoothly duck background audio.
    const blockSize=Math.max(1,Math.round(voice.sampleRate*.02));
    const blockCount=Math.ceil(channels[0].length/blockSize);
    const duckMusic=new Float32Array(blockCount),duckSfx=new Float32Array(blockCount);
    let musicState=1,sfxState=1;
    for(let block=0;block<blockCount;block++){
      const start=block*blockSize,end=Math.min(channels[0].length,start+blockSize);
      let energy=0,count=0;
      for(let frame=start;frame<end;frame++)for(let c=0;c<channels.length;c++){const v=channels[c][frame];energy+=v*v;count++;}
      const speaking=Math.sqrt(energy/Math.max(1,count))>=.012;
      const musicTarget=speaking?.28:1,sfxTarget=speaking?.68:1;
      musicState+=(musicTarget-musicState)*(speaking?.72:.14);
      sfxState+=(sfxTarget-sfxState)*(speaking?.58:.18);
      duckMusic[block]=musicState;duckSfx[block]=sfxState;
    }
    const items=[...(plan.music||[]).filter(x=>x.applied&&x.libraryFile).map(x=>({...x,kind:"music"})),...(plan.sfx||[]).filter(x=>x.applied&&x.libraryFile).map(x=>({...x,kind:"sfx"}))];
    for(let i=0;i<items.length;i++){
      const item=items[i];onStatus?.("Memuat "+(item.kind==="music"?"musik":"SFX")+" Library "+(i+1)+"/"+items.length+"...");
      const blob=await loadLibraryAudio(item.kind,item.libraryFile),decoded=await context.decodeAudioData(await blob.arrayBuffer());
      const range=sceneRange(item,scenes,total,item.kind),startFrame=Math.floor(range.start*voice.sampleRate),endFrame=Math.min(channels[0].length,Math.floor(range.end*voice.sampleRate));
      // Music is at least -8 dB; event SFX is at least -5 dB.
      const floorDb=item.kind==="music"?-8:-5,requestedDb=Number(item.volumeDb);
      const volumeDb=Number.isFinite(requestedDb)?Math.max(floorDb,requestedDb):floorDb;
      const linearGain=Math.pow(10,clamp(volumeDb,-18,0)/20);
      const fadeIn=Math.max(0,Number(item.fadeInSeconds)||(item.kind==="music"?1.5:0));
      const fadeOut=Math.max(0,Number(item.fadeOutSeconds)||(item.kind==="music"?1.5:0));
      for(let frame=startFrame;frame<endFrame;frame++){
        const elapsed=frame/voice.sampleRate-range.start;
        const sourceFrame=item.kind==="music"?Math.floor((elapsed*decoded.sampleRate)%Math.max(1,decoded.length)):Math.floor(elapsed*decoded.sampleRate);
        if(sourceFrame<0||sourceFrame>=decoded.length)continue;
        const fade=Math.max(0,Math.min(1,fadeIn?elapsed/fadeIn:1,fadeOut?(range.end-frame/voice.sampleRate)/fadeOut:1));
        const block=Math.min(blockCount-1,Math.floor(frame/blockSize));
        const duck=item.kind==="music"?duckMusic[block]:duckSfx[block];
        const level=linearGain*fade*duck;
        for(let c=0;c<channels.length;c++)channels[c][frame]+=decoded.getChannelData(Math.min(c,decoded.numberOfChannels-1))[sourceFrame]*level;
      }
    }
    // Soft limiting avoids harsh clipping after the volume increase.
    const limiter=Math.tanh(1.08);
    for(const channel of channels)for(let i=0;i<channel.length;i++)channel[i]=Math.tanh(channel[i]*1.08)/limiter;
    return voice;
  }finally{await context.close();}
}

async function renderAttempt({ scenes, audioBuffer, style, fileHandle, width, height, fps, onProgress, signal, logo }, hardwareAcceleration) {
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
      drawWatermark(ctx, style, width, height, logo);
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
    { width: options.width > options.height ? 960 : 540, height: options.width > options.height ? 540 : 960, hw: "prefer-software" }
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
  throw new Error("Render gagal: " + (lastError?.message || "kesalahan tidak diketahui") + ". Tutup tab lain dan coba kembali; jika masih gagal, renderer akan mencoba 540p.");
}
async function decodeAudio(blob) {
  const context = new AudioContext();
  try { return await context.decodeAudioData(await blob.arrayBuffer()); }
  finally { await context.close(); }
}
async function getRenderSource(requestedKey) {
  if (typeof window.ANIMACUAN_RENDER_SOURCE !== "function") throw new Error("Data Voice Over belum tersambung ke renderer.");
  const source = window.ANIMACUAN_RENDER_SOURCE(requestedKey);
  if (!source?.audioBlob) throw new Error("Audio Voice Over belum tersedia. Generate atau impor audio terlebih dahulu.");
  if (!source?.key) throw new Error("Episode aktif tidak ditemukan.");
  const key = "animacuan_storyboard_v2_" + String(source.key).replace(/[^a-zA-Z0-9_-]/g, "_");
  const saved = JSON.parse(localStorage.getItem(key) || "null");
  if (!saved?.scenes?.length) throw new Error("Storyboard belum tersedia untuk episode ini.");
  const missing = saved.scenes.filter(scene => !scene.imageKey);
  if (missing.length) throw new Error("Ada " + missing.length + " scene yang belum memiliki gambar.");
  return { source, scenes: saved.scenes };
}
async function startRender(requestedKey, episodeTitle, triggerButton) {
  const button=triggerButton||$("exportButton"),message=$("exportMessage");
  if(!button||button.dataset.busy==="1")return;
  let logo=null,fileHandle=null;
  try{
    if(window.__ANIMACUAN_VIDEO_MODE==="animation")throw new Error("Mesin ini khusus Video Narasi. Renderer Video Animasi dibuat terpisah.");
    if(window.showSaveFilePicker)fileHandle=await window.showSaveFilePicker({suggestedName:"ANIMACUAN-"+String(episodeTitle||source.title||"Video").replace(/[^a-zA-Z0-9_-]+/g,"-")+"-"+new Date().toISOString().slice(0,10)+".mp4",types:[{description:"Video MP4",accept:{"video/mp4":[".mp4"]}}]});
    button.dataset.busy="1";button.disabled=true;
    const status=t=>{if(message)message.textContent=t;};
    status("Memeriksa Voice Over dan storyboard...");
    const {source,scenes}=await getRenderSource(requestedKey);
    const voiceBuffer=await decodeAudio(source.audioBlob);
    const sw=window.ANIMACUAN_SUBTITLE_WATERMARK?.getState?.()||{};
    const ratio=document.querySelector('input[name="format"]:checked')?.value||"9:16";
    const width=ratio==="16:9"?1280:720,height=ratio==="16:9"?720:1280;
    const style={...sw,ratio,cues:window.ANIMACUAN_SUBTITLE_WATERMARK?.getCues?.()||[]};
    const plan=window.ANIMACUAN_AUDIO?.getPlan?.(source.key)||{music:[],sfx:[]};
    const missing=[...(plan.music||[]),...(plan.sfx||[])].filter(x=>x.applied&&!x.libraryFile);
    if(missing.length)throw new Error("Ada musik/SFX yang diterapkan tetapi file Library belum tersedia. Lengkapi file sebelum render.");
    status("Menyiapkan audio Voice Over dan Library Musik/SFX...");
    const audioBuffer=await mixProjectAudio(voiceBuffer,plan,scenes,status);
    if(style.watermarkEnabled&&style.logoEnabled&&style.logoDataUrl){
      try{logo=await createImageBitmap(await(await fetch(style.logoDataUrl)).blob());}
      catch{throw new Error("Logo watermark tidak terbaca. Pilih ulang file logo di tahap Subtitle & Watermark.");}
    }
    status("Menyiapkan "+scenes.length+" scene · "+Math.round(audioBuffer.duration)+" detik...");
    const rendered=await renderMp4({scenes,audioBuffer,style,logo,fileHandle,width,height,fps:24,
      onProgress:p=>status("Merender MP4... "+Math.round(p*100)+"%"),onStatus:status});
    if(fileHandle)status("Render MP4 selesai. File sudah disimpan.");
    else if(rendered){const url=URL.createObjectURL(rendered),link=document.createElement("a");link.href=url;link.download="ANIMACUAN-"+String(episodeTitle||source.title||"Video").replace(/[^a-zA-Z0-9_-]+/g,"-")+"-"+new Date().toISOString().slice(0,10)+".mp4";document.body.appendChild(link);link.click();link.remove();await new Promise(r=>setTimeout(r,1000));URL.revokeObjectURL(url);status("Render selesai. Unduhan MP4 sudah dimulai.");}
    else throw new Error("Browser tidak mengembalikan file MP4.");
  }catch(error){if(message)message.textContent="Render gagal: "+(error?.message||error);console.error("[ANIMACUAN RENDER]",error);}
  finally{if(logo)try{logo.close();}catch{}if(button){button.dataset.busy="0";button.disabled=false;}}
}

function initRenderEngine() {
  const button = $("exportButton"), message = $("exportMessage");
  if (!button) return;
  button.disabled = false;
  button.querySelector("small")?.remove();
  button.addEventListener("click", () => startRender());
  window.ANIMACUAN_RENDER_EPISODE = (key, title, trigger) => startRender(key, title, trigger);
  if (message) message.textContent = "Renderer lokal siap. Video Narasi akan disimpan sebagai MP4.";
}
initRenderEngine();
