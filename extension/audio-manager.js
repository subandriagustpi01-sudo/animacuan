(()=>{'use strict';
const API='http://127.0.0.1:8765',PLAN_KEY='animacuan_audio_plan_v1';
const $=s=>document.querySelector(s);
let libraries={music:[],sfx:[]},plans={music:[],sfx:[]},busy={music:false,sfx:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function setStatus(message,error=false){const el=$('#audioStatus');if(el){el.textContent=message;el.style.color=error?'#e36b6b':'';}}
function libraryEntry(type,fileName){return (libraries[type]||[]).find(x=>x.fileName===fileName)||null;}
function licenseLabel(entry){
 if(!entry)return 'FILE TIDAK DITEMUKAN DI LIBRARY';
 if(entry.licenseStatus==='eligible_user_confirmed')return 'LAYAK DIGUNAKAN* — Free License dikonfirmasi pengguna';
 if(entry.licenseStatus==='restricted')return 'JANGAN DIGUNAKAN — Restricted License';
 return 'PERLU VERIFIKASI — bukti Free License belum lengkap';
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

const MIXKIT_URLS = {
 music: 'https://mixkit.co/free-stock-music/',
 sfx: 'https://mixkit.co/free-sound-effects/'
};
function renderResults(type){
 const target=$(type==='music'?'#audioMusicResults':'#audioSfxResults');if(!target)return;
 const list=plans[type]||[];
 if(!list.length){target.innerHTML='<p class="hint">Belum ada rekomendasi. Jalankan analisis otomatis; jika AI merekomendasikan audio tanpa file lokal, gunakan tautan Mixkit pada bagian ini.</p>';return;}
 target.innerHTML=list.map((x,i)=>'<article class="audio-recommendation '+(x.applied?'audio-applied':'')+'">'+
 '<strong>'+esc(x.title||'Rekomendasi audio')+'</strong>'+
 '<p>'+esc(x.placement||x.scene||x.action||'Penempatan mengikuti kebutuhan cerita.')+'</p>'+
 '<p>'+esc(x.reason||x.emotion||'Dipilih berdasarkan konteks naskah.')+'</p>'+
 '<p class="audio-rec-meta">'+(x.libraryFile?'FILE OFFLINE: '+esc(x.libraryFile):(x.downloadError?'IMPOR GAGAL: '+esc(x.downloadError):'FILE BELUM ADA DI LIBRARY'))+(x.volumeDb!==undefined?' · Level '+esc(x.volumeDb)+' dB':'')+(x.license?' · '+esc(x.license):'')+'</p>'+
 (x.libraryFile?'<p class="audio-rec-meta">'+esc(licenseLabel(libraryEntry(type,x.libraryFile)))+'</p>':'')+
 (x.rejectedLibraryFile?'<p class="audio-rec-meta">FILE SEBELUMNYA DITOLAK: '+esc(x.rejectedLibraryFile)+'</p>':'')+
 (x.applied?'<p class="audio-rec-meta">✓ DITERAPKAN KE RENCANA AUDIO</p>':'')+
 (x.libraryFile?'':'<p class="audio-rec-meta">FILE BELUM ADA. Unduh manual dari Mixkit, lalu impor ke Library '+(type==='music'?'Musik':'SFX')+'.</p>')+
 '<div class="audio-recommendation-actions">'+
 (x.libraryFile?'<button class="primary" type="button" data-audio-apply="'+i+'" '+(x.applied?'disabled':'')+'>TERAPKAN DARI LIBRARY</button>':'<button class="primary" type="button" data-audio-import="'+i+'">IMPOR FILE MIXKIT</button>')+
 '</div></article>').join('');
 target.querySelectorAll('[data-audio-apply]').forEach(b=>b.addEventListener('click',()=>downloadAndApply(type,Number(b.dataset.audioApply))));
 target.querySelectorAll('[data-audio-import]').forEach(b=>b.addEventListener('click',()=>importMixkitFile(type,Number(b.dataset.audioImport))));
 target.querySelectorAll('[data-audio-replace]').forEach(b=>b.addEventListener('click',()=>findReplacement(type,Number(b.dataset.audioReplace))));
}
async function importMixkitFile(type,index){
 const item=plans[type]?.[index]||{title:'Audio Mixkit'};if(item.applied)return;
 const fileInput=document.createElement('input');
 fileInput.type='file';fileInput.accept='audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/flac,.mp3,.wav,.ogg,.oga,.opus,.m4a,.aac,.flac';
 fileInput.onchange=async()=>{
  const file=fileInput.files?.[0];if(!file)return;
  if(file.size>40*1024*1024){setStatus('File melebihi batas 40 MB.',true);return;}
  const itemPageUrl=prompt('Tempel URL halaman aset Mixkit yang kamu unduh (bukan URL file).',MIXKIT_URLS[type]);
  if(itemPageUrl===null)return;
  if(!/^https:\/\/mixkit\.co\//i.test(itemPageUrl.trim())){setStatus('URL sumber harus berasal dari mixkit.co.',true);return;}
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
   item.libraryFile=result.fileName;item.license='Mixkit';item.sourceUrl=sourceUrl;item.downloadError=null;item.applied=true;
   savePlan();renderResults(type);
   setStatus('BERHASIL: '+result.fileName+' sudah masuk Library '+(type==='music'?'Musik':'SFX')+' dan diterapkan ke rencana audio.');
  }catch(error){item.applied=false;item.downloadError=error.message;savePlan();renderResults(type);setStatus('IMPOR MIXKIT GAGAL: '+error.message,true);}
 };
 fileInput.click();
}
function findReplacement(type,index){
 const item=plans[type]?.[index];if(!item)return;
 const current=item.libraryFile;
 const eligible=(libraries[type]||[]).filter(x=>x.fileName!==current);
 if(!eligible.length){
  item.applied=false;item.rejectedLibraryFile=current||item.rejectedLibraryFile||null;item.libraryFile=null;item.licenseWarning='Tidak ada pengganti terverifikasi di Library.';
  savePlan();renderResults(type);
  setStatus('Tidak ada pengganti yang lolos pemeriksaan di Library '+(type==='music'?'Musik':'SFX')+'. Halaman Mixkit dibuka; pilih aset Free License yang sesuai, unduh manual, lalu impor untuk diperiksa.',true);
  window.open(MIXKIT_URLS[type],'_blank','noopener');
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
 setStatus('Pengganti ditemukan di Library '+(type==='music'?'Musik':'SFX')+': '+best.fileName+'. Periksa kecocokannya, lalu tekan TERAPKAN DARI LIBRARY.');
}
function downloadAndApply(type,index){
 const item=plans[type]?.[index];if(!item||item.applied)return;
 const entry=item.libraryFile?libraryEntry(type,item.libraryFile):null;
 if(!entry){item.libraryFile=null;item.applied=false;savePlan();renderResults(type);setStatus('File tidak tersedia. Unduh manual dari Mixkit, lalu impor ke Library '+(type==='music'?'Musik':'SFX')+'.',true);return;}
 item.applied=true;item.downloadError=null;item.licenseWarning=null;savePlan();renderResults(type);
 setStatus((type==='music'?'Musik':'SFX')+' diterapkan dari Library lokal: '+item.libraryFile);
}
async function autoApplyQueue(type){
 if(busy[type+'_queue']){setStatus('Antrean '+(type==='music'?'Musik':'SFX')+' sedang berjalan.');return;}
 const list=plans[type]||[];
 if(!list.length){setStatus('Belum ada rekomendasi '+(type==='music'?'Musik':'SFX')+'. Jalankan analisis terlebih dahulu.',true);return;}
 busy[type+'_queue']=true;
 const button=$(type==='music'?'#audioMusicAutoApply':'#audioSfxAutoApply');
 if(button){button.disabled=true;button.textContent='ANTREAN BERJALAN...';}
 let ok=0,failed=0;
 try{
  for(let i=0;i<list.length;i++){
   const item=list[i];
   setStatus('['+(i+1)+'/'+list.length+'] Memproses '+(type==='music'?'Musik':'SFX')+': '+(item.title||'Rekomendasi')+'...');
   try{
    let entry=item.libraryFile?libraryEntry(type,item.libraryFile):null;
    if(!entry){
     const words=String([item.title,item.placement,item.scene,item.action,item.reason,item.emotion].filter(Boolean).join(' ')).toLowerCase().match(/[a-z0-9]{3,}/g)||[];
     const ranked=(libraries[type]||[]).map(file=>{
      const name=String(file.fileName||'').toLowerCase();
      return {file,score:words.reduce((n,w)=>n+(name.includes(w)?1:0),0)};
     }).sort((x,y)=>y.score-x.score);
     if(ranked.length&&ranked[0].score>0){entry=ranked[0].file;item.libraryFile=entry.fileName;}
    }
    if(!entry)throw Error('Tidak ada file yang cocok di Library. Unduh manual dari Mixkit lalu impor.');
    item.applied=true;item.downloadError=null;item.licenseWarning=null;ok++;
   }catch(error){item.applied=false;item.downloadError=error.message;failed++;}
   savePlan();renderResults(type);
   if(i<list.length-1)await new Promise(resolve=>setTimeout(resolve,3000));
  }
  setStatus('ANTREAN '+(type==='music'?'MUSIK':'SFX')+' SELESAI. Berhasil: '+ok+' · Gagal/perlu impor manual: '+failed+'.');
 }finally{
  busy[type+'_queue']=false;
  if(button){button.disabled=false;button.textContent='TERAPKAN OTOMATIS';}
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
 $('#audioMusicAutoApply')?.addEventListener('click',()=>autoApplyQueue('music'));
 $('#audioSfxAutoApply')?.addEventListener('click',()=>autoApplyQueue('sfx'));
 if(musicOptIn&&musicButton)musicOptIn.addEventListener('change',e=>{musicButton.disabled=!e.target.checked;});
 $('#audioMusicImport')?.addEventListener('click',()=>importMixkitFile('music',-1));
 $('#audioSfxImport')?.addEventListener('click',()=>importMixkitFile('sfx',-1));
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