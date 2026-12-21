// Publisher all-features UI: 1-click 5-platform, compression, 3-month schedule, best-time,
// skip, cloud delete, comment/DM inbox, first comment, caption templates, AI rescheduler,
// Telegram bot, Muse connect. Backend: promosibd-api /api/publisher/*
(function(){
const API='https://promosibd-api.promosibd.workers.dev/api/publisher';
const PLATFORMS=['youtube','facebook','instagram','tiktok','bilibili'];
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let compressed=false,mediaSize=null;
function pin(){return localStorage.getItem('publisher_pin')||'';}
async function api(path,method,body){
 const r=await fetch(API+path,{method:method||'GET',headers:{'content-type':'application/json','x-publisher-pin':pin()},body:body?JSON.stringify(body):undefined});
 const j=await r.json().catch(()=>({ok:false,error:'bad_json'}));
 if(r.status===401){const p=prompt('Publisher PIN required');if(p){localStorage.setItem('publisher_pin',p);return api(path,method,body);}}
 return j;
}
const css='.pf{max-width:1100px;margin:24px auto;padding:18px;background:#101827;color:#e5e7eb;border:1px solid #263449;border-radius:16px;font-family:system-ui}.pf h2{margin:0 0 6px}.pf .sub{color:#94a3b8;font-size:13px}.pf .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:12px 0}.pf input,.pf textarea,.pf select{width:100%;box-sizing:border-box;background:#0b1220;color:#e5e7eb;border:1px solid #334155;border-radius:10px;padding:9px}.pf button{background:#2563eb;color:#fff;border:0;border-radius:10px;padding:9px 12px;cursor:pointer;margin:3px}.pf button.alt{background:#334155}.pf button.danger{background:#b91c1c}.pf button.go{background:#16a34a}.pf .chip{display:inline-block;background:#1e293b;border-radius:999px;padding:4px 10px;margin:3px;font-size:12px}.pf .item{border:1px solid #263449;border-radius:12px;padding:10px;margin:8px 0}.pf pre{white-space:pre-wrap;background:#0b1220;padding:10px;border-radius:10px;max-height:260px;overflow:auto;font-size:12px}.pf label{font-size:13px;color:#cbd5e1}';
const style=document.createElement('style');style.textContent=css;document.head.appendChild(style);
const sec=document.createElement('section');sec.className='pf';sec.id='publisher-features';
const maxDate=new Date(Date.now()+92*864e5).toISOString().slice(0,16);
sec.innerHTML='<h2>Publisher - All Features</h2><div class="sub">1-click 5 platform (YouTube, Facebook, Instagram, TikTok, Bilibili) - compression - 3-month schedule - best-time analytics - skip - cloud delete - comment inbox - DM inbox - first comment - caption template - AI rescheduler - Telegram bot - Muse connect</div>'
+'<div id="pf-status">Loading status...</div>'
+'<div class="grid">'
+'<label>Channel<input id="pf-channel" value="babutv" list="pf-channels"><datalist id="pf-channels"><option value="babutv"><option value="kobiyal"><option value="promosibd"><option value="lclbiz"><option value="cmsa"><option value="sumon"></datalist></label>'
+'<label>Title<input id="pf-title" placeholder="Video title"></label>'
+'<label>Media URL (public direct link)<input id="pf-media" placeholder="https://.../video.mp4"></label>'
+'<label>Schedule (max 3 months)<input id="pf-when" type="datetime-local" max="'+maxDate+'"></label>'
+'</div>'
+'<div class="grid"><label>Caption<textarea id="pf-caption" rows="4" placeholder="Caption + hashtags"></textarea></label>'
+'<label>First comment<textarea id="pf-first" rows="4" placeholder="Posted automatically after publish (YouTube/Facebook)"></textarea></label></div>'
+'<div>'+PLATFORMS.map(p=>'<label class="chip"><input type="checkbox" class="pf-plat" value="'+p+'" checked> '+p+'</label>').join('')+'</div>'
+'<div class="grid"><label>Caption template<select id="pf-template"><option value="">- choose template -</option></select></label>'
+'<label>Compression: choose image/video<input id="pf-file" type="file" accept="image/*,video/*"></label></div>'
+'<div id="pf-compress-out" class="sub"></div>'
+'<div><button class="go" id="pf-publish">1-Click Publish (5 platform)</button><button id="pf-save">Save to 3-Month Schedule</button>'
+'<button class="alt" id="pf-ai-caption">Muse: Caption + First Comment</button><button class="alt" id="pf-save-template">Save Caption Template</button>'
+'<button class="alt" id="pf-best">Best-Time Analytics</button><button class="alt" id="pf-ai-all">AI Reschedule All Queued</button></div>'
+'<h3>3-Month Schedule / Queue</h3><div id="pf-items">Loading...</div>'
+'<h3>Comment Inbox + DM Inbox</h3><div><button id="pf-sync">Sync Inbox (Facebook + YouTube)</button><button class="alt" data-inbox="comment">Comments</button><button class="alt" data-inbox="dm">DMs</button><button class="alt" data-inbox="">All</button></div><div id="pf-inbox"></div>'
+'<h3>Telegram Bot + Muse Connect + PIN</h3><div class="grid">'
+'<label>Telegram bot token<input id="pf-tg-token" type="password" placeholder="123456:ABC..."></label>'
+'<label>Telegram chat ID<input id="pf-tg-chat" placeholder="-100..."></label>'
+'<label>Muse API key<input id="pf-claude-key" type="password" placeholder="sk-ant-... (blank = keep existing)"></label>'
+'<label>Publisher PIN (protect publish/delete)<input id="pf-pin" type="password" placeholder="set a PIN"></label></div>'
+'<div><button id="pf-config">Save + Set Telegram Webhook</button><button class="alt" id="pf-tg-test">Test Telegram</button></div>'
+'<pre id="pf-log"></pre>';
(document.querySelector('main')||document.body).appendChild(sec);
const $=id=>document.getElementById(id);
const log=o=>{$('pf-log').textContent=(typeof o==='string'?o:JSON.stringify(o,null,2));};
function form(){
 const when=$('pf-when').value;
 return {channel:$('pf-channel').value.trim(),title:$('pf-title').value.trim(),caption:$('pf-caption').value,first_comment:$('pf-first').value,media_url:$('pf-media').value.trim(),scheduled_at:when?new Date(when).toISOString():null,platforms:[...document.querySelectorAll('.pf-plat:checked')].map(x=>x.value),compressed:compressed,media_size:mediaSize};
}
async function loadStatus(){
 const j=await api('/features');
 if(!j.ok){$('pf-status').textContent='Backend: '+JSON.stringify(j);return;}
 $('pf-status').innerHTML=Object.entries(j.platforms).map(([k,v])=>'<span class="chip">'+k+': '+(v.connected?'connected':'pending connect')+'</span>').join('')
 +'<span class="chip">Telegram: '+(j.features.telegram_bot?'connected':'not set')+'</span><span class="chip">Muse: '+(j.features.claude_connect?'connected':'not set')+'</span><span class="chip">PIN: '+(j.features.pin_set?'set':'not set - set one below')+'</span>';
}
async function loadItems(){
 const j=await api('/items');const box=$('pf-items');
 if(!j.ok){box.textContent=JSON.stringify(j);return;}
 if(!j.items.length){box.innerHTML='<div class="sub">No scheduled items yet. Save one above (up to 3 months ahead).</div>';return;}
 box.innerHTML=j.items.map(i=>'<div class="item"><b>#'+i.id+' '+esc(i.title)+'</b> <span class="chip">'+esc(i.status)+(i.skip?' / skipped':'')+'</span><span class="chip">'+esc(i.channel)+'</span><span class="chip">'+esc(i.scheduled_at||'no date')+'</span><span class="chip">'+esc(i.platforms)+'</span>'+(i.compressed?'<span class="chip">compressed</span>':'')
 +'<div><button class="go" data-act="publish" data-id="'+i.id+'">1-Click Publish</button><button class="alt" data-act="skip" data-id="'+i.id+'">'+(i.skip?'Unskip':'Skip')+'</button><button class="alt" data-act="ai" data-id="'+i.id+'">AI Reschedule</button><button class="danger" data-act="delete" data-id="'+i.id+'">Cloud Delete</button></div>'
 +(i.results?'<div class="sub">'+esc(i.results)+'</div>':'')+'</div>').join('');
 box.querySelectorAll('button[data-act]').forEach(b=>b.onclick=async()=>{
  const id=b.dataset.id;
  if(b.dataset.act==='publish'){if(!confirm('Publish item #'+id+' now to selected platforms?'))return;log(await api('/items/'+id+'/publish','POST',{}));}
  if(b.dataset.act==='skip')log(await api('/items/'+id+'/skip','POST',{skip:b.textContent==='Skip'}));
  if(b.dataset.act==='ai')log(await api('/items/'+id+'/reschedule','POST',{ai:true}));
  if(b.dataset.act==='delete'){if(!confirm('Cloud delete item #'+id+'? This removes the cloud record.'))return;log(await api('/items/'+id,'DELETE')) ;}
  loadItems();loadStatus();
 });
}
async function loadTemplates(){
 const j=await api('/templates');const sel=$('pf-template');
 sel.innerHTML='<option value="">- choose template -</option>'+(j.templates||[]).map(t=>'<option value="'+t.id+'">'+esc(t.name)+'</option>').join('');
 sel.onchange=()=>{const t=(j.templates||[]).find(x=>String(x.id)===sel.value);if(t){$('pf-caption').value=(t.body||'')+(t.hashtags?'\n'+t.hashtags:'');$('pf-first').value=t.first_comment||'';}};
}
async function loadInbox(kind){
 const j=await api('/inbox'+(kind?'?kind='+kind:''));const box=$('pf-inbox');
 if(!j.ok||!j.inbox.length){box.innerHTML='<div class="sub">Inbox empty. Click Sync Inbox.</div>';return;}
 box.innerHTML=j.inbox.map(m=>'<div class="item"><span class="chip">'+esc(m.kind)+'</span><span class="chip">'+esc(m.platform)+'</span><b>'+esc(m.author)+'</b><div>'+esc(m.text)+'</div><div class="sub">'+esc(m.status)+(m.reply?' - replied: '+esc(m.reply):'')+'</div><button data-reply="'+m.id+'">Reply</button></div>').join('');
 box.querySelectorAll('button[data-reply]').forEach(b=>b.onclick=async()=>{const reply=prompt('Reply');if(reply){log(await api('/inbox/'+b.dataset.reply+'/reply','POST',{reply:reply}));loadInbox(kind);}});
}
$('pf-save').onclick=async()=>{const j=await api('/items','POST',form());log(j);loadItems();};
$('pf-publish').onclick=async()=>{
 if(!confirm('1-click publish now? YouTube/Facebook publish for real; Instagram/TikTok/Bilibili report pending until connected.'))return;
 const saved=await api('/items','POST',form());log(saved);
 if(saved.ok){log(await api('/items/'+saved.id+'/publish','POST',{}));loadItems();loadStatus();}
};
$('pf-ai-caption').onclick=async()=>{const j=await api('/claude/caption','POST',{title:$('pf-title').value,channel:$('pf-channel').value});log(j);if(j.ok)$('pf-caption').value=j.text;};
$('pf-save-template').onclick=async()=>{const name=prompt('Template name');if(!name)return;log(await api('/templates','POST',{name:name,body:$('pf-caption').value,first_comment:$('pf-first').value,hashtags:''}));loadTemplates();};
$('pf-best').onclick=async()=>{log(await api('/best-time?platform=youtube'));};
$('pf-ai-all').onclick=async()=>{log(await api('/ai-reschedule-all','POST',{}));loadItems();};
$('pf-sync').onclick=async()=>{log(await api('/inbox/sync','POST',{}));loadInbox('');};
document.querySelectorAll('button[data-inbox]').forEach(b=>b.onclick=()=>loadInbox(b.dataset.inbox));
$('pf-config').onclick=async()=>{
 const body={set_webhook:true};
 if($('pf-tg-token').value)body.telegram_token=$('pf-tg-token').value.trim();
 if($('pf-tg-chat').value)body.telegram_chat_id=$('pf-tg-chat').value.trim();
 if($('pf-claude-key').value)body.claude_api_key=$('pf-claude-key').value.trim();
 if($('pf-pin').value){body.admin_pin=$('pf-pin').value;localStorage.setItem('publisher_pin',$('pf-pin').value);}
 log(await api('/config','POST',body));loadStatus();
};
$('pf-tg-test').onclick=async()=>log(await api('/telegram/test','POST',{}));
// Compression: image -> JPEG (max 1280px, q0.72); video -> WebM re-encode (max 720p, 1.5 Mbps, realtime).
$('pf-file').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;const out=$('pf-compress-out');
 out.textContent='Compressing '+file.name+' ('+Math.round(file.size/1024)+' KB)...';
 try{
  let blob;
  if(file.type.startsWith('image/')){
   const img=await createImageBitmap(file);const scale=Math.min(1,1280/Math.max(img.width,img.height));
   const c=document.createElement('canvas');c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
   c.getContext('2d').drawImage(img,0,0,c.width,c.height);
   blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.72));
  }else if(file.type.startsWith('video/')){
   const v=document.createElement('video');v.muted=true;v.playsInline=true;v.src=URL.createObjectURL(file);
   await new Promise((res,rej)=>{v.onloadedmetadata=res;v.onerror=rej;});
   const scale=Math.min(1,720/Math.max(v.videoWidth,v.videoHeight));
   const c=document.createElement('canvas');c.width=Math.round(v.videoWidth*scale);c.height=Math.round(v.videoHeight*scale);
   const ctx=c.getContext('2d');const stream=c.captureStream(30);
   try{const vs=v.captureStream?v.captureStream():null;if(vs)vs.getAudioTracks().forEach(t=>stream.addTrack(t));}catch(err){}
   const mime=MediaRecorder.isTypeSupported('video/webm;codecs=vp9')?'video/webm;codecs=vp9':'video/webm';
   const rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1500000});const chunks=[];
   rec.ondataavailable=ev=>chunks.push(ev.data);
   const done=new Promise(r=>rec.onstop=r);
   rec.start(500);await v.play();
   await new Promise(res=>{const draw=()=>{ctx.drawImage(v,0,0,c.width,c.height);if(!v.ended)requestAnimationFrame(draw);else res();};draw();});
   rec.stop();await done;blob=new Blob(chunks,{type:'video/webm'});
  }else{out.textContent='Only image/video compression supported.';return;}
  compressed=true;mediaSize=blob.size;
  const url=URL.createObjectURL(blob);
  out.innerHTML='Compressed: '+Math.round(file.size/1024)+' KB -> '+Math.round(blob.size/1024)+' KB. <a href="'+url+'" download="compressed-'+esc(file.name)+'" style="color:#93c5fd">Download compressed file</a> then upload it to your media host and paste its public URL above.';
 }catch(err){out.textContent='Compression failed: '+err.message;}
};
loadStatus();loadItems();loadTemplates();loadInbox('');
})();
