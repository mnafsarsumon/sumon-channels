const CORS={"Access-Control-Allow-Origin":"https://mnafsarsumon.github.io","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization"};
const J=(o,s=200)=>Response.json(o,{status:s,headers:CORS});
const ADMINS=["mnafsarsumon@gmail.com","promosibd@gmail.com"];
const PROVIDERS=["gemini","openai","groq","openrouter","claude","youtube_client"];
function b64u(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
async function verifyAdmin(req){
  const auth=req.headers.get("Authorization")||"";
  if(!auth.startsWith("Bearer "))return null;
  const tok=auth.slice(7),parts=tok.split(".");
  if(parts.length!==3)return null;
  let head,pay;
  try{head=JSON.parse(new TextDecoder().decode(b64u(parts[0])));pay=JSON.parse(new TextDecoder().decode(b64u(parts[1])))}catch{return null}
  if(pay.aud!=="task-handler-cdd5f"||pay.iss!=="https://securetoken.google.com/task-handler-cdd5f")return null;
  if(!pay.email||!ADMINS.includes(String(pay.email).toLowerCase()))return null;
  if(pay.exp*1000<Date.now())return null;
  const jwks=await (await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")).json();
  const jwk=(jwks.keys||[]).find(k=>k.kid===head.kid);if(!jwk)return null;
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  const ok=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,b64u(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1]));
  return ok?pay.email:null;
}
async function keyStatus(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
  const rows=(await env.DB.prepare("SELECT provider,model,(api_key IS NOT NULL AND api_key<>'') AS has_key FROM api_keys").all()).results||[];
  const providers={};
  for(const p of PROVIDERS)providers[p]={configured:false};
  for(const r of rows)providers[r.provider]={configured:!!r.has_key,model:r.model||undefined};
  return {providers,priority:["gemini","openai","groq","openrouter"]};
}
export default{async fetch(r,e){
  if(r.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  const url=new URL(r.url);
  try{
    if(url.pathname.startsWith("/api/admin/")){
      const admin=await verifyAdmin(r);
      if(!admin)return J({error:"Super-admin login লাগবে (Sumon/Nil)।"},401);
      if(url.pathname==="/api/admin/keys/status"&&r.method==="GET")return J(await keyStatus(e));
      if(url.pathname==="/api/admin/keys"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        if(!PROVIDERS.includes(b.provider))return J({error:"Unknown provider"},400);
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
        if(b.apiKey){
          await e.DB.prepare("INSERT INTO api_keys(provider,api_key,model,updated_at) VALUES(?,?,?,datetime('now')) ON CONFLICT(provider) DO UPDATE SET api_key=excluded.api_key,model=excluded.model,updated_at=datetime('now')").bind(b.provider,String(b.apiKey),String(b.model||"")).run();
        }else{
          await e.DB.prepare("INSERT INTO api_keys(provider,api_key,model,updated_at) VALUES(?,NULL,?,datetime('now')) ON CONFLICT(provider) DO UPDATE SET model=excluded.model,updated_at=datetime('now')").bind(b.provider,String(b.model||"")).run();
        }
        return J(await keyStatus(e));
      }
      if(url.pathname==="/api/admin/keys/delete"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        await e.DB.prepare("DELETE FROM api_keys WHERE provider=?").bind(String(b.provider||"")).run();
        return J(await keyStatus(e));
      }
      if(url.pathname==="/api/admin/test"&&r.method==="POST"){
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
        const rows=(await e.DB.prepare("SELECT provider,api_key,model FROM api_keys").all()).results||[];
        const out={};
        for(const row of rows){
          if(!row.api_key){out[row.provider]={configured:false};continue}
          try{
            let res;
            if(row.provider==="gemini")res=await fetch("https://generativelanguage.googleapis.com/v1beta/models?key="+encodeURIComponent(row.api_key));
            else if(row.provider==="openai")res=await fetch("https://api.openai.com/v1/models",{headers:{Authorization:"Bearer "+row.api_key}});
            else if(row.provider==="groq")res=await fetch("https://api.groq.com/openai/v1/models",{headers:{Authorization:"Bearer "+row.api_key}});
            else if(row.provider==="openrouter")res=await fetch("https://openrouter.ai/api/v1/auth/key",{headers:{Authorization:"Bearer "+row.api_key}});
            else if(row.provider==="claude")res=await fetch("https://api.anthropic.com/v1/models",{headers:{"x-api-key":row.api_key,"anthropic-version":"2023-06-01"}});
            out[row.provider]={configured:true,ok:res.ok,http:res.status,model:row.model||undefined};
          }catch(err){out[row.provider]={configured:true,ok:false,error:String(err&&err.message||err).slice(0,120)}}
        }
        return J({test:out});
      }
    }
      if(url.pathname==="/api/ai/chat"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const prompt=String(b.prompt||"").slice(0,8000);
        if(!prompt)return J({error:"prompt লাগবে"},400);
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
        const order=["gemini","openai","groq","openrouter"];
        const tried=[];
        for(const prov of order){
          const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider=?").bind(prov).first();
          if(!row||!row.api_key){tried.push(prov+":no-key");continue}
          try{
            let text="";
            if(prov==="gemini"){
              const model=row.model||"gemini-2.5-flash";
              const res=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(row.api_key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
              const d=await res.json(); if(!res.ok)throw new Error("http "+res.status);
              text=(((d.candidates||[])[0]||{}).content||{}).parts?d.candidates[0].content.parts.map(x=>x.text||"").join(""):""||"";
            }else{
              const base=prov==="openai"?"https://api.openai.com/v1":prov==="groq"?"https://api.groq.com/openai/v1":"https://openrouter.ai/api/v1";
              const model=row.model||(prov==="openai"?"gpt-4o-mini":prov==="groq"?"llama-3.3-70b-versatile":"google/gemini-2.5-flash:free");
              const res=await fetch(base+"/chat/completions",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+row.api_key},body:JSON.stringify({model,messages:[{role:"user",content:prompt}]})});
              const d=await res.json(); if(!res.ok)throw new Error("http "+res.status);
              text=((d.choices||[])[0]||{}).message&&d.choices[0].message.content||"";
            }
            if(text)return J({ok:true,provider:prov,text});
            tried.push(prov+":empty");
          }catch(err){tried.push(prov+":"+String(err.message||err).slice(0,60))}
        }
        return J({ok:false,error:"সব provider fail",tried},502);
      }
      if(url.pathname==="/api/publish/queue"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS publish_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT,title TEXT,description TEXT,platforms TEXT,file_url TEXT,status TEXT,created_at TEXT)").run();
        const info=await e.DB.prepare("INSERT INTO publish_queue(channel,title,description,platforms,file_url,status,created_at) VALUES(?,?,?,?,?,?,datetime('now'))").bind(String(b.channel||""),String(b.title||""),String(b.description||""),JSON.stringify(b.platforms||[]),String(b.file_url||""),"queued").run();
        return J({ok:true,id:info.meta&&info.meta.last_row_id,status:"queued"});
      }
      if(url.pathname==="/api/publish/queue"&&r.method==="GET"){
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS publish_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,channel TEXT,title TEXT,description TEXT,platforms TEXT,file_url TEXT,status TEXT,created_at TEXT)").run();
        const rows=(await e.DB.prepare("SELECT id,channel,title,platforms,status,created_at FROM publish_queue ORDER BY id DESC LIMIT 50").all()).results||[];
        return J({queue:rows});
      }
      if(url.pathname==="/api/youtube/upload"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const channel=String(b.channel||""),fileUrl=String(b.file_url||"");
        if(!channel||!fileUrl)return J({error:"channel/file_url lagbe"},400);
        const tok=await e.DB.prepare("SELECT refresh_token FROM youtube_tokens WHERE channel=?").bind(channel).first();
        if(!tok)return J({error:"channel connect nei"},400);
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='youtube_client'").first();
        const tr=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:row.model,client_secret:row.api_key,refresh_token:tok.refresh_token,grant_type:"refresh_token"})});
        const td=await tr.json();if(!tr.ok)return J({error:"token refresh fail",detail:td.error},502);
        const fr=await fetch(fileUrl);if(!fr.ok)return J({error:"file fetch fail"},502);
        const buf=await fr.arrayBuffer();
        const meta={snippet:{title:String(b.title||"Untitled").slice(0,100),description:String(b.description||""),tags:b.tags||[]},status:{privacyStatus:String(b.privacy||"private"),selfDeclaredMadeForKids:!!b.made_for_kids}};
        const init=await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",{method:"POST",headers:{Authorization:"Bearer "+td.access_token,"Content-Type":"application/json","X-Upload-Content-Length":String(buf.byteLength),"X-Upload-Content-Type":"video/mp4"},body:JSON.stringify(meta)});
        const loc=init.headers.get("location");if(!loc)return J({error:"upload init fail",status:init.status},502);
        const up=await fetch(loc,{method:"PUT",headers:{"Content-Type":"video/mp4"},body:buf});
        const ud=await up.json().catch(()=>({}));
        if(!up.ok)return J({error:"upload fail",detail:ud},502);
        return J({ok:true,video_id:ud.id,url:"https://youtu.be/"+ud.id,channel});
      }
      if(url.pathname==="/api/youtube/upload-file"&&r.method==="POST"){
        const fd=await r.formData();const file=fd.get("file"),channel=String(fd.get("channel")||"");
        if(!file||!channel)return J({error:"file/channel lagbe"},400);
        const tok=await e.DB.prepare("SELECT refresh_token FROM youtube_tokens WHERE channel=?").bind(channel).first();
        if(!tok)return J({error:"channel connect nei"},400);
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='youtube_client'").first();
        const tr=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:row.model,client_secret:row.api_key,refresh_token:tok.refresh_token,grant_type:"refresh_token"})});
        const td=await tr.json();if(!tr.ok)return J({error:"token fail"},502);
        const buf=await file.arrayBuffer();
        const meta={snippet:{title:String(fd.get("title")||"Untitled").slice(0,100),description:String(fd.get("description")||"")},status:{privacyStatus:String(fd.get("privacy")||"private"),selfDeclaredMadeForKids:fd.get("made_for_kids")==="true"}};
        const init=await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",{method:"POST",headers:{Authorization:"Bearer "+td.access_token,"Content-Type":"application/json","X-Upload-Content-Length":String(buf.byteLength),"X-Upload-Content-Type":file.type||"video/mp4"},body:JSON.stringify(meta)});
        const loc=init.headers.get("location");if(!loc)return J({error:"init fail",status:init.status},502);
        const up=await fetch(loc,{method:"PUT",headers:{"Content-Type":file.type||"video/mp4"},body:buf});
        const ud=await up.json().catch(()=>({}));if(!up.ok)return J({error:"upload fail",detail:ud},502);
        return J({ok:true,video_id:ud.id,url:"https://youtu.be/"+ud.id,channel});
      }
      if(url.pathname==="/api/youtube/connect"&&r.method==="GET"){
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='youtube_client'").first().catch(()=>null);
        if(!row||!row.model)return J({error:"YouTube Client ID admin page-এ save করুন আগে"},400);
        const channel=url.searchParams.get("channel")||"";
        const auth="https://accounts.google.com/o/oauth2/v2/auth?client_id="+encodeURIComponent(row.model)+"&redirect_uri="+encodeURIComponent("https://promosibd-api.promosibd.workers.dev/api/youtube/callback")+"&response_type=code&scope="+encodeURIComponent("https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly")+"&access_type=offline&prompt=consent&state="+encodeURIComponent(channel);
        return Response.redirect(auth,302);
      }
      if(url.pathname==="/api/youtube/callback"&&r.method==="GET"){
        const code=url.searchParams.get("code");const channel=url.searchParams.get("state")||"";
        if(!code)return J({error:"code নেই"},400);
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='youtube_client'").first();
        const res=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:row.model,client_secret:row.api_key,redirect_uri:"https://promosibd-api.promosibd.workers.dev/api/youtube/callback",grant_type:"authorization_code"})});
        const d=await res.json();
        if(!res.ok)return J({error:"token fail",detail:d.error||res.status},502);
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS youtube_tokens(channel TEXT PRIMARY KEY,refresh_token TEXT,updated_at TEXT)").run();
        if(d.refresh_token)await e.DB.prepare("INSERT INTO youtube_tokens(channel,refresh_token,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(channel) DO UPDATE SET refresh_token=excluded.refresh_token,updated_at=excluded.updated_at").bind(channel,d.refresh_token).run();
        return new Response("<h2>✅ YouTube connect হয়ে গেছে: "+channel+"</h2><p>এই tab বন্ধ করুন।</p>",{headers:{"Content-Type":"text/html; charset=utf-8"}});
      }
    const m=url.pathname.match(/^\/api\/chatter-relay\/([a-z0-9-]{20,80})$/);
    const pm=url.pathname.match(/^\/api\/chatter-presence\/([a-z0-9-]{20,80})$/);
    if(pm&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_presence(topic TEXT PRIMARY KEY,name TEXT,last_seen TEXT)").run();await e.DB.prepare("INSERT INTO chatter_presence(topic,name,last_seen) VALUES(?,?,datetime('now')) ON CONFLICT(topic) DO UPDATE SET name=excluded.name,last_seen=datetime('now')").bind(pm[1],String(b.name||"").slice(0,80)).run();return J({ok:true})}
    if(url.pathname==="/api/chatter-presence"&&r.method==="GET"){let results=[];try{results=(await e.DB.prepare("SELECT name,MAX(last_seen) last_seen FROM chatter_presence GROUP BY name").all()).results||[]}catch{}return J({presence:results})}
    if(m&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_relay(id INTEGER PRIMARY KEY AUTOINCREMENT,topic TEXT,kind TEXT,sender TEXT,body TEXT,created_at TEXT DEFAULT (datetime('now')))").run();await e.DB.prepare("INSERT INTO chatter_relay(topic,kind,sender,body) VALUES(?,?,?,?)").bind(m[1],String(b.kind||"").slice(0,20),String(b.from||"").slice(0,80),JSON.stringify(b).slice(0,2000)).run();return J({ok:true})}
    if(m&&r.method==="GET"){const since=Number(url.searchParams.get("since")||0);let results=[];try{results=(await e.DB.prepare("SELECT id,kind,sender,body,created_at FROM chatter_relay WHERE topic=? AND id>? ORDER BY id ASC LIMIT 20").bind(m[1],since).all()).results||[]}catch{}return J({messages:results.map(x=>({id:x.id,kind:x.kind,from:x.sender,text:(JSON.parse(x.body||"{}").text||""),at:x.created_at}))})}
    if(url.pathname.startsWith("/api/"))return J({error:"Not found"},404);
  }catch(err){return J({error:String(err&&err.message||err).slice(0,200)},500)}
  let ok=0;try{ok=(await e.DB.prepare("SELECT 1 ok").first()).ok}catch{}
  return J({ok:!!ok,service:"promosibd-api",name:"Content Publisher API",status:ok?"healthy":"degraded",database:ok?"ok":"error",database_name:"promosibd-backend",timestamp:new Date().toISOString()},ok?200:503);
}};
