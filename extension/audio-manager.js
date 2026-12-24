(()=>{'use strict';
const API='http://127.0.0.1:8765',PLAN_KEY='animacuan_audio_plan_v1';
const $=s=>document.querySelector(s);
let libraries={music:[],sfx:[]},plans={music:[],sfx:[]},busy={music:false,sfx:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function setStatus(message,error=false){const el=$('#audioStatus');if(el){el.textContent=message;el.style.color=error?'#e36b6b':'';}}
function readPlan(){try{const v=JSON.parse(localStorage.getItem(PLAN_KEY)||'{}');plans={music:Array.isArray(v.music)?v.music.map(x=>({...x,applied:Boolean(x.applied&&x.libraryFile)})):[],sfx:Array.isArray(v.sfx)?v.sfx.map(x=>({...x,applied:Boolean(x.applied&&x.libraryFile)})):[]};}catch{plans={music:[],sfx:[]};}}
function reconcilePlansWithLibrary(){for(const type of ['music','sfx']){const names=new Set((libraries[type]||[]).map(x=>x.fileName));plans[type]=(plans[type]||[]).map(x=>{if(x.libraryFile&&!names.has(x.libraryFile))return {...x,libraryFile:null,applied:false,downloadError:'File tidak ditemukan di Library lokal.'};if(!x.libraryFile&&x.applied)return {...x,applied:false};return x;});}savePlan();}
function savePlan(){localStorage.setItem(PLAN_KEY,JSON.stringify(plans));}
async function scanLibrary(type){
 const r=await fetch(API+'/audio/library?type='+type,{cache:'no-store'});
 const d=await r.json();if(!r.ok||!d.ok)throw Error(d.message||'Gagal memeriksa Library '+type);
 libraries[type]=Array.isArray(d.files)?d.files:[];
 const el=$(type==='music'?'#audioMusicLibraryStatus':'#audioSfxLibraryStatus');
 if(el)el.textContent='Library '+(type==='music'?'Musik':'SFX')+' diperiksa otomatis: '+libraries[type].length+' file offline ditemukan. Lokasi: E:\\ANIMACUAN\\library\\audio\\'+type;
}

const MIXKIT_URLS = {
 music: 'https://mixkit.co/free-stock-music/',
 sfx: 'https://mixkit.co/free-sound-effects/'
};
function renderResults(type){
 const target=$(type==='music'?'#audioMusicResults':'#audioSfxResults');if(!target)return;
 const list=plans[type]||[];
 if(!list.length){target.innerHTML='<p class="hint">Belum ada rekomendasi. Jalankan analisis otomatis.</p>';return;}
 target.innerHTML=list.map((x,i)=>'<article class="audio-recommendation '+(x.applied?'audio-applied':'')+'">'+
 '<strong>'+esc(x.title||'Rekomendasi audio')+'</strong>'+
 '<p>'+esc(x.placement||x.scene||x.action||'Penempatan mengikuti kebutuhan cerita.')+'</p>'+
 '<p>'+esc(x.reason||x.emotion||'Dipilih berdasarkan konteks naskah.')+'</p>'+
 '<p class="audio-rec-meta">'+(x.libraryFile?'FILE OFFLINE: '+esc(x.libraryFile):(x.downloadError?'IMPOR GAGAL: '+esc(x.downloadError):'FILE BELUM ADA DI LIBRARY'))+(x.volumeDb!==undefined?' · Level '+esc(x.volumeDb)+' dB':'')+(x.license?' · '+esc(x.license):'')+'</p>'+
 (x.applied?'<p class="audio-rec-meta">✓ DITERAPKAN KE RENCANA AUDIO</p>':'')+
 '<div class="audio-recommendation-actions">'+
 '<button class="primary" type="button" data-audio-apply="'+i+'" '+(x.applied?'disabled':'')+'>'+(x.libraryFile?'TERAPKAN':'UNDUH & TERAPKAN')+'</button>'+
 '</div></article>').join('');
 target.querySelectorAll('[data-audio-apply]').forEach(b=>b.addEventListener('click',()=>downloadAndApply(type,Number(b.dataset.audioApply))));
}
async function importMixkitFile(type,index){
 const item=plans[type]?.[index];if(!item||item.applied)return;
 const fileInput=document.createElement('input');
 fileInput.type='file';fileInput.accept='audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/flac,.mp3,.wav,.ogg,.oga,.opus,.m4a,.aac,.flac';
 fileInput.onchange=async()=>{
  const file=fileInput.files?.[0];if(!file)return;
  if(file.size>40*1024*1024){setStatus('File melebihi batas 40 MB.',true);return;}
  const itemPageUrl=prompt('Tempel URL halaman aset Mixkit yang kamu unduh (bukan URL file).',MIXKIT_URLS[type]);
  if(itemPageUrl===null)return;
  if(!/^https:\/\/mixkit\.co\//i.test(itemPageUrl.trim())){setStatus('URL sumber harus berasal dari mixkit.co.',true);return;}
  if(!confirm('Pastikan item ini memakai Free License untuk '+(type==='music'?'Stock Music':'Sound Effects')+'. Lanjutkan impor?'))return;
  setStatus('Mengimpor '+file.name+' ke Library lokal...');
  try{
   const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('File tidak dapat dibaca.'));reader.readAsDataURL(file);
   });
   const dataBase64=dataUrl.split(',')[1]||'';
   const sourceUrl=itemPageUrl.trim();
   const response=await fetch(API+'/audio/import-mixkit',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({type,fileName:file.name,title:item.title||file.name,artist:item.attribution||'',sourceUrl,licenseConfirmed:true,dataBase64}),
    signal:AbortSignal.timeout(120000)
   });
   const result=await response.json();if(!response.ok||!result.ok)throw Error(result.message||'Impor Mixkit gagal.');
   libraries[type]=Array.isArray(result.library)?result.library:await (async()=>{await scanLibrary(type);return libraries[type];})();
   if(!libraries[type].some(x=>x.fileName===result.fileName))throw Error('File tersimpan tetapi belum terverifikasi di Library.');
   item.libraryFile=result.fileName;item.license='Mixkit Free License';item.sourceUrl=sourceUrl;item.downloadError=null;item.applied=true;
   savePlan();renderResults(type);
   setStatus('BERHASIL: '+result.fileName+' sudah masuk Library '+(type==='music'?'Musik':'SFX')+' dan diterapkan ke rencana audio.');
  }catch(error){item.applied=false;item.downloadError=error.message;savePlan();renderResults(type);setStatus('IMPOR MIXKIT GAGAL: '+error.message,true);}
 };
 fileInput.click();
}
async function downloadAndApply(type,index){
 const item=plans[type]?.[index];if(!item||item.applied)return;
 const exists=item.libraryFile&&(libraries[type]||[]).some(x=>x.fileName===item.libraryFile);
 if(exists){
  item.applied=true;item.downloadError=null;savePlan();renderResults(type);
  setStatus((type==='music'?'Musik':'SFX')+' diterapkan dari Library lokal: '+item.libraryFile);
  return;
 }
 const button=$((type==='music'?'#audioMusicResults':'#audioSfxResults')+' [data-audio-apply="'+index+'"]');
 if(button){button.disabled=true;button.textContent='MENCARI & MENGUNDUH...';}
 setStatus('Mencari audio berlisensi melalui Openverse. Jika tidak tersedia, ANIMACUAN mencoba Wikimedia Commons...');
 try{
  const response=await fetch(API+'/audio/download',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({type,items:[{...item,libraryFile:null}]}),
   signal:AbortSignal.timeout(180000)
  });
  const result=await response.json();
  const outcome=Array.isArray(result.results)?result.results[0]:null;
  if(!response.ok&&!outcome)throw Error(result.message||'Layanan unduh audio gagal.');
  if(!outcome?.ok)throw Error(outcome?.error||result.message||'Tidak ditemukan audio legal yang dapat diunduh.');
  libraries[type]=Array.isArray(result.library)?result.library:await (async()=>{await scanLibrary(type);return libraries[type];})();
  if(!libraries[type].some(x=>x.fileName===outcome.fileName))throw Error('Unduhan selesai tetapi file belum terverifikasi di Library lokal.');
  item.libraryFile=outcome.fileName;item.license=outcome.license||null;
  item.sourceUrl=outcome.sourceUrl||null;item.attribution=outcome.attribution||item.attribution||null;
  item.downloadError=null;item.applied=true;
  savePlan();renderResults(type);
  setStatus('BERHASIL: '+outcome.fileName+' diunduh, diverifikasi, dan diterapkan ke rencana '+(type==='music'?'Musik':'SFX')+'.');
 }catch(error){
  item.applied=false;item.downloadError=error.message;savePlan();renderResults(type);
  setStatus('UNDUH AUDIO GAGAL: '+error.message,true);
 }
}
function getScripts(){
 let script='',voice='',source=null;
 // Ambil sumber resmi dari pengelola naskah, termasuk seluruh episode serial.
 try{
  if(typeof getVoiceOverSource==='function')source=getVoiceOverSource();
  if(source?.type==='serial'&&Array.isArray(source.episodes)){
   script=source.episodes.map(ep=>'EPISODE '+(ep.episode||'')+' — '+(ep.title||'')+'\\n'+String(ep.script||'')).join('\\n\\n');
  }else if(source?.script)script=String(source.script).trim();
  else if(typeof getVoiceOverSourceText==='function')script=String(getVoiceOverSourceText()||'').trim();
 }catch(error){console.warn('[ANIMACUAN AUDIO] Sumber naskah belum dapat dibaca:',error);}
 // Untuk naskah tunggal, utamakan teks terbaru yang sedang diedit di editor utama.
 if(source?.type!=='serial'){
  const mainEditor=String($('#script')?.value||'').trim();
  if(mainEditor)script=mainEditor;
 }
 // Gunakan VO yang sudah dibersihkan/diedit bila tersedia; jika belum, naskah cerita menjadi acuan VO.
 voice=String($('#voiceOverScript')?.value||'').trim();
 if(!voice){
  try{if(typeof getVoiceOverScript==='function')voice=String(getVoiceOverScript()||'').trim();}catch{}
 }
 if(!script)script=voice;
 return {script,voiceScript:voice||script};
}
async function analyze(type){
 if(busy[type]){setStatus('Analisis '+(type==='music'?'Musik':'SFX')+' masih berjalan. Tunggu sampai selesai.');return;}
 const enabled=$(type==='music'?'#audioMusicEnabled':'#audioSfxEnabled');
 if(!enabled?.checked){setStatus('Centang Aktifkan '+(type==='music'?'Musik':'SFX')+' terlebih dahulu.',true);return;}
 const data=getScripts();if(!data.script){setStatus('Naskah belum tersedia. Susun atau tempel naskah terlebih dahulu.',true);return;}
 busy[type]=true;const btn=$(type==='music'?'#audioMusicAnalyze':'#audioSfxAnalyze');
 if(btn){btn.disabled=true;btn.textContent='SEDANG MENGANALISIS...';}
 setStatus('AI sedang membaca naskah, VO, dan memeriksa Library '+(type==='music'?'Musik':'SFX')+' offline...');
 try{
   const response=await fetch(API+'/audio/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type,script:data.script,voiceScript:data.voiceScript,provider:'gemini'}),signal:AbortSignal.timeout(210000)});
   const result=await response.json();if(!response.ok||!result.ok)throw Error(result.message||'Analisis audio gagal.');
   plans[type]=(Array.isArray(result.analysis?.items)?result.analysis.items:[]).map(x=>({...x,type,applied:false}));
   libraries[type]=Array.isArray(result.library)?result.library:libraries[type];
   reconcilePlansWithLibrary();renderResults(type);
   const missing=plans[type].filter(x=>!x.libraryFile).length;
   if(!plans[type].length){
     setStatus(type==='music'
       ? 'Analisis Musik selesai, tetapi AI belum menemukan momen yang direkomendasikan. Periksa hasil analisis atau coba jalankan kembali.'
       : 'Analisis SFX selesai, tetapi belum ada rekomendasi. Versi analisis ini sudah mencari ambience lokasi dan bunyi tindakan tersirat; periksa apakah naskah memuat petunjuk lokasi, waktu, aktivitas, atau suasana yang dapat diberi efek suara.');
   }else{
     setStatus('Analisis '+(type==='music'?'Musik':'SFX')+' selesai: '+plans[type].length+' rekomendasi. '+(missing?missing+' kebutuhan belum memiliki file offline yang cocok.':'Semua rekomendasi memiliki kandidat file offline.'));
   }
 }catch(e){setStatus('Gagal menganalisis: '+e.message,true);}
 finally{busy[type]=false;if(btn){btn.disabled=!enabled.checked;btn.textContent=type==='music'?'MUSIC OTOMATIS':'SFX OTOMATIS';}}
}
function bind(){
 const musicOptIn=$('#audioMusicEnabled'),sfxOptIn=$('#audioSfxEnabled');
 const musicButton=$('#audioMusicAnalyze'),sfxButton=$('#audioSfxAnalyze');
 if(musicOptIn&&musicButton)musicOptIn.addEventListener('change',e=>{musicButton.disabled=!e.target.checked;});
 if(sfxOptIn&&sfxButton)sfxOptIn.addEventListener('change',e=>{sfxButton.disabled=!e.target.checked;});
}
// Tangkap klik dari level dokumen agar tombol Music tetap terlayani meski listener elemen gagal terpasang.
document.addEventListener('click',event=>{
 const target=event.target;
 const button=target?.closest?.('#audioMusicAnalyze, #audioSfxAnalyze');
 if(!button)return;
 const type=button.id==='audioMusicAnalyze'?'music':'sfx';
 event.preventDefault();
 event.stopImmediatePropagation();
 setStatus('Perintah '+(type==='music'?'MUSIC':'SFX')+' OTOMATIS diterima. Menyiapkan analisis...');
 analyze(type);
},true);
window.ANIMACUAN_AUDIO={getPlan:()=>JSON.parse(JSON.stringify(plans)),render:()=>{renderResults('music');renderResults('sfx');},reload:()=>{readPlan();renderResults('music');renderResults('sfx');}};
async function initAudioManager(){
 if(window.__ANIMACUAN_AUDIO_INITIALIZED__)return;
 window.__ANIMACUAN_AUDIO_INITIALIZED__=true;
 readPlan();
 const musicOptIn=$('#audioMusicEnabled'),sfxOptIn=$('#audioSfxEnabled');
 if(musicOptIn)musicOptIn.checked=false;
 if(sfxOptIn)sfxOptIn.checked=false;
 renderResults('music');renderResults('sfx');
 if($('#audioMusicAnalyze'))$('#audioMusicAnalyze').disabled=!musicOptIn?.checked;
 if($('#audioSfxAnalyze'))$('#audioSfxAnalyze').disabled=!sfxOptIn?.checked;
 try{await Promise.all([scanLibrary('music'),scanLibrary('sfx')]);reconcilePlansWithLibrary();renderResults('music');renderResults('sfx');setStatus('Library offline berhasil diperiksa dan status rekomendasi disinkronkan. Pilih Musik atau SFX untuk menjalankan analisis AI.');}
 catch(e){setStatus('Pemeriksaan Library gagal: '+e.message,true);}
}
// Handler dipasang segera: elemen Studio Audio sudah ada di atas tag script ini.
bind();
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initAudioManager,{once:true});
else initAudioManager();
})();