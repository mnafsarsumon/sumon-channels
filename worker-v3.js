const CORS={"Access-Control-Allow-Origin":"https://mnafsarsumon.github.io","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization"};
const J=(o,s=200)=>Response.json(o,{status:s,headers:CORS});
const ADMINS=["mnafsarsumon@gmail.com","promosibd@gmail.com"];
const PROVIDERS=["gemini","openai","groq","openrouter","claude"];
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
      return J({error:"Not found"},404);
    }
    const m=url.pathname.match(/^\/api\/chatter-relay\/([a-z0-9-]{20,80})$/);
    const pm=url.pathname.match(/^\/api\/chatter-presence\/([a-z0-9-]{20,80})$/);
    if(pm&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_presence(topic TEXT PRIMARY KEY,name TEXT,last_seen TEXT)").run();await e.DB.prepare("INSERT INTO chatter_presence(topic,name,last_seen) VALUES(?,?,datetime('now')) ON CONFLICT(topic) DO UPDATE SET name=excluded.name,last_seen=datetime('now')").bind(pm[1],String(b.name||"").slice(0,80)).run();return J({ok:true})}
    if(url.pathname==="/api/chatter-presence"&&r.method==="GET"){let results=[];try{results=(await e.DB.prepare("SELECT name,last_seen FROM chatter_presence").all()).results||[]}catch{}return J({presence:results})}
    if(m&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_relay(id INTEGER PRIMARY KEY AUTOINCREMENT,topic TEXT,kind TEXT,sender TEXT,body TEXT,created_at TEXT DEFAULT (datetime('now')))").run();await e.DB.prepare("INSERT INTO chatter_relay(topic,kind,sender,body) VALUES(?,?,?,?)").bind(m[1],String(b.kind||"").slice(0,20),String(b.from||"").slice(0,80),JSON.stringify(b).slice(0,2000)).run();return J({ok:true})}
    if(m&&r.method==="GET"){const since=Number(url.searchParams.get("since")||0);let results=[];try{results=(await e.DB.prepare("SELECT id,kind,sender,body,created_at FROM chatter_relay WHERE topic=? AND id>? ORDER BY id ASC LIMIT 20").bind(m[1],since).all()).results||[]}catch{}return J({messages:results.map(x=>({id:x.id,kind:x.kind,from:x.sender,text:(JSON.parse(x.body||"{}").text||""),at:x.created_at}))})}
  }catch(err){return J({error:String(err&&err.message||err).slice(0,200)},500)}
  let ok=0;try{ok=(await e.DB.prepare("SELECT 1 ok").first()).ok}catch{}
  return J({ok:!!ok,service:"promosibd-api",name:"Content Publisher API",status:ok?"healthy":"degraded",database:ok?"ok":"error",database_name:"promosibd-backend",timestamp:new Date().toISOString()},ok?200:503);
}};
