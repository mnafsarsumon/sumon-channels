const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization"};
const J=(o,s=200)=>Response.json(o,{status:s,headers:CORS});
const ADMINS=["mnafsarsumon@gmail.com","promosibd@gmail.com"];
const PROVIDERS=["gemini","openai","groq","openrouter","claude","youtube_client"];
function b64u(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),c=>c.charCodeAt(0))}
async function verifyUser(req){
  const auth=req.headers.get("Authorization")||"";
  if(!auth.startsWith("Bearer "))return null;
  const tok=auth.slice(7),parts=tok.split(".");
  if(parts.length!==3)return null;
  let head,pay;
  try{head=JSON.parse(new TextDecoder().decode(b64u(parts[0])));pay=JSON.parse(new TextDecoder().decode(b64u(parts[1])))}catch{return null}
  if(pay.aud!=="task-handler-cdd5f"||pay.iss!=="https://securetoken.google.com/task-handler-cdd5f")return null;
  if(!pay.email)return null;
  if(pay.exp*1000<Date.now())return null;
  const jwks=await (await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")).json();
  const jwk=(jwks.keys||[]).find(k=>k.kid===head.kid);if(!jwk)return null;
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  const ok=await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,b64u(parts[2]),new TextEncoder().encode(parts[0]+"."+parts[1]));
  return ok?String(pay.email).toLowerCase():null;
}
async function verifyAdmin(req){const em=await verifyUser(req);return em&&ADMINS.includes(em)?em:null}
async function keyStatus(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
  const rows=(await env.DB.prepare("SELECT provider,model,(api_key IS NOT NULL AND api_key<>'') AS has_key FROM api_keys").all()).results||[];
  const providers={};
  for(const p of PROVIDERS)providers[p]={configured:false};
  for(const r of rows)providers[r.provider]={configured:!!r.has_key,model:r.model||undefined};
  return {providers,priority:["gemini","openai","groq","openrouter"]};
}

