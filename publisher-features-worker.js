// Publisher features backend (promosibd-api) - 5 platforms: YouTube, Facebook, Instagram, TikTok, Bilibili.
// Real publish: YouTube + Facebook (tokens already in D1). Instagram/TikTok/Bilibili return
// pending_connect until their tokens are connected - never faked as published.
const PF_PLATFORMS = ['youtube','facebook','instagram','tiktok','bilibili'];
const PF_BEST = {youtube:[19,20,21,12,7],facebook:[20,21,13,19,8],instagram:[19,20,12,21,9],tiktok:[20,21,22,13,19],bilibili:[20,21,12,19,22]};
function pfJson(o,s){return new Response(JSON.stringify(o),{status:s||200,headers:{'content-type':'application/json','access-control-allow-origin':'*','access-control-allow-headers':'content-type,x-publisher-pin','access-control-allow-methods':'GET,POST,DELETE,OPTIONS'}});}
async function pfTables(env){
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS publisher_items(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT,title TEXT,caption TEXT,first_comment TEXT,platforms TEXT,media_url TEXT,media_key TEXT,status TEXT DEFAULT 'queued',scheduled_at TEXT,skip INTEGER DEFAULT 0,compressed INTEGER DEFAULT 0,media_size INTEGER,results TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP)").run();
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS publisher_templates(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,body TEXT,first_comment TEXT,hashtags TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP)").run();
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS publisher_inbox(id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT,platform TEXT,external_id TEXT,author TEXT,text TEXT,status TEXT DEFAULT 'unread',reply TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(platform,kind,external_id))").run();
 await env.DB.prepare("CREATE TABLE IF NOT EXISTS publisher_config(k TEXT PRIMARY KEY,v TEXT)").run();
}
async function pfCfg(env,k){try{const r=await env.DB.prepare('SELECT v FROM publisher_config WHERE k=?').bind(k).first();return r?r.v:null;}catch(e){return null;}}
async function pfSetCfg(env,k,v){await env.DB.prepare('INSERT OR REPLACE INTO publisher_config(k,v) VALUES(?,?)').bind(k,v).run();}
async function pfKey(env,provider){try{const r=await env.DB.prepare('SELECT api_key FROM api_keys WHERE provider=?').bind(provider).first();return r?r.api_key:null;}catch(e){return null;}}
async function pfPinOk(env,request){const pin=await pfCfg(env,'admin_pin');if(!pin)return true;return request.headers.get('x-publisher-pin')===pin;}
function pfSlots(platform,days){const hours=PF_BEST[platform]||PF_BEST.youtube;const out=[];const now=Date.now();for(let d=0;d<(days||90)&&out.length<12;d++){for(const h of hours){const t=new Date(now+d*864e5);t.setUTCHours(h-6,0,0,0);if(t.getTime()>now+36e5)out.push(t.toISOString());if(out.length>=12)break;}}return out;}
async function pfBestTime(env,platform){
 let history=[];try{const r=await env.DB.prepare("SELECT platform,created_at FROM publish_queue WHERE status='ok' ORDER BY id DESC LIMIT 500").all();const counts={};for(const row of (r.results||[])){if(platform&&row.platform!==platform)continue;const h=(new Date(String(row.created_at).replace(' ','T')+'Z').getUTCHours()+6)%24;counts[h]=(counts[h]||0)+1;}history=Object.keys(counts).map(h=>({hour_bd:+h,published:counts[h]})).sort((a,b)=>b.published-a.published);}catch(e){}
 return {platform:platform||'all',timezone:'Asia/Dhaka',best_hours_bd:PF_BEST[platform]||[19,20,21,12],suggested_slots:pfSlots(platform,90),history:history,source:history.length?'publish_queue + BD prime-time defaults':'BD prime-time defaults (publish history will refine this)'};
}
async function pfClaude(env,prompt,maxTokens){
 const key=await pfKey(env,'claude');if(!key)return {ok:false,error:'claude_not_connected'};
 const krow=await env.DB.prepare("SELECT model FROM api_keys WHERE provider='claude'").first().catch(()=>null);const model=(await pfCfg(env,'claude_model'))||(krow&&krow.model)||'claude-sonnet-4-20250514';
 const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':key,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:model,max_tokens:maxTokens||600,messages:[{role:'user',content:prompt}]})});
 const j=await r.json();if(!r.ok)return {ok:false,error:(j.error&&j.error.message)||('claude_http_'+r.status)};
 return {ok:true,model:model,text:(j.content||[]).map(c=>c.text||'').join('')};
}
async function pfTelegram(env,text){
 const token=await pfCfg(env,'telegram_token'),chat=await pfCfg(env,'telegram_chat_id');
 if(!token||!chat)return {ok:false,error:'telegram_not_connected'};
 const r=await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chat,text:text})});
 return {ok:r.ok,status:r.status};
}
async function pfYtToken(env,channel){
 const row=await env.DB.prepare('SELECT * FROM youtube_tokens WHERE channel=?').bind(channel).first();
 if(!row)throw new Error('youtube_channel_not_connected');
 if(row.access_token&&row.expires_at&&new Date(row.expires_at).getTime()>Date.now()+6e4)return {token:row.access_token,row:row};
 const cred=await env.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='youtube_client'").first();if(!cred)throw new Error('youtube_client_not_configured');
 const cfg={client_id:cred.model,client_secret:cred.api_key};
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:cfg.client_id,client_secret:cfg.client_secret,refresh_token:row.refresh_token,grant_type:'refresh_token'})});
 const j=await r.json();if(!j.access_token)throw new Error('youtube_token_refresh_failed');
 try{await env.DB.prepare('UPDATE youtube_tokens SET access_token=?,expires_at=? WHERE channel=?').bind(j.access_token,new Date(Date.now()+(j.expires_in||3600)*1000).toISOString(),channel).run();}catch(e){}
 return {token:j.access_token,row:row};
}
async function pfPublishYoutube(env,item){
 if(!item.media_url)throw new Error('media_url_required');
 const t=await pfYtToken(env,item.channel||'babutv');
 const media=await fetch(item.media_url);if(!media.ok)throw new Error('media_fetch_'+media.status);
 const buf=await media.arrayBuffer();
 const init=await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{method:'POST',headers:{Authorization:'Bearer '+t.token,'content-type':'application/json','x-upload-content-type':media.headers.get('content-type')||'video/mp4','x-upload-content-length':String(buf.byteLength)},body:JSON.stringify({snippet:{title:item.title||'Untitled',description:item.caption||''},status:{privacyStatus:'public',selfDeclaredMadeForKids:false}})});
 const loc=init.headers.get('location');if(!loc)throw new Error('youtube_init_'+init.status);
 const up=await fetch(loc,{method:'PUT',headers:{'content-type':media.headers.get('content-type')||'video/mp4'},body:buf});
 const j=await up.json();if(!up.ok||!j.id)throw new Error('youtube_upload_'+up.status);
 let firstComment=null;
 if(item.first_comment){try{const c=await fetch('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet',{method:'POST',headers:{Authorization:'Bearer '+t.token,'content-type':'application/json'},body:JSON.stringify({snippet:{videoId:j.id,topLevelComment:{snippet:{textOriginal:item.first_comment}}}})});firstComment=c.ok?'posted':'failed_'+c.status;}catch(e){firstComment='failed';}}
 return {platform:'youtube',ok:true,id:j.id,url:'https://youtu.be/'+j.id,first_comment:firstComment};
}
async function pfPublishFacebook(env,item){
 if(!item.media_url)throw new Error('media_url_required');
 const page=await env.DB.prepare('SELECT * FROM facebook_pages ORDER BY id LIMIT 1').first();
 if(!page)throw new Error('facebook_page_not_connected');
 const body=new URLSearchParams({file_url:item.media_url,title:item.title||'',description:item.caption||item.title||'',access_token:page.access_token});
 const r=await fetch('https://graph.facebook.com/v21.0/'+page.page_id+'/videos',{method:'POST',body:body});
 const j=await r.json();if(!r.ok||!j.id)throw new Error('facebook_'+((j.error&&j.error.message)||r.status));
 let firstComment=null;
 if(item.first_comment){try{const c=await fetch('https://graph.facebook.com/v21.0/'+j.id+'/comments',{method:'POST',body:new URLSearchParams({message:item.first_comment,access_token:page.access_token})});firstComment=c.ok?'posted':'failed_'+c.status;}catch(e){firstComment='failed';}}
 return {platform:'facebook',ok:true,id:j.id,url:'https://facebook.com/'+j.id,first_comment:firstComment};
}
async function pfPublishNow(env,item){
 let platforms=[];try{platforms=JSON.parse(item.platforms||'[]');}catch(e){}
 if(!platforms.length)platforms=PF_PLATFORMS.slice();
 const results=[];
 for(const p of platforms){
  if(p==='youtube'||p==='facebook'){try{results.push(p==='youtube'?await pfPublishYoutube(env,item):await pfPublishFacebook(env,item));}catch(e){results.push({platform:p,ok:false,error:String(e.message||e)});}}
  else results.push({platform:p,ok:false,status:'pending_connect',error:p+'_not_connected_yet'});
 }
 const okCount=results.filter(r=>r.ok).length;
 const status=okCount===results.length?'published':(okCount?'partial':'failed');
 await env.DB.prepare("UPDATE publisher_items SET status=?,results=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,JSON.stringify(results),item.id).run();
 try{for(const r of results)await env.DB.prepare('INSERT INTO publish_queue(channel,platform,title,status,detail) VALUES(?,?,?,?,?)').bind(item.channel||'',r.platform,item.title||'',r.ok?'ok':'error',r.url||r.error||'').run();}catch(e){}
 await pfTelegram(env,'Publisher: '+(item.title||('#'+item.id))+' -> '+status);
 return {id:item.id,status:status,results:results};
}
async function pfInboxSync(env){
 const out={facebook_comments:0,facebook_dm:0,youtube_comments:0,errors:[]};
 try{const page=await env.DB.prepare('SELECT * FROM facebook_pages ORDER BY id LIMIT 1').first();
  if(page){
   const cr=await fetch('https://graph.facebook.com/v21.0/'+page.page_id+'/posts?fields=id,comments.limit(20){id,message,from,created_time}&limit=10&access_token='+encodeURIComponent(page.access_token));
   const cj=await cr.json();
   for(const post of (cj.data||[]))for(const c of ((post.comments&&post.comments.data)||[])){await env.DB.prepare('INSERT OR IGNORE INTO publisher_inbox(kind,platform,external_id,author,text) VALUES(?,?,?,?,?)').bind('comment','facebook',c.id,(c.from&&c.from.name)||'',c.message||'').run();out.facebook_comments++;}
   const dr=await fetch('https://graph.facebook.com/v21.0/'+page.page_id+'/conversations?fields=id,messages.limit(5){id,message,from,created_time}&limit=20&access_token='+encodeURIComponent(page.access_token));
   const dj=await dr.json();
   for(const conv of (dj.data||[]))for(const m of ((conv.messages&&conv.messages.data)||[])){await env.DB.prepare('INSERT OR IGNORE INTO publisher_inbox(kind,platform,external_id,author,text) VALUES(?,?,?,?,?)').bind('dm','facebook',m.id,(m.from&&m.from.name)||'',m.message||'').run();out.facebook_dm++;}
  }else out.errors.push('facebook_page_not_connected');
 }catch(e){out.errors.push('facebook:'+String(e.message||e));}
 try{const rows=await env.DB.prepare('SELECT * FROM youtube_tokens').all();
  for(const row of (rows.results||[])){const t0=await pfYtToken(env,row.channel);const ch=await (await fetch('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true',{headers:{Authorization:'Bearer '+t0.token}})).json();const cid=ch.items&&ch.items[0]&&ch.items[0].id;if(!cid)continue;
   const t=await pfYtToken(env,row.channel);
   const r=await fetch('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId='+encodeURIComponent(cid)+'&maxResults=20',{headers:{Authorization:'Bearer '+t.token}});
   const j=await r.json();
   for(const th of (j.items||[])){const s=th.snippet&&th.snippet.topLevelComment&&th.snippet.topLevelComment.snippet;if(!s)continue;await env.DB.prepare('INSERT OR IGNORE INTO publisher_inbox(kind,platform,external_id,author,text) VALUES(?,?,?,?,?)').bind('comment','youtube',th.id,s.authorDisplayName||'',s.textOriginal||'').run();out.youtube_comments++;}
  }
 }catch(e){out.errors.push('youtube:'+String(e.message||e));}
 return out;
}
export async function handlePublisherFeatures(request,env,url){
 if(!url.pathname.startsWith('/api/publisher'))return null;
 if(request.method==='OPTIONS')return pfJson({ok:true});
 try{
  await pfTables(env);
  const path=url.pathname,method=request.method;
  const body=(method==='POST')?await request.json().catch(()=>({})):{};
  if(path==='/api/publisher/telegram-webhook'&&method==='POST'){
   const msg=body.message||{};const text=(msg.text||'').trim();const chatId=msg.chat&&msg.chat.id;
   const token=await pfCfg(env,'telegram_token');
   const reply=async(t)=>{if(token&&chatId)await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chatId,text:t})});};
   if(text==='/queue'||text==='/today'){const r=await env.DB.prepare("SELECT id,title,status,scheduled_at FROM publisher_items WHERE skip=0 ORDER BY scheduled_at LIMIT 20").all();await reply((r.results||[]).map(i=>'#'+i.id+' '+i.title+' ['+i.status+'] '+(i.scheduled_at||'')).join('\n')||'Queue empty');}
   else if(text.startsWith('/skip ')){const id=+text.slice(6);await env.DB.prepare("UPDATE publisher_items SET skip=1,status='skipped' WHERE id=?").bind(id).run();await reply('Skipped #'+id);}
   else if(text.startsWith('/publish ')){const id=+text.slice(9);const item=await env.DB.prepare('SELECT * FROM publisher_items WHERE id=?').bind(id).first();await reply(item?JSON.stringify(await pfPublishNow(env,item)):'Item not found');}
   else await reply('Publisher bot: /queue /today /skip <id> /publish <id>');
   return pfJson({ok:true});
  }
  if(method!=='GET'&&!(await pfPinOk(env,request)))return pfJson({ok:false,error:'publisher_pin_required'},401);
  if(path==='/api/publisher/features'&&method==='GET'){
   let yt={c:0},fb={c:0};try{yt=await env.DB.prepare('SELECT COUNT(*) c FROM youtube_tokens').first();}catch(e){}try{fb=await env.DB.prepare('SELECT COUNT(*) c FROM facebook_pages').first();}catch(e){}
   return pfJson({ok:true,platforms:{youtube:{connected:(yt.c||0)>0,channels:yt.c||0},facebook:{connected:(fb.c||0)>0,pages:fb.c||0},instagram:{connected:false,status:'pending_connect'},tiktok:{connected:false,status:'pending_connect'},bilibili:{connected:false,status:'pending_connect'}},features:{one_click_publish:true,compression:'browser',schedule_months:3,best_time:true,skip:true,cloud_delete:true,comment_inbox:true,dm_inbox:true,first_comment:true,caption_template:true,ai_rescheduler:true,telegram_bot:!!(await pfCfg(env,'telegram_token')),claude_connect:!!(await pfKey(env,'claude')),pin_set:!!(await pfCfg(env,'admin_pin')),r2_media:!!env.MEDIA}});
  }
  if(path==='/api/publisher/items'&&method==='GET'){
   const r=await env.DB.prepare("SELECT * FROM publisher_items WHERE scheduled_at IS NULL OR scheduled_at<=datetime('now','+92 days') ORDER BY COALESCE(scheduled_at,created_at) LIMIT 500").all();
   return pfJson({ok:true,items:r.results||[]});
  }
  if(path==='/api/publisher/items'&&method==='POST'){
   if(body.scheduled_at&&new Date(body.scheduled_at).getTime()>Date.now()+92*864e5)return pfJson({ok:false,error:'schedule_max_3_months'},400);
   const platforms=(body.platforms||PF_PLATFORMS).filter(p=>PF_PLATFORMS.includes(p));
   const r=await env.DB.prepare('INSERT INTO publisher_items(channel,title,caption,first_comment,platforms,media_url,media_key,scheduled_at,compressed,media_size) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(body.channel||'babutv',body.title||'Untitled',body.caption||'',body.first_comment||'',JSON.stringify(platforms),body.media_url||'',body.media_key||'',body.scheduled_at||null,body.compressed?1:0,body.media_size||null).run();
   return pfJson({ok:true,id:r.meta.last_row_id});
  }
  const itemMatch=path.match(/^\/api\/publisher\/items\/(\d+)(?:\/(skip|publish|reschedule))?$/);
  if(itemMatch){
   const id=+itemMatch[1],action=itemMatch[2];
   const item=await env.DB.prepare('SELECT * FROM publisher_items WHERE id=?').bind(id).first();
   if(!item)return pfJson({ok:false,error:'item_not_found'},404);
   if(method==='DELETE'||(method==='POST'&&body.cloud_delete)){
    let cloud='d1_deleted';
    if(item.media_key&&env.MEDIA){try{await env.MEDIA.delete(item.media_key);cloud='d1_and_r2_deleted';}catch(e){cloud='d1_deleted_r2_failed';}}
    await env.DB.prepare('DELETE FROM publisher_items WHERE id=?').bind(id).run();
    return pfJson({ok:true,id:id,cloud_delete:cloud});
   }
   if(action==='skip'&&method==='POST'){const skip=body.skip===false?0:1;await env.DB.prepare('UPDATE publisher_items SET skip=?,status=? WHERE id=?').bind(skip,skip?'skipped':'queued',id).run();return pfJson({ok:true,id:id,skip:!!skip});}
   if(action==='publish'&&method==='POST'){if(item.skip)return pfJson({ok:false,error:'item_skipped_unskip_first'},400);return pfJson(Object.assign({ok:true},await pfPublishNow(env,item)));}
   if(action==='reschedule'&&method==='POST'){
    let when=body.scheduled_at,via='manual';
    if(body.ai||!when){let first='youtube';try{first=JSON.parse(item.platforms||'[]')[0]||'youtube';}catch(e){}const bt=await pfBestTime(env,first);when=bt.suggested_slots[0];via='best_time_heuristic';
     const ai=await pfClaude(env,'Pick the single best ISO datetime for this video from these slots. Reply with only the ISO datetime. Title: '+(item.title||'')+' Slots: '+bt.suggested_slots.join(', '),80);
     if(ai.ok){const pick=bt.suggested_slots.find(s=>ai.text.includes(s));if(pick){when=pick;via='claude';}}}
    await env.DB.prepare("UPDATE publisher_items SET scheduled_at=?,skip=0,status='queued' WHERE id=?").bind(when,id).run();
    return pfJson({ok:true,id:id,scheduled_at:when,via:via});
   }
  }
  if(path==='/api/publisher/ai-reschedule-all'&&method==='POST'){
   const r=await env.DB.prepare("SELECT * FROM publisher_items WHERE status IN ('queued','failed','partial') AND skip=0 ORDER BY id LIMIT 100").all();
   const slots=pfSlots('youtube',90);let i=0;const moved=[];
   for(const item of (r.results||[])){const when=slots[i%slots.length];i++;await env.DB.prepare('UPDATE publisher_items SET scheduled_at=? WHERE id=?').bind(when,item.id).run();moved.push({id:item.id,scheduled_at:when});}
   return pfJson({ok:true,moved:moved});
  }
  if(path==='/api/publisher/best-time'&&method==='GET')return pfJson(Object.assign({ok:true},await pfBestTime(env,url.searchParams.get('platform'))));
  if(path==='/api/publisher/templates'&&method==='GET'){const r=await env.DB.prepare('SELECT * FROM publisher_templates ORDER BY id DESC').all();return pfJson({ok:true,templates:r.results||[]});}
  if(path==='/api/publisher/templates'&&method==='POST'){const r=await env.DB.prepare('INSERT INTO publisher_templates(name,body,first_comment,hashtags) VALUES(?,?,?,?)').bind(body.name||'Template',body.body||'',body.first_comment||'',body.hashtags||'').run();return pfJson({ok:true,id:r.meta.last_row_id});}
  const tplMatch=path.match(/^\/api\/publisher\/templates\/(\d+)$/);
  if(tplMatch&&method==='DELETE'){await env.DB.prepare('DELETE FROM publisher_templates WHERE id=?').bind(+tplMatch[1]).run();return pfJson({ok:true});}
  if(path==='/api/publisher/inbox'&&method==='GET'){const kind=url.searchParams.get('kind');const r=kind?await env.DB.prepare('SELECT * FROM publisher_inbox WHERE kind=? ORDER BY id DESC LIMIT 200').bind(kind).all():await env.DB.prepare('SELECT * FROM publisher_inbox ORDER BY id DESC LIMIT 200').all();return pfJson({ok:true,inbox:r.results||[]});}
  if(path==='/api/publisher/inbox/sync'&&method==='POST')return pfJson(Object.assign({ok:true},await pfInboxSync(env)));
  const inboxMatch=path.match(/^\/api\/publisher\/inbox\/(\d+)\/reply$/);
  if(inboxMatch&&method==='POST'){
   const row=await env.DB.prepare('SELECT * FROM publisher_inbox WHERE id=?').bind(+inboxMatch[1]).first();
   if(!row)return pfJson({ok:false,error:'inbox_not_found'},404);
   let sent='saved_only';
   try{
    if(row.platform==='facebook'){const page=await env.DB.prepare('SELECT * FROM facebook_pages ORDER BY id LIMIT 1').first();
     if(row.kind==='dm'){const rr=await fetch('https://graph.facebook.com/v21.0/me/messages',{method:'POST',body:new URLSearchParams({recipient:JSON.stringify({id:row.external_id}),message:JSON.stringify({text:body.reply||''}),access_token:page.access_token})});sent=rr.ok?'sent':'failed_'+rr.status;}
     else{const rr=await fetch('https://graph.facebook.com/v21.0/'+row.external_id+'/comments',{method:'POST',body:new URLSearchParams({message:body.reply||'',access_token:page.access_token})});sent=rr.ok?'sent':'failed_'+rr.status;}}
   }catch(e){sent='failed';}
   await env.DB.prepare("UPDATE publisher_inbox SET reply=?,status='replied' WHERE id=?").bind(body.reply||'',row.id).run();
   return pfJson({ok:true,sent:sent});
  }
  if(path==='/api/publisher/config'&&method==='POST'){
   if(body.telegram_token)await pfSetCfg(env,'telegram_token',body.telegram_token);
   if(body.telegram_chat_id)await pfSetCfg(env,'telegram_chat_id',String(body.telegram_chat_id));
   if(body.admin_pin)await pfSetCfg(env,'admin_pin',String(body.admin_pin));
   if(body.claude_model)await pfSetCfg(env,'claude_model',body.claude_model);
   if(body.claude_api_key)await env.DB.prepare("INSERT OR REPLACE INTO api_keys(provider,api_key) VALUES('claude',?)").bind(body.claude_api_key).run();
   let webhook=null;const token=await pfCfg(env,'telegram_token');
   if(token&&body.set_webhook){const r=await fetch('https://api.telegram.org/bot'+token+'/setWebhook',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:url.origin+'/api/publisher/telegram-webhook'})});webhook={ok:r.ok,status:r.status};}
   return pfJson({ok:true,telegram_bot:!!token,claude_connect:!!(await pfKey(env,'claude')),webhook:webhook});
  }
  if(path==='/api/publisher/claude/caption'&&method==='POST'){
   const ai=await pfClaude(env,'Write a short social caption + first comment + 8 hashtags for this video. Title: '+(body.title||'')+' Channel: '+(body.channel||'')+' Language: '+(body.language||'Bangla/English mix'),700);
   return pfJson(ai,ai.ok?200:400);
  }
  if(path==='/api/publisher/telegram/test'&&method==='POST')return pfJson(await pfTelegram(env,'Publisher Telegram bot connected. Commands: /queue /today /skip <id> /publish <id>'));
  return pfJson({ok:false,error:'publisher_route_not_found',path:path},404);
 }catch(e){return pfJson({ok:false,error:String(e&&e.message||e)},500);}
}
