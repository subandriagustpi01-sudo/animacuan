(()=>{'use strict';
const API='http://127.0.0.1:8765',PLAN_KEY='animacuan_audio_plan_v1';
const $=s=>document.querySelector(s);
let libraries={music:[],sfx:[]},plans={music:[],sfx:[]},busy={music:false,sfx:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function setStatus(message,error=false){const el=$('#audioStatus');if(el){el.textContent=message;el.style.color=error?'#e36b6b':'';}}
function libraryEntry(type,fileName){return (libraries[type]||[]).find(x=>x.fileName===fileName)||null;}
function licenseLabel(entry){
 if(!entry)return 'FILE TIDAK DITEMUKAN DI LIBRARY';
 return entry.license ? 'SUMBER: '+String(entry.license) : 'FILE AUDIO LOKAL';
}
function readPlan(){try{const v=JSON.parse(localStorage.getItem(PLAN_KEY)||'{}');plans={music:Array.isArray(v.music)?v.music.map(x=>({...x,applied:Boolean(x.applied&&x.libraryFile)})):[],sfx:Array.isArray(v.sfx)?v.sfx.map(x=>({...x,applied:Boolean(x.applied&&x.libraryFile)})):[]};}catch{plans={music:[],sfx:[]};}}
function reconcilePlansWithLibrary(){for(const type of ['music','sfx']){const entries=new Map((libraries[type]||[]).map(x=>[x.fileName,x]));plans[type]=(plans[type]||[]).map(x=>{if(x.libraryFile&&!entries.has(x.libraryFile))return {...x,libraryFile:null,applied:false,downloadError:'File tidak ditemukan di Library lokal.'};const entry=x.libraryFile?entries.get(x.libraryFile):null;if(entry&&x.applied===false)return {...x};if(!x.libraryFile&&x.applied)return {...x,applied:false};return x;});}savePlan();}
function savePlan(){localStorage.setItem(PLAN_KEY,JSON.stringify(plans));}
async function scanLibrary(type){
 const r=await fetch(API+'/audio/library?type='+type,{cache:'no-store'});
 const d=await r.json();if(!r.ok||!d.ok)throw Error(d.message||'Gagal memeriksa Library '+type);
 libraries[type]=Array.isArray(d.files)?d.files:[];
 const el=$(type==='music'?'#audioMusicLibraryStatus':'#audioSfxLibraryStatus');
 if(el){
  const eligible=libraries[type].filter(x=>x.licenseStatus==='eligible_user_confirmed').length;
  const restricted=libraries[type].filter(x=>x.licenseStatus==='restricted').length;
  const unknown=libraries[type].length-eligible-restricted;
  el.textContent='Library '+(type==='music'?'Musik':'SFX')+' diperiksa: '+libraries[type].length+' file. Layak* '+eligible+' · Perlu verifikasi '+unknown+' · Terbatas '+restricted+'. Lokasi: E:\\ANIMACUAN\\library\\audio\\'+type;
 }
}

function renderResults(type){
 const target=$(type==='music'?'#audioMusicResults':'#audioSfxResults');if(!target)return;
 const list=plans[type]||[];
 if(!list.length){target.innerHTML='<p class="hint">Belum ada rekomendasi. Jalankan analisis otomatis; kebutuhan tanpa file lokal dapat diunduh langsung dari Soundza.</p>';return;}
 target.innerHTML=list.map((x,i)=>'<article class="audio-recommendation '+(x.applied?'audio-applied':'')+'">'+
 '<strong>'+esc(x.title||'Rekomendasi audio')+'</strong>'+
 '<p>'+esc(x.placement||x.scene||x.action||'Penempatan mengikuti kebutuhan cerita.')+'</p>'+
 '<p>'+esc(x.reason||x.emotion||'Dipilih berdasarkan konteks naskah.')+'</p>'+
 '<p class="audio-rec-meta">'+(x.libraryFile?'FILE OFFLINE: '+esc(x.libraryFile):(x.downloadError?'UNDUHAN GAGAL: '+esc(x.downloadError):'FILE BELUM ADA DI LIBRARY'))+(x.volumeDb!==undefined?' · Level '+esc(x.volumeDb)+' dB':'')+(x.license?' · '+esc(x.license):'')+'</p>'+
 (x.libraryFile?'<p class="audio-rec-meta">'+esc(licenseLabel(libraryEntry(type,x.libraryFile)))+'</p>':'')+
 (x.rejectedLibraryFile?'<p class="audio-rec-meta">FILE SEBELUMNYA DITOLAK: '+esc(x.rejectedLibraryFile)+'</p>':'')+
 (x.applied?'<p class="audio-rec-meta">✓ DITERAPKAN KE RENCANA AUDIO</p>':'')+
 (x.libraryFile?'':'<p class="audio-rec-meta">FILE BELUM ADA. Klik UNDUH DARI SOUNDZA untuk mencari dan menyimpan kandidat terbaik otomatis ke Library '+(type==='music'?'Musik':'SFX')+'.</p>')+
 '<div class="audio-recommendation-actions">'+
 '<button class="secondary" type="button" data-audio-download="'+i+'">'+(x.libraryFile?'UNDUH / GANTI FILE':'UNDUH DARI SOUNDZA')+'</button>'+
 '<button class="primary" type="button" data-audio-apply="'+i+'" '+(!x.libraryFile||x.applied?'disabled':'')+'>TERAPKAN</button>'+
 '</div></article>').join('');
 target.querySelectorAll('[data-audio-apply]').forEach(b=>b.addEventListener('click',()=>downloadAndApply(type,Number(b.dataset.audioApply))));
 target.querySelectorAll('[data-audio-download]').forEach(b=>b.addEventListener('click',()=>downloadFromSoundza(type,Number(b.dataset.audioDownload))));
 target.querySelectorAll('[data-audio-replace]').forEach(b=>b.addEventListener('click',()=>findReplacement(type,Number(b.dataset.audioReplace))));
}
async function downloadFromSoundza(type,index){
 const item=plans[type]?.[index];if(!item)return;
 if(busy[type]){setStatus('Tunggu proses audio yang sedang berjalan.',true);return;}
 item.downloadError=null;savePlan();renderResults(type);
 setStatus('Soundza sedang mencari dan mengunduh kandidat terbaik untuk '+(type==='music'?'Musik':'SFX')+'...');
 const buttons=document.querySelectorAll((type==='music'?'#audioMusicResults':'#audioSfxResults')+' [data-audio-download]');
 buttons.forEach(button=>{button.disabled=true;});
 try{
  const response=await fetch(API+'/soundza/download',{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({
    type,query:item.searchTerms||[item.title,item.emotion,item.reason,item.action].filter(Boolean).join(' '),
    title:item.title,action:item.action,placement:item.placement||item.scene||''
   }),
   signal:AbortSignal.timeout(120000)
  });
  const result=await response.json();if(!response.ok||!result.ok)throw Error(result.message||'Unduhan Soundza gagal.');
  libraries[type]=Array.isArray(result.library)?result.library:await (async()=>{await scanLibrary(type);return libraries[type];})();
  if(!libraries[type].some(x=>x.fileName===result.fileName))throw Error('File diterima tetapi belum terverifikasi di Library lokal.');
  item.libraryFile=result.fileName;item.license=result.sound?.license||'Soundza Standard License';
  item.sourceUrl=result.sound?.url||'';item.attribution=result.sound?.attribution||'';
  item.soundzaId=result.sound?.id||'';item.soundzaTitle=result.sound?.title||'';
  item.downloadError=null;item.applied=false;
  savePlan();renderResults(type);
  setStatus('BERHASIL: '+(result.sound?.title||result.fileName)+' tersimpan di Library '+(type==='music'?'Musik':'SFX')+'. Tekan TERAPKAN untuk memasangnya pada rekomendasi.');
 }catch(error){
  item.applied=false;item.downloadError=error.message;savePlan();renderResults(type);
  setStatus('SOUNDZA GAGAL: '+error.message,true);
 }finally{
  const target=$(type==='music'?'#audioMusicResults':'#audioSfxResults');
  target?.querySelectorAll('[data-audio-download]').forEach(button=>button.disabled=false);
 }
}
function findReplacement(type,index){
 const item=plans[type]?.[index];if(!item)return;
 const current=item.libraryFile;
 const eligible=(libraries[type]||[]).filter(x=>x.fileName!==current);
 if(!eligible.length){
  item.applied=false;item.rejectedLibraryFile=current||item.rejectedLibraryFile||null;item.libraryFile=null;item.licenseWarning='Tidak ada pengganti terverifikasi di Library.';
  savePlan();renderResults(type);
  setStatus('Tidak ada pengganti lain di Library '+(type==='music'?'Musik':'SFX')+'. Gunakan UNDUH DARI SOUNDZA pada rekomendasi untuk mengambil file baru secara otomatis.',true);
  return;
 }
 const words=String([item.title,item.placement,item.scene,item.action,item.reason,item.emotion].filter(Boolean).join(' ')).toLowerCase().match(/[a-z0-9]{4,}/g)||[];
 const ranked=eligible.map(entry=>{
  const name=String(entry.fileName||'').toLowerCase();
  const score=words.reduce((n,w)=>n+(name.includes(w)?1:0),0);
  return {entry,score};
 }).sort((x,y)=>y.score-x.score);
 const best=ranked[0].entry;
 item.libraryFile=best.fileName;item.applied=false;item.downloadError=null;item.licenseWarning=null;
 item.replacementFoundAt=new Date().toISOString();
 savePlan();renderResults(type);
 setStatus('Pengganti ditemukan di Library '+(type==='music'?'Musik':'SFX')+': '+best.fileName+'. Periksa kecocokannya, lalu tekan TERAPKAN.');
}
function downloadAndApply(type,index){
 const item=plans[type]?.[index];if(!item||item.applied)return;
 const entry=item.libraryFile?libraryEntry(type,item.libraryFile):null;
 if(!entry){item.libraryFile=null;item.applied=false;savePlan();renderResults(type);setStatus('File tidak tersedia. Klik UNDUH DARI SOUNDZA untuk mengunduh otomatis ke Library '+(type==='music'?'Musik':'SFX')+'.',true);return;}
 item.applied=true;item.downloadError=null;item.licenseWarning=null;savePlan();renderResults(type);
 setStatus((type==='music'?'Musik':'SFX')+' diterapkan dari Library lokal: '+item.libraryFile);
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
async function checkSoundzaKeyStatus(){
 const status=$('#soundzaKeyStatus');if(!status)return;
 try{
  const response=await fetch(API+'/soundza/status',{cache:'no-store'});
  const result=await response.json();
  if(!response.ok||!result.ok)throw Error(result.message||'Status Soundza tidak dapat diperiksa.');
  status.textContent=result.configured?'API Key Soundza aktif dan tersimpan terenkripsi di Local Engine.':'API Key Soundza belum disimpan. Masukkan key pada kolom di atas.';
 }catch(error){status.textContent='Local Engine belum dapat memeriksa Soundza: '+error.message;}
}
async function saveSoundzaKey(){
 const input=$('#soundzaApiKeyInput'),button=$('#soundzaSaveKeyButton'),status=$('#soundzaKeyStatus');
 const apiKey=String(input?.value||'').trim();
 if(!apiKey){if(status)status.textContent='Tempel API Key Soundza terlebih dahulu.';return;}
 if(button){button.disabled=true;button.textContent='MENGUJI API KEY...';}
 if(status)status.textContent='Menguji API Key ke Soundza, lalu menyimpan secara terenkripsi...';
 try{
  const response=await fetch(API+'/soundza/key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey}),signal:AbortSignal.timeout(30000)});
  const result=await response.json();if(!response.ok||!result.ok)throw Error(result.message||'API Key Soundza tidak valid.');
  if(input)input.value='';
  if(status)status.textContent='BERHASIL: API Key Soundza valid dan tersimpan terenkripsi di Windows DPAPI.';
 }catch(error){if(status)status.textContent='GAGAL: '+error.message;}
 finally{if(button){button.disabled=false;button.textContent='UJI & SIMPAN API KEY';}}
}
function bind(){
 const soundzaSaveButton=$('#soundzaSaveKeyButton');
 if(soundzaSaveButton)soundzaSaveButton.addEventListener('click',saveSoundzaKey);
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
 checkSoundzaKeyStatus();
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