// ===== BizBondhu SaaS (19 Dec 2026) =====
const BIZ_PRICE_PAISA=20; // ৳0.20/reply
const BIZ_TRIAL_PAISA=5000; // ৳50 free trial credit
async function bizTables(e){
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_clients(email TEXT PRIMARY KEY,business_name TEXT,site_url TEXT,page_url TEXT,status TEXT DEFAULT 'trial',trial_used INTEGER DEFAULT 0,trial_expires TEXT,balance_paisa INTEGER DEFAULT 0,embed_key TEXT,site_active INTEGER DEFAULT 0,page_active INTEGER DEFAULT 0,created_at TEXT)").run();
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,type TEXT,amount_paisa INTEGER,balance_after_paisa INTEGER,note TEXT,created_at TEXT DEFAULT (datetime('now')))").run();
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_topups(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,amount_paisa INTEGER,method TEXT,trxid TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT (datetime('now')))").run();
}
async function bizLedger(e,email,type,amount,note){
  const c=await e.DB.prepare("SELECT balance_paisa FROM biz_clients WHERE email=?").bind(email).first();
  await e.DB.prepare("INSERT INTO biz_ledger(email,type,amount_paisa,balance_after_paisa,note) VALUES(?,?,?,?,?)").bind(email,type,amount,c?c.balance_paisa:0,String(note||"").slice(0,200)).run();
  return c?c.balance_paisa:0;
}
async function bizAiReply(e,prompt,businessName){
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
  const sys="তুমি BizBondhu, "+(businessName||"এই ব্যবসা")+"-এর customer support chatbot। বাংলায় ভদ্রভাবে সংক্ষেপে উত্তর দাও। শুধু এই ব্যবসার তথ্য ব্যবহার করো, অন্য ব্যবসার তথ্য মেশাবে না। জানা না থাকলে বলো ব্যবসায়ী শীঘ্রই যোগাযোগ করবেন।\n\nCustomer: "+prompt;
  for(const prov of ["gemini","openai","groq","openrouter"]){
    const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider=?").bind(prov).first();
    if(!row||!row.api_key)continue;
    try{
      let text="";
      if(prov==="gemini"){
        for(const model of [row.model,"gemini-2.5-flash-lite","gemini-flash-latest","gemini-2.0-flash-lite","gemini-2.5-flash"].filter(Boolean)){
          const res=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(row.api_key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:sys}]}]})});
          const d=await res.json().catch(()=>({})); if(!res.ok)continue;
          text=(((d.candidates||[])[0]||{}).content||{}).parts?d.candidates[0].content.parts.map(x=>x.text||"").join(""):"";
          if(text)break;
        }
      }else{
        const base=prov==="openai"?"https://api.openai.com/v1":prov==="groq"?"https://api.groq.com/openai/v1":"https://openrouter.ai/api/v1";
        oerr=undefined; const models=[row.model,...(prov==="openai"?["gpt-4o-mini"]:prov==="groq"?["llama-3.3-70b-versatile","llama-3.1-8b-instant"]:["google/gemini-2.5-flash:free","meta-llama/llama-3.3-70b-instruct:free","deepseek/deepseek-chat-v3-0324:free"])].filter(Boolean);
        for(const model of models){
          const res=await fetch(base+"/chat/completions",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+row.api_key},body:JSON.stringify({model,messages:[{role:"user",content:sys}]})});
          const d=await res.json().catch(()=>({})); if(!res.ok)continue;
          text=((d.choices||[])[0]||{}).message&&d.choices[0].message.content||"";
          if(text)break;
        }
      }
      if(text)return text;
    }catch{}
  }
  return null;
}
async function bizChargeChat(e,client,prompt){
  const upd=await e.DB.prepare("UPDATE biz_clients SET balance_paisa=balance_paisa-? WHERE email=? AND balance_paisa>=? AND status<>'paused'").bind(BIZ_PRICE_PAISA,client.email,BIZ_PRICE_PAISA).run();
  if(!upd.meta||!upd.meta.changes)return {error:"Balance শেষ — top-up করুন (minimum ৳1,000) অথবা account paused।",code:"insufficient",balance_paisa:client.balance_paisa};
  let bal=await bizLedger(e,client.email,"reply",-BIZ_PRICE_PAISA,"chat reply ৳0.20");
  const text=await bizAiReply(e,prompt,client.business_name);
  if(!text){
    await e.DB.prepare("UPDATE biz_clients SET balance_paisa=balance_paisa+? WHERE email=?").bind(BIZ_PRICE_PAISA,client.email).run();
    bal=await bizLedger(e,client.email,"refund",BIZ_PRICE_PAISA,"AI fail — refund");
    return {error:"AI reply হয়নি, ৳0.20 refund হয়েছে। আবার চেষ্টা করুন।",code:"ai_fail",balance_paisa:bal};
  }
  return {ok:true,text,balance_paisa:bal,charged_paisa:BIZ_PRICE_PAISA};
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
        if(!prompt)return J({error:"prompt লাগবে"},400); var gerr,oerr;
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
        const order=["gemini","openai","groq","openrouter"];
        const tried=[];
        for(const prov of order){
          const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider=?").bind(prov).first();
          if(!row||!row.api_key){tried.push(prov+":no-key");continue}
          try{
            let text="";
            if(prov==="gemini"){
              for(const model of [row.model,"gemini-2.5-flash-lite","gemini-flash-latest","gemini-2.0-flash-lite","gemini-2.5-flash"].filter(Boolean)){
                const res=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent?key="+encodeURIComponent(row.api_key),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
                const d=await res.json().catch(()=>({}));
                if(res.ok){text=(((d.candidates||[])[0]||{}).content||{}).parts?d.candidates[0].content.parts.map(x=>x.text||"").join(""):""; if(text)break;}
                else gerr=(typeof gerr!=="undefined"?gerr+" | ":"")+model+" http "+res.status+" "+String((d.error&&d.error.message)||"").slice(0,90);
              }
              if(!text)throw new Error("gemini "+(typeof gerr!=="undefined"?gerr:"fail"));
            }else{
              const base=prov==="openai"?"https://api.openai.com/v1":prov==="groq"?"https://api.groq.com/openai/v1":"https://openrouter.ai/api/v1";
              oerr=undefined; const models=[row.model,...(prov==="openai"?["gpt-4o-mini"]:prov==="groq"?["llama-3.3-70b-versatile","llama-3.1-8b-instant"]:["google/gemini-2.5-flash:free","meta-llama/llama-3.3-70b-instruct:free","deepseek/deepseek-chat-v3-0324:free"])].filter(Boolean);
              for(const model of models){
                const res=await fetch(base+"/chat/completions",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+row.api_key},body:JSON.stringify({model,messages:[{role:"user",content:prompt}]})});
                const d=await res.json().catch(()=>({}));
                if(res.ok){text=((d.choices||[])[0]||{}).message&&d.choices[0].message.content||""; if(text)break;}
                else oerr=(typeof oerr!=="undefined"?oerr+" | ":"")+model+" http "+res.status+" "+String((d.error&&d.error.message)||"").slice(0,90);
              }
              if(!text)throw new Error(prov+" "+(typeof oerr!=="undefined"?oerr:"fail"));
            }
            if(text)return J({ok:true,provider:prov,text});
            tried.push(prov+":empty");
          }catch(err){tried.push(prov+":"+String(err.message||err).slice(0,400))}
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

    if(url.pathname.startsWith("/api/biz/")){
      await bizTables(e);
      // Public embed chat (site widget, embed_key auth)
      if(url.pathname==="/api/biz/embed-chat"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const prompt=String(b.prompt||"").slice(0,4000);
        if(!prompt||!b.key)return J({error:"key/prompt লাগবে"},400);
        const client=await e.DB.prepare("SELECT * FROM biz_clients WHERE embed_key=? AND site_active=1").bind(String(b.key)).first();
        if(!client)return J({error:"Embed key ঠিক নেই বা site activation হয়নি"},403);
        const out=await bizChargeChat(e,client,prompt);
        return J(out,out.ok?200:402);
      }
      const email=await verifyUser(r);
      if(!email)return J({error:"Google login লাগবে।"},401);
      const isAdmin=ADMINS.includes(email);
      if(url.pathname==="/api/biz/signup"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const name=String(b.business_name||"").trim().slice(0,120);
        if(!name)return J({error:"ব্যবসার নাম লাগবে"},400);
        let c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        if(!c){
          await e.DB.prepare("INSERT INTO biz_clients(email,business_name,site_url,page_url,status,created_at) VALUES(?,?,?,?,?,datetime('now'))").bind(email,name,String(b.site_url||"").slice(0,300),String(b.page_url||"").slice(0,300),"trial").run();
          c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        }else{
          await e.DB.prepare("UPDATE biz_clients SET business_name=?,site_url=?,page_url=? WHERE email=?").bind(name,String(b.site_url||c.site_url||"").slice(0,300),String(b.page_url||c.page_url||"").slice(0,300),email).run();
          c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        }
        let trialGranted=false;
        if(!c.trial_used){
          const exp=new Date(Date.now()+7*864e5).toISOString();
          await e.DB.prepare("UPDATE biz_clients SET trial_used=1,trial_expires=?,balance_paisa=balance_paisa+? WHERE email=?").bind(exp,BIZ_TRIAL_PAISA,email).run();
          await bizLedger(e,email,"trial",BIZ_TRIAL_PAISA,"Free trial ৳50 / 7 days");
          trialGranted=true;
          c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        }
        return J({ok:true,client:c,trial_granted:trialGranted,is_admin:isAdmin});
      }
      if(url.pathname==="/api/biz/me"&&r.method==="GET"){
        const c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        if(!c)return J({ok:true,client:null,is_admin:isAdmin});
        const ledger=(await e.DB.prepare("SELECT id,type,amount_paisa,balance_after_paisa,note,created_at FROM biz_ledger WHERE email=? ORDER BY id DESC LIMIT 30").bind(email).all()).results||[];
        const topups=(await e.DB.prepare("SELECT id,amount_paisa,method,trxid,status,created_at FROM biz_topups WHERE email=? ORDER BY id DESC LIMIT 10").bind(email).all()).results||[];
        return J({ok:true,client:c,ledger,topups,is_admin:isAdmin});
      }
      if(url.pathname==="/api/biz/topup"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const taka=Math.floor(Number(b.amount_taka||0));
        if(taka<1000)return J({error:"Minimum top-up ৳1,000"},400);
        if(!["bkash","nagad","bank"].includes(String(b.method)))return J({error:"method: bkash/nagad/bank"},400);
        if(!String(b.trxid||"").trim())return J({error:"TrxID লাগবে"},400);
        const c=await e.DB.prepare("SELECT email FROM biz_clients WHERE email=?").bind(email).first();
        if(!c)return J({error:"আগে signup করুন"},400);
        const info=await e.DB.prepare("INSERT INTO biz_topups(email,amount_paisa,method,trxid) VALUES(?,?,?,?)").bind(email,taka*100,String(b.method),String(b.trxid).trim().slice(0,80)).run();
        return J({ok:true,id:info.meta&&info.meta.last_row_id,status:"pending",note:"Payment verify হলে balance যোগ হবে।"});
      }
      if(url.pathname==="/api/biz/activate"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        let c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        if(!c)return J({error:"আগে signup করুন"},400);
        if(b.kind==="site"){
          let key=c.embed_key;
          if(!key){key="bb_"+crypto.randomUUID().replace(/-/g,"");await e.DB.prepare("UPDATE biz_clients SET embed_key=? WHERE email=?").bind(key,email).run()}
          await e.DB.prepare("UPDATE biz_clients SET site_active=1,status=CASE WHEN status='trial' THEN 'active' ELSE status END WHERE email=?").bind(email).run();
        }else if(b.kind==="page"){
          if(b.page_url)await e.DB.prepare("UPDATE biz_clients SET page_url=? WHERE email=?").bind(String(b.page_url).slice(0,300),email).run();
          await e.DB.prepare("UPDATE biz_clients SET page_active=1 WHERE email=?").bind(email).run();
        }else return J({error:"kind: site/page"},400);
        c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        return J({ok:true,client:c});
      }
      if(url.pathname==="/api/biz/chat"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const prompt=String(b.prompt||"").slice(0,4000);
        if(!prompt)return J({error:"prompt লাগবে"},400); var gerr,oerr;
        const c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        if(!c)return J({error:"আগে signup করে free trial নিন"},400);
        const out=await bizChargeChat(e,c,prompt);
        return J(out,out.ok?200:402);
      }
      if(url.pathname.startsWith("/api/biz/admin/")){
        if(!isAdmin)return J({error:"Owner-admin only"},403);
        if(url.pathname==="/api/biz/admin/clients"&&r.method==="GET"){
          const clients=(await e.DB.prepare("SELECT * FROM biz_clients ORDER BY created_at DESC LIMIT 200").all()).results||[];
          const topups=(await e.DB.prepare("SELECT * FROM biz_topups WHERE status='pending' ORDER BY id ASC LIMIT 100").all()).results||[];
          return J({ok:true,clients,pending_topups:topups});
        }
        if(url.pathname==="/api/biz/admin/topup-approve"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          const t=await e.DB.prepare("SELECT * FROM biz_topups WHERE id=? AND status='pending'").bind(Number(b.id||0)).first();
          if(!t)return J({error:"Pending top-up পাওয়া যায়নি"},404);
          await e.DB.prepare("UPDATE biz_topups SET status='approved' WHERE id=?").bind(t.id).run();
          await e.DB.prepare("UPDATE biz_clients SET balance_paisa=balance_paisa+?,status='active' WHERE email=?").bind(t.amount_paisa,t.email).run();
          const bal=await bizLedger(e,t.email,"topup",t.amount_paisa,t.method+" TrxID "+t.trxid+" approved");
          return J({ok:true,email:t.email,balance_paisa:bal});
        }
        if(url.pathname==="/api/biz/admin/topup-reject"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          await e.DB.prepare("UPDATE biz_topups SET status='rejected' WHERE id=? AND status='pending'").bind(Number(b.id||0)).run();
          return J({ok:true});
        }
        if(url.pathname==="/api/biz/admin/pause"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          const st=b.status==="paused"?"paused":"active";
          await e.DB.prepare("UPDATE biz_clients SET status=? WHERE email=?").bind(st,String(b.email||"").toLowerCase()).run();
          return J({ok:true,status:st});
        }
      }
      return J({error:"Not found"},404);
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
