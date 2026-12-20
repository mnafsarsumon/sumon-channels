const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization"};
const J=(o,s=200)=>Response.json(o,{status:s,headers:CORS});
const ADMINS=["mnafsarsumon@gmail.com","promosibd@gmail.com"];const EMPLOYEES=["grihosto@gmail.com","eshikash@gmail.com","bdbiyeshadi@gmail.com"];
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

async function bizKnowledgeText(e,scope){
  try{
    await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_knowledge(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT DEFAULT 'bizbondhu',kind TEXT DEFAULT 'qa',question TEXT,answer TEXT,created_at TEXT DEFAULT (datetime('now')))").run();
    const rows=(await e.DB.prepare("SELECT kind,question,answer FROM biz_knowledge WHERE scope IN ('bizbondhu',?) ORDER BY id DESC LIMIT 100").bind(scope||"").all()).results||[];
    return rows.reverse().map(r=>"["+r.kind+"] "+(r.question?("প্রশ্ন: "+r.question+"\n"):"")+"উত্তর/পাঠ: "+r.answer).join("\n\n");
  }catch{return ""}
}

async function bizHandoff(e,scope,question,reply){
  try{
    await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_handoffs(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT,question TEXT,reply TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT (datetime('now')))").run();
    await e.DB.prepare("INSERT INTO biz_handoffs(scope,question,reply) VALUES(?,?,?)").bind(String(scope||"bizbondhu").slice(0,120),String(question||"").slice(0,1000),String(reply||"").slice(0,1000)).run();
  }catch{}
}
async function bizAiReply(e,prompt,businessName,scope){
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS api_keys(provider TEXT PRIMARY KEY,api_key TEXT,model TEXT,updated_at TEXT)").run();
  const know=await bizKnowledgeText(e,scope||""); const sys="তুমি BizBondhu, "+(businessName||"এই ব্যবসা")+"-এর customer support chatbot। বাংলায় ভদ্রভাবে সংক্ষেপে উত্তর দাও। শুধু এই ব্যবসার তথ্য ব্যবহার করো, অন্য ব্যবসার তথ্য মেশাবে না। নিচের জ্ঞান থেকে উত্তর দাও; জ্ঞানে থাকলে কখনো transfer করবে না। জানা না থাকলে বা customer human চাইলে উত্তরের শেষে [TRANSFER_TO_HUMAN] লিখবে।\n\nজ্ঞান:\n"+(know||"")+"\n\nCustomer: "+prompt;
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
  const text=await bizAiReply(e,prompt,client.business_name,client.email);
  if(!text){
    await e.DB.prepare("UPDATE biz_clients SET balance_paisa=balance_paisa+? WHERE email=?").bind(BIZ_PRICE_PAISA,client.email).run();
    bal=await bizLedger(e,client.email,"refund",BIZ_PRICE_PAISA,"AI fail — refund");
    return {error:"AI reply হয়নি, ৳0.20 refund হয়েছে। আবার চেষ্টা করুন।",code:"ai_fail",balance_paisa:bal};
  }
  let outText=text,transfer=false;
  if(text.includes("[TRANSFER_TO_HUMAN]")||/human|মানুষ|এজেন্ট|agent/i.test(prompt)){transfer=true;outText=text.replace("[TRANSFER_TO_HUMAN]","").trim()+"\n\n🙋 আপনাকে human-এর কাছে transfer করলাম — Sumon নিজে যোগাযোগ করবেন। সরাসরি যোগাযোগ: 01876192797 (call/SMS/WhatsApp), promosibd@gmail.com। আপনার নাম আর mobile number-টা দিন।";await bizHandoff(e,client.email,prompt,outText);}
  return {ok:true,text:outText,transfer_to_human:transfer,balance_paisa:bal,charged_paisa:BIZ_PRICE_PAISA};
}

// ===== LifeDesk backend (20 Dec 2026) =====
// Netlify static copy POSTs {action,args} to ./actions; _redirects proxies
// to /api/lifedesk/actions here. Envelope matches @hatch/space-sdk client:
// success {data:...}, failure {error:"..."} with non-200.
// Lock: PIN stored only as salted PBKDF2 hash in ld_kv. Successful
// setup/verify/redeem sets an HttpOnly session cookie (token hash stored);
// every other action requires that cookie once a PIN is set, so the public
// endpoint cannot be read around the lock screen.
const LD_OWNER="promosibd@gmail.com";
const LD_MAX=5, LD_PAUSE=5*60*1000;
async function ldTables(e){
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS ld_kv(key TEXT PRIMARY KEY,value TEXT)").run();
  await e.DB.prepare("CREATE TABLE IF NOT EXISTS ld_rows(id INTEGER PRIMARY KEY AUTOINCREMENT,collection TEXT,data TEXT,created_at TEXT DEFAULT (datetime('now')))").run();
}
async function ldKvGet(e,k){const r=await e.DB.prepare("SELECT value FROM ld_kv WHERE key=?").bind(k).first();return r?r.value:null}
async function ldKvSet(e,k,v){await e.DB.prepare("INSERT INTO ld_kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k,String(v)).run()}
async function ldAll(e,c){const rows=(await e.DB.prepare("SELECT id,data FROM ld_rows WHERE collection=? ORDER BY id ASC").bind(c).all()).results||[];return rows.map(r=>({id:r.id,...JSON.parse(r.data||"{}")}))}
async function ldInsert(e,c,obj){const info=await e.DB.prepare("INSERT INTO ld_rows(collection,data) VALUES(?,?)").bind(c,JSON.stringify(obj)).run();return info.meta.last_row_id}
async function ldUpdate(e,c,id,patch){const r=await e.DB.prepare("SELECT data FROM ld_rows WHERE collection=? AND id=?").bind(c,id).first();if(!r)return false;const o={...JSON.parse(r.data||"{}"),...patch};await e.DB.prepare("UPDATE ld_rows SET data=? WHERE collection=? AND id=?").bind(JSON.stringify(o),c,id).run();return true}
async function ldDelete(e,c,id){await e.DB.prepare("DELETE FROM ld_rows WHERE collection=? AND id=?").bind(c,id).run()}
const ldNow=()=>new Date().toISOString();
const ldHex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
async function ldHashPin(pin){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pin),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:100000,hash:"SHA-256"},key,256);
  return "pbkdf2$100000$"+ldHex(salt)+"$"+ldHex(bits);
}
async function ldVerifyPin(pin,stored){
  const p=String(stored||"").split("$");if(p.length!==4)return false;
  const salt=Uint8Array.from(p[2].match(/../g).map(h=>parseInt(h,16)));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pin),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:Number(p[1])||100000,hash:"SHA-256"},key,256);
  return ldHex(bits)===p[3];
}
async function ldLock(e){try{return JSON.parse(await ldKvGet(e,"lock")||"null")}catch{return null}}
async function ldSaveLock(e,l){await ldKvSet(e,"lock",JSON.stringify(l))}
async function ldSessionCookie(e){
  const tok=ldHex(crypto.getRandomValues(new Uint8Array(32)));
  const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(tok));
  await ldKvSet(e,"session_hash",ldHex(h));
  return "ld_session="+tok+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000";
}
async function ldAuthed(e,req){
  const m=(req.headers.get("Cookie")||"").match(/ld_session=([a-f0-9]{64})/);
  if(!m)return false;
  const stored=await ldKvGet(e,"session_hash");if(!stored)return false;
  const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(m[1]));
  return ldHex(h)===stored;
}
const LD_PUBLIC=new Set(["getLockStatus","setupBoardLock","verifyBoardLock","requestBoardLockReset","requestPinReset","redeemPinReset"]);
const ldHolder=d=>({assign_akash:"আকাশ",assign_nil:"নীল",assign_moni:"মনি",assign_owner:"Md."}[d]||null);
function ldTicket(t,atts){return{id:t.id,ticketCode:t.ticketCode||("T-"+t.id),title:t.title||"",project:t.project||"—",assignee:t.assignee||"",status:t.status||"open",report:t.report||"",channel:t.channel||"",guideline:t.guideline||"",resources:t.resources||"",tools:t.tools||"",deliverable:t.deliverable||"",publishTargets:t.publishTargets||"",language:t.language||"",priority:t.priority||"normal",deadline:t.deadline||"",loginRef:t.loginRef||"",submissionLink:t.submissionLink||"",followupAt:t.followupAt||null,attachments:atts||[],createdAt:t.createdAt||ldNow(),updatedAt:t.updatedAt||t.createdAt||ldNow()}}
async function ldAction(e,req,action,a){
  await ldTables(e);
  const lock=await ldLock(e);
  const isSet=!!(lock&&lock.pinHash);
  if(!LD_PUBLIC.has(action)){
    if(!isSet)throw new Error("আগে Master Owner-এর PIN/password set করুন।");
    if(!(await ldAuthed(e,req)))throw new Error("Board locked — আগে PIN দিয়ে unlock করুন।");
  }
  switch(action){
    case "getLockStatus":return{data:{ownerEmail:LD_OWNER,isSet,lockedUntil:lock&&lock.lockedUntil&&lock.lockedUntil>Date.now()?new Date(lock.lockedUntil).toISOString():null,attemptsLeft:isSet?Math.max(0,LD_MAX-(lock.failedAttempts||0)):LD_MAX}};
    case "setupBoardLock":{
      if(isSet)throw new Error("Lock আগেই set করা আছে — বদলাতে হলে বর্তমান PIN দিয়ে change করুন, অথবা reset চান।");
      const pin=String(a.pin||"");if(pin.length<4||pin.length>64)throw new Error("PIN/password ৪–৬৪ অক্ষরের হতে হবে।");
      await ldSaveLock(e,{pinHash:await ldHashPin(pin),failedAttempts:0,lockedUntil:null});
      return{data:{ok:true},cookie:await ldSessionCookie(e)};
    }
    case "lockBoard":{return{data:{ok:true,message:"Locked"},cookie:"ld_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"}};
    case "verifyBoardLock":{
      if(!isSet)return{data:{ok:false,lockedUntil:null,attemptsLeft:0,message:"এখনো কোনো PIN/password set করা হয়নি — আগে Master Owner-এর lock set করুন।"}};
      if(lock.lockedUntil&&lock.lockedUntil>Date.now())return{data:{ok:false,lockedUntil:new Date(lock.lockedUntil).toISOString(),attemptsLeft:0,message:"অনেকবার ভুল চেষ্টা হয়েছে — নিরাপত্তার জন্য gate কিছুক্ষণ বন্ধ আছে। একটু পরে আবার চেষ্টা করুন।"}};
      if(await ldVerifyPin(String(a.pin||""),lock.pinHash)){
        await ldSaveLock(e,{...lock,failedAttempts:0,lockedUntil:null});
        return{data:{ok:true,lockedUntil:null,attemptsLeft:LD_MAX,message:"Unlocked"},cookie:await ldSessionCookie(e)};
      }
      const att=(lock.failedAttempts||0)+1;
      if(att>=LD_MAX){const until=Date.now()+LD_PAUSE;await ldSaveLock(e,{...lock,failedAttempts:0,lockedUntil:until});
        return{data:{ok:false,lockedUntil:new Date(until).toISOString(),attemptsLeft:0,message:"৫ বার ভুল PIN/password — নিরাপত্তার জন্য gate ৫ মিনিট বন্ধ থাকবে।"}};}
      await ldSaveLock(e,{...lock,failedAttempts:att});
      return{data:{ok:false,lockedUntil:null,attemptsLeft:LD_MAX-att,message:"ভুল PIN/password — আর "+(LD_MAX-att)+" বার চেষ্টা বাকি, তারপর gate ৫ মিনিট বন্ধ হয়ে যাবে।"}};
    }
    case "changeBoardLock":{
      if(!isSet)throw new Error("এখনো কোনো lock set করা হয়নি — আগে set করুন।");
      if(!(await ldVerifyPin(String(a.currentPin||""),lock.pinHash)))throw new Error("বর্তমান PIN/password মিলল না — নতুন PIN set করা হয়নি।");
      const np=String(a.newPin||"");if(np.length<4||np.length>64)throw new Error("PIN/password ৪–৬৪ অক্ষরের হতে হবে।");
      await ldSaveLock(e,{pinHash:await ldHashPin(np),failedAttempts:0,lockedUntil:null});
      return{data:{ok:true},cookie:await ldSessionCookie(e)};
    }
    case "requestBoardLockReset":{
      const items=await ldAll(e,"pending");
      const ex=items.find(i=>i.project==="LifeDesk Board Lock");
      if(ex)return{data:{ok:true,alreadyPending:true}};
      await ldInsert(e,"pending",{who:"নীল",toWhom:"Md.",dateText:new Date().toLocaleDateString("en-GB",{timeZone:"Asia/Dhaka"}),timeText:"",project:"LifeDesk Board Lock",purpose:"Board lock-এর PIN/password ভুলে গেছেন — reset চাই",softUrl:"LifeDesk — Board Lock",pageName:"Lock screen",sortOrder:items.length+1,round:1,holder:"Md.",createdAt:ldNow()});
      return{data:{ok:true,alreadyPending:false}};
    }
    case "requestPinReset":{
      if(!isSet)throw new Error("এখনো কোনো PIN/password set করা হয়নি — reset-এর দরকার নেই, lock screen থেকেই প্রথম PIN set করুন।");
      // No mail sender on Worker: token issued, delivery via parent agent.
      const tok=ldHex(crypto.getRandomValues(new Uint8Array(32)));
      await ldKvSet(e,"pin_reset",JSON.stringify({hash:await ldHashPin(tok),expiresAt:Date.now()+30*60*1000,attempts:0,createdAt:Date.now()}));
      return{data:{ok:true,email:LD_OWNER,expiresAt:new Date(Date.now()+30*60*1000).toISOString(),deliveryTaskId:null}};
    }
    case "redeemPinReset":{
      if(!isSet)return{data:{ok:false,lockedUntil:null,attemptsLeft:0,message:"এখনো কোনো PIN/password set করা হয়নি — এই link দিয়ে reset করার কিছু নেই।"}};
      let rec=null;try{rec=JSON.parse(await ldKvGet(e,"pin_reset")||"null")}catch{}
      if(!rec||rec.expiresAt<=Date.now())return{data:{ok:false,lockedUntil:null,attemptsLeft:0,message:"কোনো চালু reset link নেই — মেয়াদ শেষ বা আগেই ব্যবহার হয়েছে।"}};
      if(!(await ldVerifyPin(String(a.token||""),rec.hash))){
        rec.attempts=(rec.attempts||0)+1;
        if(rec.attempts>=5)await ldKvSet(e,"pin_reset","null");else await ldKvSet(e,"pin_reset",JSON.stringify(rec));
        return{data:{ok:false,lockedUntil:null,attemptsLeft:Math.max(0,5-rec.attempts),message:"Reset link-টা মিলল না।"}};
      }
      const np=String(a.newPin||"");if(np.length<4||np.length>64)throw new Error("PIN/password ৪–৬৪ অক্ষরের হতে হবে।");
      await ldSaveLock(e,{pinHash:await ldHashPin(np),failedAttempts:0,lockedUntil:null});
      await ldKvSet(e,"pin_reset","null");
      return{data:{ok:true,lockedUntil:null,attemptsLeft:LD_MAX,message:"নতুন PIN/password set হয়ে গেছে — board unlock হলো।"},cookie:await ldSessionCookie(e)};
    }
    case "listPendingItems":{
      const items=await ldAll(e,"pending"),decs=await ldAll(e,"decisions"),coms=await ldAll(e,"comments");
      const mapped=items.map(it=>{
        const mine=decs.filter(d=>d.pendingItemId===it.id).sort((x,y)=>y.id-x.id);
        const cur=mine.find(d=>!it.lastResetAt||d.decidedAt>it.lastResetAt);
        return{id:it.id,who:it.who||"",toWhom:it.toWhom||"",dateText:it.dateText||"",timeText:it.timeText||"",project:it.project||"",purpose:it.purpose||"",softUrl:it.softUrl||"—",pageName:it.pageName||"—",sortOrder:it.sortOrder||0,createdAt:it.createdAt||ldNow(),currentDecision:cur?cur.decision:"pending",decidedAt:cur?cur.decidedAt:null,decisionCount:mine.length,comments:coms.filter(c=>c.pendingItemId===it.id).map(c=>({id:c.id,comment:c.comment,createdAt:c.createdAt})),attachments:[],round:it.round||1,rectifiedAt:it.rectifiedAt||null,holder:it.holder||"নীল",reopenedAt:it.reopenedAt||null};
      }).sort((x,y)=>((x.currentDecision==="pending"?0:1)-(y.currentDecision==="pending"?0:1))||x.sortOrder-y.sortOrder);
      return{data:{items:mapped,totalPending:mapped.filter(m=>m.currentDecision==="pending").length}};
    }
    case "addPendingItem":{
      const items=await ldAll(e,"pending");
      const id=await ldInsert(e,"pending",{who:a.who||"নীল",toWhom:a.toWhom||"Md.",dateText:a.dateText||"",timeText:a.timeText||"",project:a.project||"",purpose:a.purpose||"",softUrl:a.softUrl||"—",pageName:a.pageName||"—",sortOrder:a.sortOrder??items.length+1,round:1,holder:a.holder||"নীল",createdAt:ldNow()});
      return{data:{id}};
    }
    case "recordDecision":{
      const items=await ldAll(e,"pending");const it=items.find(i=>i.id===a.pendingItemId);
      if(!it)throw new Error("Pending item not found");
      const decidedAt=ldNow();
      const id=await ldInsert(e,"decisions",{pendingItemId:a.pendingItemId,decision:a.decision,decidedAt});
      const h=ldHolder(a.decision);
      if(h)await ldUpdate(e,"pending",it.id,{holder:h});
      return{data:{id,decidedAt}};
    }
    case "listDecisions":{
      const decs=(await ldAll(e,"decisions")).sort((x,y)=>y.id-x.id).slice(0,a.limit||100);
      const items=await ldAll(e,"pending");
      return{data:{decisions:decs.map(d=>{const it=items.find(i=>i.id===d.pendingItemId)||{};return{id:d.id,pendingItemId:d.pendingItemId,project:it.project||"—",purpose:it.purpose||"—",who:it.who||"—",decision:d.decision,decidedAt:d.decidedAt}})}};
    }
    case "resetDecision":{
      const items=await ldAll(e,"pending");const it=items.find(i=>i.id===a.pendingItemId);
      if(!it)throw new Error("Pending item not found");
      await ldUpdate(e,"pending",it.id,{lastResetAt:ldNow(),round:(it.round||1)+1});
      return{data:{ok:true}};
    }
    case "addComment":{
      const id=await ldInsert(e,"comments",{pendingItemId:a.pendingItemId,comment:String(a.comment||"").slice(0,1000),createdAt:ldNow()});
      return{data:{id,createdAt:ldNow()}};
    }
    case "listComments":{
      const coms=(await ldAll(e,"comments")).sort((x,y)=>y.id-x.id).slice(0,a.limit||100);
      const items=await ldAll(e,"pending");
      return{data:{comments:coms.map(c=>{const it=items.find(i=>i.id===c.pendingItemId)||{};return{id:c.id,pendingItemId:c.pendingItemId,project:it.project||"—",purpose:it.purpose||"—",who:it.who||"—",comment:c.comment,createdAt:c.createdAt}})}};
    }
    case "listBoard":{
      const secs=await ldAll(e,"boardSections"),cards=await ldAll(e,"boardCards");
      return{data:{sections:secs.map(s=>({id:s.id,title:s.title||"",sub:s.sub||"",cards:cards.filter(c=>c.sectionId===s.id).map(c=>({id:c.id,title:c.title||"",badge:c.badge||"",badgeClass:c.badgeClass||"",accent:c.accent||"#0a5c48",cardType:c.cardType||"professional",desc:c.desc||c.description||"",facts:c.facts||[],links:c.links||[]}))}))}};
    }
    case "getHubState":{
      const tickets=await ldAll(e,"tickets");
      return{data:{tickets:tickets.map(t=>ldTicket(t)),lastSync:await ldKvGet(e,"hub_last_sync"),openCount:tickets.filter(t=>(t.status||"open")!=="done").length}};
    }
    case "listTickets":{const t=await ldAll(e,"tickets");return{data:{tickets:t.map(x=>ldTicket(x))}}}
    case "addTicket":{
      const tickets=await ldAll(e,"tickets");
      const code=a.ticketCode||("T-"+(tickets.length+1));
      const id=await ldInsert(e,"tickets",{...a,ticketCode:code,status:a.status||"open",createdAt:ldNow(),updatedAt:ldNow()});
      return{data:{id,ticketCode:code}};
    }
    case "updateTicket":{
      const {id,...patch}=a;
      const ok=await ldUpdate(e,"tickets",id,{...patch,updatedAt:ldNow()});
      if(!ok)throw new Error("Ticket not found");
      return{data:{ok:true}};
    }
    case "followUpTicket":{
      const mid=await ldInsert(e,"teamMessages",{authorKey:"nil",kind:"message",audience:"all",body:"Follow-up: "+(a.ticketCode||a.id||""),mentions:[],pinned:false,status:"open",ticketCode:a.ticketCode||"",createdAt:ldNow(),updatedAt:ldNow()});
      return{data:{ok:true,messageId:mid}};
    }
    case "distributeTask":{
      const codes=[];
      for(const asg of (a.assignees||["nil"])){
        const tickets=await ldAll(e,"tickets");
        const code="T-"+(tickets.length+1);
        await ldInsert(e,"tickets",{ticketCode:code,title:a.title||"",project:a.project||"Content Distribution",assignee:asg,status:"open",report:a.note||"",channel:a.channel||"",guideline:a.guideline||"",resources:a.resources||"",tools:a.tools||"",deliverable:a.deliverable||"",publishTargets:a.publishTargets||"",language:a.language||"",priority:a.priority||"normal",deadline:a.deadline||"",loginRef:a.loginRef||"",createdAt:ldNow(),updatedAt:ldNow()});
        codes.push(code);
      }
      return{data:{ok:true,ticketCodes:codes,ticketCode:codes[0]||"",messageId:0}};
    }
    case "listInboxItems":{const items=await ldAll(e,"inbox");return{data:{items:items.map(i=>({id:i.id,source:i.source||"Other",title:i.title||"",note:i.note||"",link:i.link||"",status:i.status||"open",createdAt:i.createdAt||ldNow()}))}}}
    case "addInboxItem":{const id=await ldInsert(e,"inbox",{source:a.source||"Other",title:a.title||"",note:a.note||"",link:a.link||"",status:"open",createdAt:ldNow()});return{data:{id}}}
    case "markInboxDone":{await ldUpdate(e,"inbox",a.id,{status:a.done?"done":"open"});return{data:{ok:true}}}
    case "listHosting":{
      const accs=await ldAll(e,"hosting");
      return{data:{accounts:accs.map(x=>({id:x.id,accountKey:x.accountKey||"",title:x.title||"",primaryDomain:x.primaryDomain||"",accent:x.accent||"#0a5c48",badge:x.badge||"",badgeClass:x.badgeClass||"",desc:x.desc||x.description||"",totalCapacity:x.totalCapacity||"—",usedText:x.usedText||"—",lastAutoUpdate:x.lastAutoUpdate||null,sites:x.sites||[],slices:x.slices||[]}))}};
    }
    case "getAgentCredits":{
      const agents=await ldAll(e,"agentCredits");
      return{data:{refreshedAtText:await ldKvGet(e,"agent_credits_refreshed"),agents:agents.map(x=>({id:x.id,agentKey:x.agentKey||"",name:x.name||"",email:x.email||"",plan:x.plan||"Free",weeklyUsedPct:x.weeklyUsedPct||0,weeklyResetText:x.weeklyResetText||"",poolUsedPct:x.poolUsedPct||0,poolLeftText:x.poolLeftText||"",updatedAt:x.updatedAt||ldNow()}))}};
    }
    case "getAiToolCredits":{
      const tools=await ldAll(e,"aiTools");
      return{data:{refreshedAtText:await ldKvGet(e,"ai_tools_refreshed"),tools:tools.map(x=>({id:x.id,toolKey:x.toolKey||"",name:x.name||"",account:x.account||"",plan:x.plan||"",accent:x.accent||"#0a5c48",updatedText:x.updatedText||"",updatedAt:x.updatedAt||ldNow(),lines:(x.lines||[]).map((l,i)=>({id:l.id||i+1,label:l.label||"",detail:l.detail||"",usedPct:l.usedPct??null,refreshText:l.refreshText||""}))}))}};
    }
    case "getTodayProductions":{
      const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Dhaka"}).format(new Date());
      const label=new Intl.DateTimeFormat("bn-BD",{timeZone:"Asia/Dhaka",weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(new Date());
      const rows=await ldAll(e,"productions");
      const todays=rows.filter(r=>r.prodDate===today),ongoing=rows.filter(r=>r.prodDate!==today&&["in_progress","ready","ready_review"].includes(r.status));
      const group=list=>{const g=[];for(const r of list){let x=g.find(y=>y.channel===r.channel);if(!x){x={channel:r.channel,items:[]};g.push(x)}x.items.push({id:r.id,prodDate:r.prodDate,channel:r.channel,title:r.title||"",status:r.status||"in_progress",note:r.note||"",link:r.link||"",dateLabel:r.prodDate})}return g};
      return{data:{today,todayLabel:label,totalCount:todays.length,channelCount:new Set(todays.map(r=>r.channel)).size,groups:group(todays),ongoingCount:ongoing.length,ongoingGroups:group(ongoing)}};
    }
    case "getChannelStats":{
      const stats=await ldAll(e,"channelStats");
      return{data:{stats:stats.map(x=>({id:x.id,channelKey:x.channelKey||"",subscribers:x.subscribers||"—",newSubscribers:x.newSubscribers||"—",views:x.views||"—",watchTime:x.watchTime||"—",updatedText:x.updatedText||"তথ্য আসেনি এখনো"}))}};
    }
    case "getBanks":{
      const banks=await ldAll(e,"banks");
      return{data:{banks:banks.map(b=>({bankKey:b.bankKey||"",name:b.name||"",bnLabel:b.bnLabel||"",emoji:b.emoji||"🗄️",accent:b.accent||"#0a5c48",count:b.count||0,sizeText:b.sizeText||"",description:b.description||"",listedEntries:b.listedEntries||0,subCounts:b.subCounts||[]})),totalCount:banks.reduce((s,b)=>s+(b.count||0),0),syncedAtText:(await ldKvGet(e,"banks_synced_at"))||""}};
    }
    case "getBankFiles":{
      let files=(await ldAll(e,"bankFiles")).filter(f=>f.bankKey===a.bankKey);
      if(a.query)files=files.filter(f=>(f.name||"").toLowerCase().includes(String(a.query).toLowerCase()));
      const total=files.length;
      files=files.slice(a.offset||0,(a.offset||0)+(a.limit||50));
      return{data:{total,files:files.map(f=>({id:f.id,subBank:f.subBank||"",name:f.name||"",group:f.group||f.groupLabel||"",path:f.path||"",sizeText:f.sizeText||"",dateText:f.dateText||"",status:f.status||"",note:f.note||"",fileCount:f.fileCount||1,sourceIndex:f.sourceIndex||""}))}};
    }
    case "getLiveFeed":{
      const sites=await ldAll(e,"siteMetrics");
      return{data:{sites:sites.map(x=>({id:x.id,siteKey:x.siteKey||"",name:x.name||"",domain:x.domain||"",url:x.url||"",status:x.status||"building",accent:x.accent||"#0a5c48",newVisitor:x.newVisitor||"—",registerCount:x.registerCount||"—",totalTime:x.totalTime||"—",conversation:x.conversation||"—",origin:x.origin||"—",gender:x.gender||"—",location:x.location||"—",gadgets:x.gadgets||"—",auditNote:x.auditNote||"audit চলছে — সংখ্যা এখনো আসেনি",updatedText:x.updatedText||""})),channels:[]}};
    }
    case "listTeamMessages":{
      const msgs=(await ldAll(e,"teamMessages")).slice(-(a.limit||200));
      const names={owner:"আপনি (Owner)",nil:"নীল",akash:"আকাশ",moni:"মনি",mukta:"মুক্তা"};
      return{data:{messages:msgs.map(m=>({id:m.id,authorKey:m.authorKey||"owner",authorName:names[m.authorKey]||"আপনি (Owner)",kind:m.kind||"message",audience:m.audience||"all",body:m.body||"",parentId:m.parentId||null,parentAuthorName:"",parentBody:"",mentions:m.mentions||[],forwardedFrom:m.forwardedFrom||"",forwardedFromId:m.forwardedFromId||null,pinned:!!m.pinned,status:m.status||"open",ticketCode:m.ticketCode||"",attachments:[],createdAt:m.createdAt||ldNow(),updatedAt:m.updatedAt||m.createdAt||ldNow()})),total:msgs.length,openSharedTasks:msgs.filter(m=>m.kind==="shared_task"&&m.status!=="done").length,pinnedCount:msgs.filter(m=>m.pinned).length}};
    }
    case "postTeamMessage":{
      const body=String(a.body||"");
      const mentions=[];const alias={nil:["@নীল","@nil"],akash:["@আকাশ","@akash"],moni:["@মনি","@moni"],mukta:["@মুক্তা","@mukta"],owner:["@আপনি","@owner"]};
      for(const k in alias)if(alias[k].some(x=>body.toLowerCase().includes(x)))mentions.push(k);
      let ticketCode="";
      if(a.createTicket){
        const tickets=await ldAll(e,"tickets");ticketCode="T-"+(tickets.length+1);
        await ldInsert(e,"tickets",{ticketCode,title:body.slice(0,120),project:"Bondhu Chat",assignee:a.ticketAssignee||a.audience||"nil",status:"open",createdAt:ldNow(),updatedAt:ldNow()});
      }
      const id=await ldInsert(e,"teamMessages",{authorKey:a.authorKey||"owner",kind:a.kind||"message",audience:a.audience||"all",body,parentId:a.parentId||null,mentions,pinned:!!a.pinned,status:"open",ticketCode,createdAt:ldNow(),updatedAt:ldNow()});
      return{data:{id,ticketCode,mentions}};
    }
    case "updateTeamMessage":{const{id,...patch}=a;await ldUpdate(e,"teamMessages",id,{...patch,updatedAt:ldNow()});return{data:{ok:true}}}
    case "deleteTeamMessage":{await ldDelete(e,"teamMessages",a.id);return{data:{ok:true}}}
    case "listLoginBank":{
      const entries=await ldAll(e,"loginBank");
      return{data:{entries:entries.map(x=>({id:x.id,service:x.service||"",account:x.account||"",holder:x.holder||"",channel:x.channel||"",allowedUsers:x.allowedUsers||"all",vaultStatus:x.vaultStatus||"pending",note:x.note||"",useCount:x.useCount||0,lastUsedBy:x.lastUsedBy||"",lastUsedAt:x.lastUsedAt||null,updatedAt:x.updatedAt||ldNow()}))}};
    }
    case "upsertLoginBankEntry":{
      if(a.id){const{id,...patch}=a;await ldUpdate(e,"loginBank",id,{...patch,updatedAt:ldNow()});return{data:{id}}}
      const id=await ldInsert(e,"loginBank",{...a,useCount:0,lastUsedBy:"",lastUsedAt:null,updatedAt:ldNow()});
      return{data:{id}};
    }
    case "deleteLoginBankEntry":{await ldDelete(e,"loginBank",a.id);return{data:{ok:true}}}
    case "importKnownLogins":{
      const list=a.entries||a.logins||[];let added=0;
      const existing=await ldAll(e,"loginBank");
      for(const en of list){
        if(existing.some(x=>x.service===en.service&&x.account===en.account))continue;
        await ldInsert(e,"loginBank",{...en,useCount:0,updatedAt:ldNow()});added++;
      }
      const total=(await ldAll(e,"loginBank")).length;
      return{data:{added,skipped:list.length-added,total}};
    }
    case "requestLoginUse":{
      const entries=await ldAll(e,"loginBank");const en=entries.find(x=>x.id===a.id||x.id===a.entryId);
      if(!en)throw new Error("Login bank entry not found");
      const useCount=(en.useCount||0)+1;
      await ldUpdate(e,"loginBank",en.id,{useCount,lastUsedBy:a.requestedBy||a.by||"নীল",lastUsedAt:ldNow()});
      const pendingItemId=await ldInsert(e,"pending",{who:a.requestedBy||"নীল",toWhom:"Md.",dateText:"",timeText:"",project:"Login Card",purpose:(en.service||"")+" — "+(en.account||"")+" login card চাই",softUrl:"—",pageName:"—",sortOrder:999,round:1,holder:"Md.",createdAt:ldNow()});
      return{data:{ok:true,pendingItemId,useCount}};
    }
    case "addSubmissionAttachment":{
      // Bytes cannot live in D1 safely at 7MB; store metadata only, url empty.
      const size=Math.floor(String(a.dataBase64||"").length*3/4);
      const id=await ldInsert(e,"attachments",{pendingItemId:a.pendingItemId||null,ticketId:a.ticketId||null,teamMessageId:a.teamMessageId||null,fileName:a.fileName||"file",mimeType:a.mimeType||"",sizeBytes:size,uploadedBy:a.uploadedBy||"",note:a.note||"",createdAt:ldNow()});
      return{data:{id,fileName:a.fileName||"file",mimeType:a.mimeType||"",sizeBytes:size,uploadedBy:a.uploadedBy||"",note:a.note||"",createdAt:ldNow(),url:"",isImage:String(a.mimeType||"").startsWith("image/"),isPdf:a.mimeType==="application/pdf"}};
    }
    case "deleteSubmissionAttachment":{await ldDelete(e,"attachments",a.id);return{data:{ok:true}}}
    case "shareChannelMap":{
      const tickets=await ldAll(e,"tickets");const code="T-"+(tickets.length+1);
      await ldInsert(e,"tickets",{ticketCode:code,title:a.title||"Channel Map",project:"Channel Map",assignee:a.assignee||"nil",status:"open",report:a.note||"",createdAt:ldNow(),updatedAt:ldNow()});
      const messageId=await ldInsert(e,"teamMessages",{authorKey:"nil",kind:"shared_task",audience:a.assignee||"all",body:"Channel Map — "+code,mentions:[],pinned:false,status:"open",ticketCode:code,createdAt:ldNow(),updatedAt:ldNow()});
      return{data:{ticketCode:code,messageId}};
    }
    default:throw new Error("Unknown LifeDesk action: "+action);
  }
}

/* Chatter Web Push + UTC fix: SQLite datetime('now') is UTC without Z; isoUtc adds Z so Dhaka clients do not see 6h delay. */ function isoUtc(s){return s?String(s).replace(" ","T")+(String(s).endsWith("Z")?"":"Z"):s} function b64uEnc(buf){let bin="";new Uint8Array(buf).forEach(c=>bin+=String.fromCharCode(c));return btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")} function slugOf(name){const s=String(name||"").toLowerCase();if(s.includes("সুমন")||s.includes("sumon"))return"sumon";if(s.includes("নীল")||/\bnil\b|neel|promosi/.test(s))return"nil";if(s.includes("আকাশ")||s.includes("akash"))return"akash";if(s.includes("মনি")||s.includes("moni"))return"moni";if(s.includes("মুক্তা")||s.includes("mukta"))return"mukta";return s.replace(/[^a-z0-9-]/g,"").slice(0,40)||"browser-test"} async function pushTables(e){await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_push_keys(id INTEGER PRIMARY KEY CHECK(id=1),public_key TEXT,private_jwk TEXT,created_at TEXT DEFAULT (datetime('now')))").run();await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_push_subs(endpoint TEXT PRIMARY KEY,slug TEXT,name TEXT,email TEXT,sub TEXT,updated_at TEXT DEFAULT (datetime('now')))").run()} async function vapidKeys(e){await pushTables(e);let row=await e.DB.prepare("SELECT public_key,private_jwk FROM chatter_push_keys WHERE id=1").first();if(row&&row.public_key)return row;const kp=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);const raw=await crypto.subtle.exportKey("raw",kp.publicKey);const jwk=await crypto.subtle.exportKey("jwk",kp.privateKey);const pub=b64uEnc(raw);await e.DB.prepare("INSERT OR REPLACE INTO chatter_push_keys(id,public_key,private_jwk) VALUES(1,?,?)").bind(pub,JSON.stringify(jwk)).run();return{public_key:pub,private_jwk:JSON.stringify(jwk)}} async function hmac(key,data){const k=await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["sign"]);return new Uint8Array(await crypto.subtle.sign("HMAC",k,data))} async function hkdf(salt,ikm,info,len){const prk=await hmac(salt,ikm);const out=[];let prev=new Uint8Array(0);for(let i=1;out.length<len;i++){const d=new Uint8Array(prev.length+info.length+1);d.set(prev);d.set(info,prev.length);d[d.length-1]=i;prev=await hmac(prk,d);out.push(...prev)}return new Uint8Array(out.slice(0,len))} async function sendWebPush(e,sub,payload){const keys=await vapidKeys(e);const endpoint=sub.endpoint;const aud=new URL(endpoint).origin;const enc=new TextEncoder();const head=b64uEnc(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"})));const pay=b64uEnc(enc.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+43200,sub:"mailto:mnafsarsumon@gmail.com"})));const unsigned=head+"."+pay;const priv=await crypto.subtle.importKey("jwk",JSON.parse(keys.private_jwk),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},priv,enc.encode(unsigned));const jwt=unsigned+"."+b64uEnc(sig);const uaPublic=b64u(sub.keys.p256dh);const auth=b64u(sub.keys.auth);const eph=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);const asPublic=new Uint8Array(await crypto.subtle.exportKey("raw",eph.publicKey));const uaKey=await crypto.subtle.importKey("raw",uaPublic,{name:"ECDH",namedCurve:"P-256"},false,[]);const secret=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:uaKey},eph.privateKey,256));const keyInfo=new Uint8Array([...enc.encode("WebPush: info"),0,...uaPublic,...asPublic]);const prk=await hmac(auth,secret);const ikm=(await hmac(prk,new Uint8Array([...keyInfo,1]))).slice(0,32);const salt=crypto.getRandomValues(new Uint8Array(16));const cek=await hkdf(salt,ikm,new Uint8Array([...enc.encode("Content-Encoding: aes128gcm"),0]),16);const nonce=await hkdf(salt,ikm,new Uint8Array([...enc.encode("Content-Encoding: nonce"),0]),12);const plain=new Uint8Array([...enc.encode(JSON.stringify(payload)),2]);const aesKey=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);const cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},aesKey,plain));const body=new Uint8Array(16+4+1+asPublic.length+cipher.length);body.set(salt,0);body.set([0,0,16,0],16);body[20]=asPublic.length;body.set(asPublic,21);body.set(cipher,21+asPublic.length);const resp=await fetch(endpoint,{method:"POST",headers:{Authorization:"vapid t="+jwt+", k="+keys.public_key,"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream",TTL:"86400",Urgency:payload.urgency||"high"},body});return resp.status} async function pushToSlug(e,slug,payload){await pushTables(e);const rows=(await e.DB.prepare("SELECT endpoint,sub FROM chatter_push_subs WHERE slug=?").bind(slug).all()).results||[];let sent=0,failed=0;for(const row of rows){try{const st=await sendWebPush(e,JSON.parse(row.sub),payload);if(st>=200&&st<300)sent++;else{failed++;if(st===404||st===410)await e.DB.prepare("DELETE FROM chatter_push_subs WHERE endpoint=?").bind(row.endpoint).run()}}catch(err){failed++}}return{subs:rows.length,sent,failed}} export default{async fetch(r,e,ctx){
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


      // Facebook OAuth (Meta app: api_keys provider facebook_app, model=App ID, api_key=App Secret)
      const FB_REDIRECT="https://promosibd-api.promosibd.workers.dev/api/facebook/callback";
      if(url.pathname==="/api/facebook/connect"&&r.method==="GET"){
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='facebook_app'").first().catch(()=>null);
        if(!row||!row.model)return J({error:"Facebook App ID admin page-এ save করুন আগে (provider: facebook_app, Model=App ID, Key=App Secret)"},400);
        const auth="https://www.facebook.com/v21.0/dialog/oauth?client_id="+encodeURIComponent(row.model)+"&redirect_uri="+encodeURIComponent(FB_REDIRECT)+"&response_type=code&scope="+encodeURIComponent("pages_show_list,pages_manage_posts,pages_read_engagement")+"&auth_type=rerequest";
        return Response.redirect(auth,302);
      }
      if(url.pathname==="/api/facebook/callback"&&r.method==="GET"){
        const code=url.searchParams.get("code");
        if(!code)return J({error:"code নেই",detail:url.searchParams.get("error_description")||""},400);
        const row=await e.DB.prepare("SELECT api_key,model FROM api_keys WHERE provider='facebook_app'").first();
        if(!row||!row.model||!row.api_key)return J({error:"Facebook App ID/Secret save নেই"},400);
        const tokUrl="https://graph.facebook.com/v21.0/oauth/access_token?client_id="+encodeURIComponent(row.model)+"&redirect_uri="+encodeURIComponent(FB_REDIRECT)+"&client_secret="+encodeURIComponent(row.api_key)+"&code="+encodeURIComponent(code);
        const tr=await fetch(tokUrl);const td=await tr.json().catch(()=>({}));
        if(!tr.ok||!td.access_token)return J({error:"token exchange fail",detail:td.error?.message||tr.status},502);
        // long-lived user token
        const llUrl="https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id="+encodeURIComponent(row.model)+"&client_secret="+encodeURIComponent(row.api_key)+"&fb_exchange_token="+encodeURIComponent(td.access_token);
        const lr=await fetch(llUrl);const ld=await lr.json().catch(()=>({}));
        const userToken=ld.access_token||td.access_token;
        let next="https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,category&limit=100&access_token="+encodeURIComponent(userToken);
        const pages=[];
        while(next){const pr=await fetch(next);const pd=await pr.json().catch(()=>({}));
        if(!pr.ok)return J({error:"Page list fail",detail:pd.error?.message||pr.status},502);
        pages.push(...(pd.data||[]));next=pd.paging&&pd.paging.next?pd.paging.next:null;}
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS facebook_pages(page_id TEXT PRIMARY KEY,name TEXT,category TEXT,access_token TEXT,updated_at TEXT)").run();
        for(const pg of pages){
          await e.DB.prepare("INSERT INTO facebook_pages(page_id,name,category,access_token,updated_at) VALUES(?,?,?,?,datetime('now')) ON CONFLICT(page_id) DO UPDATE SET name=excluded.name,category=excluded.category,access_token=excluded.access_token,updated_at=datetime('now')").bind(String(pg.id),String(pg.name||""),String(pg.category||""),String(pg.access_token||"")).run();
        }
        const list=pages.map(pg=>"<li>"+String(pg.name||pg.id).replace(/</g,"")+" ("+pg.id+")</li>").join("");
        return new Response("<h2>✅ Facebook connect হয়ে গেছে — "+pages.length+"টি Page save হলো</h2><ul>"+list+"</ul><p>এই tab বন্ধ করুন।</p>",{headers:{"Content-Type":"text/html; charset=utf-8"}});
      }
      if(url.pathname==="/api/facebook/pages"&&r.method==="GET"){
        const admin=await verifyAdmin(r);if(!admin)return J({error:"Admin login লাগবে"},401);
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS facebook_pages(page_id TEXT PRIMARY KEY,name TEXT,category TEXT,access_token TEXT,updated_at TEXT)").run();
        const rows=(await e.DB.prepare("SELECT page_id,name,category,updated_at,(access_token IS NOT NULL AND access_token<>'') AS connected FROM facebook_pages ORDER BY name").all()).results||[];
        return J({ok:true,pages:rows});
      }
      if(url.pathname==="/api/facebook/publish"&&r.method==="POST"){
        const admin=await verifyAdmin(r);if(!admin)return J({error:"Admin login লাগবে"},401);
        const b=await r.json().catch(()=>({}));
        const pageId=String(b.page_id||"").trim(),message=String(b.message||"").trim(),link=String(b.link||"").trim();
        if(!pageId||(!message&&!link))return J({error:"page_id আর message/link লাগবে"},400);
        const pg=await e.DB.prepare("SELECT access_token FROM facebook_pages WHERE page_id=?").bind(pageId).first().catch(()=>null);
        if(!pg||!pg.access_token)return J({error:"Page connect নেই — আগে /api/facebook/connect করুন"},400);
        const body=new URLSearchParams({access_token:pg.access_token});
        if(message)body.set("message",message);
        if(link)body.set("link",link);
        const pr=await fetch("https://graph.facebook.com/v21.0/"+encodeURIComponent(pageId)+"/feed",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
        const pd=await pr.json().catch(()=>({}));
        if(!pr.ok||!pd.id)return J({error:"publish fail",detail:pd.error?.message||pr.status},502);
        return J({ok:true,post_id:pd.id,url:"https://www.facebook.com/"+pd.id,page_id:pageId});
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

      
      if(url.pathname==="/api/biz/channels"&&r.method==="POST"){
        const client=await bizClientFromReq(e,r); if(!client)return J({ok:false,error:"আগে signin করুন"},401);
        const b=await r.json().catch(()=>({}));
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,channel TEXT,external_id TEXT,token TEXT,created_at TEXT DEFAULT (datetime('now')),UNIQUE(email,channel))").run();
        await e.DB.prepare("INSERT INTO biz_channels(email,channel,external_id,token) VALUES(?,?,?,?) ON CONFLICT(email,channel) DO UPDATE SET external_id=excluded.external_id,token=excluded.token").bind(client.email,String(b.channel||"").slice(0,30),String(b.external_id||"").slice(0,100),String(b.token||"").slice(0,500)).run();
        return J({ok:true,webhook:"https://promosibd-api.promosibd.workers.dev/api/biz/webhook",verify_token:"bizbondhu-"+client.email.split("@")[0]});
      }
      if(url.pathname==="/api/biz/webhook"&&r.method==="GET"){
        const mode=url.searchParams.get("hub.mode"),tok=url.searchParams.get("hub.verify_token"),ch=url.searchParams.get("hub.challenge");
        if(mode==="subscribe"&&tok&&tok.startsWith("bizbondhu-"))return new Response(ch||"",{status:200});
        return new Response("forbidden",{status:403});
      }
      if(url.pathname==="/api/biz/webhook"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        try{
          const entry=(b.entry||[])[0]||{};
          const msg=((entry.messaging||[])[0])||{};
          const text=msg.message&&msg.message.text;
          const sender=msg.sender&&msg.sender.id;
          const pageId=entry.id;
          if(text&&sender){
            await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,channel TEXT,external_id TEXT,token TEXT,created_at TEXT DEFAULT (datetime('now')),UNIQUE(email,channel))").run();
            const ch=await e.DB.prepare("SELECT * FROM biz_channels WHERE external_id=?").bind(String(pageId||"")).first();
            if(ch){
              const reply=await bizAiReply(e,text,ch.email,ch.email)||"দুঃখিত, human-এর কাছে transfer করছি।";
              await fetch("https://graph.facebook.com/v21.0/me/messages?access_token="+encodeURIComponent(ch.token),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recipient:{id:sender},message:{text:reply.replace("[TRANSFER_TO_HUMAN]","")}})});
            }
          }
        }catch{}
        return J({ok:true});
      }
      
      if(url.pathname==="/api/biz/telegram"&&r.method==="POST"){
        const client=await bizClientFromReq(e,r); if(!client)return J({ok:false,error:"আগে signin করুন"},401);
        const b=await r.json().catch(()=>({})); const token=String(b.token||"").trim();
        if(!token.includes(":"))return J({ok:false,error:"BotFather থেকে সঠিক bot token দিন"},400);
        await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,email TEXT,channel TEXT,external_id TEXT,token TEXT,created_at TEXT DEFAULT (datetime('now')),UNIQUE(email,channel))").run();
        await e.DB.prepare("INSERT INTO biz_channels(email,channel,external_id,token) VALUES(?,?,?,?) ON CONFLICT(email,channel) DO UPDATE SET external_id=excluded.external_id,token=excluded.token").bind(client.email,"telegram",token.split(":")[0],token).run();
        const wh="https://promosibd-api.promosibd.workers.dev/api/biz/telegram-webhook/"+encodeURIComponent(client.email);
        const res=await fetch("https://api.telegram.org/bot"+token+"/setWebhook?url="+encodeURIComponent(wh));
        const d=await res.json().catch(()=>({}));
        return J({ok:!!d.ok,error:d.ok?undefined:"Telegram token ঠিক নেই"});
      }
      if(url.pathname.startsWith("/api/biz/telegram-webhook/")&&r.method==="POST"){
        const email=decodeURIComponent(url.pathname.split("/").pop());
        const b=await r.json().catch(()=>({}));
        const m=b.message||{}; const text=m.text; const chat=m.chat&&m.chat.id;
        if(text&&chat){
          const ch=await e.DB.prepare("SELECT * FROM biz_channels WHERE email=? AND channel='telegram'").bind(email).first();
          if(ch){
            const reply=(await bizAiReply(e,text,email,email)||"দুঃখিত, human-এর কাছে transfer করছি।").replace("[TRANSFER_TO_HUMAN]","");
            await fetch("https://api.telegram.org/bot"+ch.token+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:chat,text:reply})});
          }
        }
        return J({ok:true});
      }
      if(url.pathname==="/api/biz/trial-chat"&&r.method==="POST"){
        const b=await r.json().catch(()=>({}));
        const prompt=String(b.prompt||"").slice(0,4000);
        if(!prompt)return J({error:"prompt লাগবে"},400);
        const base=String(b.knowledge||"").slice(0,6000);
        const know=await bizKnowledgeText(e,"bizbondhu");
        const faq=[[/sales lead|লিড|lead/i,"জি, পারব। BizBondhu customer-এর নাম, mobile number, কোন product-এ আগ্রহী — এসব জিজ্ঞেস করে sales lead ধরে রাখে, যাতে আপনি পরে follow-up করতে পারেন। Order-এর তথ্যও সংগ্রহ করতে পারে।"],[/খরচ|দাম|price|cost|টাকা/i,"BizBondhu-র খরচ প্রতি reply ৳0.20। মানে ১,০০০ reply = ৳200। শুরুতে ৳50 free trial credit (৭ দিন), minimum top-up ৳1,000।"],[/24\/7|সারাদিন|রাত|সবসময়/i,"জি, BizBondhu 24/7 service দেয় — আপনি ঘুমিয়ে থাকলেও customer-এর উত্তর, দাম, delivery তথ্য আর sales lead ধরা চলতে থাকে।"],[/তুমি কে|কে তুমি|কি করতে পারো|কী করতে পারো/i,"আমি BizBondhu, promosibd-এর AI ব্যবসা-বন্ধু chatbot। আপনার ব্যবসার তথ্য শিখে website আর Facebook Page-এ customer-এর প্রশ্নের উত্তর দিই, sales lead ধরি, 24/7।"],[/কিভাবে use|কীভাবে use|কিভাবে ব্যবহার|শুরু করব/i,"খুব সহজ: ১) Google login করে signup, ২) ব্যবসার তথ্য দিন (৳50 free trial পাবেন), ৩) আপনার product/দাম/delivery জ্ঞান শেখান, ৪) website বা Facebook Page-এ connect করুন, ৫) চালু। নিজে নিজেই manage করা যায়, employee লাগে না।"],[/ডেলিভারি|delivery|কতদিনে|ক্যাশ অন|COD|cod/i,"BizBondhu আপনার ব্যবসার delivery তথ্য শিখে customer-কে জানাতে পারে — delivery charge, কতদিন লাগবে, COD আছে কিনা। আপনার ব্যবসার নিয়ম শেখালেই সেই অনুযায়ী উত্তর দেবে।"],[/কিনতে চাই|order করব|অর্ডার|buy/i,"অবশ্যই! আপনার নাম, mobile number আর কোন product-টা চান বলুন — আমি order-এর তথ্য ধরে রাখছি, ব্যবসার পক্ষ থেকে follow-up করা হবে।"],[/ওয়েবসাইটে|website.*বসা|embed|site.*add/i,"Signup-এর পর dashboard থেকে একটা ছোট embed code পাবেন — website-এ বসালেই BizBondhu chat button চালু। WordPress বা যেকোনো site-এ চলে।"],[/facebook|page|মেসেঞ্জার|messenger/i,"জি, Facebook Page-এও BizBondhu চলবে — Page connect করলে Messenger-এ customer-এর প্রশ্নের উত্তর দেবে 24/7।"],[/whatsapp|হোয়াটসঅ্যাপ/i,"WhatsApp-এর জন্য official WhatsApp Business API দিয়ে connect করা যায়, অথবা wa.me link/QR দিয়ে customer-কে chat-এ আনা যায়। Signup-এর পর channel add ধাপে সব option পাবেন।"],[/অফিস|ঠিকানা|কোথায়|যোগাযোগ|contact|ফোন/i,"আমাদের যোগাযোগ: 01876192797 (call/SMS/WhatsApp), promosibd@gmail.com, Mirpur, Dhaka 1216।"],[/discount|ছাড়|অফার|offer/i,"শুরুতে ৳50 free trial credit পাচ্ছেন ৭ দিনের জন্য — আগে ব্যবহার করে দেখুন, তারপর প্রতি reply মাত্র ৳0.20।"],[/telegram|টেলিগ্রাম/i,"জি, Telegram bot দিয়েও BizBondhu চালানো যায় — BotFather থেকে bot বানিয়ে token বসালেই connect হয়ে যাবে।"],[/ভাষা|bangla|english|ইংরেজি/i,"BizBondhu বাংলা আর English দুটোতেই উত্তর দিতে পারে — customer যে ভাষায় লিখবে, সেই ভাষায় জবাব দেবে।"],[/কাপড়|পোশাক|clothing|বোরকা|শাড়ি/i,"কাপড়ের ব্যবসার জন্য BizBondhu size, colour, দাম, stock, delivery charge আর COD তথ্য customer-কে জানাতে পারে, order নিতে নাম-mobile-ঠিকানা সংগ্রহ করতে পারে। আপনার collection-এর তথ্য শেখালেই চলবে।"]];
        for(const [re,ans] of faq){if(re.test(prompt))return J({ok:true,text:ans});}
        const text=await bizAiReply(e,(base?base+"\n\n":"")+prompt,"BizBondhu (promosibd SaaS)","bizbondhu");
        // bizAiReply already includes DB knowledge; base knowledge from page is prepended via prompt wrapper below if needed
        if(!text){await bizHandoff(e,"bizbondhu",prompt,"provider fail");return J({ok:true,text:"দুঃখিত, এই মুহূর্তে আমি উত্তর দিতে পারছি না। আপনাকে human-এর কাছে transfer করছি — Sumon নিজে যোগাযোগ করবেন। সরাসরি যোগাযোগ: 01876192797 (call/SMS/WhatsApp), promosibd@gmail.com। আপনার নাম আর mobile number-টা দিন।",transfer_to_human:true});}
        if(text.includes("[TRANSFER_TO_HUMAN]")||/human|মানুষ|এজেন্ট|agent/i.test(prompt)){
          const clean=text.replace("[TRANSFER_TO_HUMAN]","").trim();
          await bizHandoff(e,"bizbondhu",prompt,clean);
          return J({ok:true,text:clean+"\n\n🙋 আপনাকে human-এর কাছে transfer করলাম — Sumon নিজে যোগাযোগ করবেন। সরাসরি যোগাযোগ: 01876192797 (call/SMS/WhatsApp), promosibd@gmail.com। আপনার নাম আর mobile number-টা দিন।",transfer_to_human:true});
        }
        return J({ok:true,text});
      }
      const email=await verifyUser(r);
      if(!email)return J({error:"Google login লাগবে।"},401);
      const role=ADMINS.includes(email)?"super_admin":EMPLOYEES.includes(email)?"admin":"client";const isAdmin=role!=="client";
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
        return J({ok:true,client:c,trial_granted:trialGranted,is_admin:isAdmin,role});
      }
      if(url.pathname==="/api/biz/me"&&r.method==="GET"){
        const c=await e.DB.prepare("SELECT * FROM biz_clients WHERE email=?").bind(email).first();
        if(!c)return J({ok:true,client:null,is_admin:isAdmin,role});
        const ledger=(await e.DB.prepare("SELECT id,type,amount_paisa,balance_after_paisa,note,created_at FROM biz_ledger WHERE email=? ORDER BY id DESC LIMIT 30").bind(email).all()).results||[];
        const topups=(await e.DB.prepare("SELECT id,amount_paisa,method,trxid,status,created_at FROM biz_topups WHERE email=? ORDER BY id DESC LIMIT 10").bind(email).all()).results||[];
        return J({ok:true,client:c,ledger,topups,is_admin:isAdmin,role});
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
        
        if(url.pathname==="/api/biz/admin/knowledge"&&r.method==="GET"){
          await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_knowledge(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT DEFAULT 'bizbondhu',kind TEXT DEFAULT 'qa',question TEXT,answer TEXT,created_at TEXT DEFAULT (datetime('now')))").run();
          const rows=(await e.DB.prepare("SELECT * FROM biz_knowledge ORDER BY id DESC LIMIT 200").all()).results||[];
          return J({ok:true,knowledge:rows});
        }
        if(url.pathname==="/api/biz/admin/knowledge"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          const items=Array.isArray(b.items)?b.items:[b];
          await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_knowledge(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT DEFAULT 'bizbondhu',kind TEXT DEFAULT 'qa',question TEXT,answer TEXT,created_at TEXT DEFAULT (datetime('now')))").run();
          let added=0;
          for(const it of items.slice(0,200)){
            const answer=String(it.answer||"").trim().slice(0,4000); if(!answer)continue;
            await e.DB.prepare("INSERT INTO biz_knowledge(scope,kind,question,answer) VALUES(?,?,?,?)").bind(String(it.scope||"bizbondhu").slice(0,120),String(it.kind||"qa").slice(0,20),String(it.question||"").slice(0,500),answer).run(); added++;
          }
          return J({ok:true,added});
        }
        if(url.pathname==="/api/biz/admin/knowledge/delete"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          await e.DB.prepare("DELETE FROM biz_knowledge WHERE id=?").bind(Number(b.id||0)).run();
          return J({ok:true});
        }
        
        if(url.pathname==="/api/biz/admin/handoffs"&&r.method==="GET"){
          await e.DB.prepare("CREATE TABLE IF NOT EXISTS biz_handoffs(id INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT,question TEXT,reply TEXT,status TEXT DEFAULT 'pending',created_at TEXT DEFAULT (datetime('now')))").run();
          const rows=(await e.DB.prepare("SELECT * FROM biz_handoffs ORDER BY id DESC LIMIT 100").all()).results||[];
          return J({ok:true,handoffs:rows});
        }
        if(url.pathname==="/api/biz/admin/handoffs/resolve"&&r.method==="POST"){
          const b=await r.json().catch(()=>({}));
          await e.DB.prepare("UPDATE biz_handoffs SET status='done' WHERE id=?").bind(Number(b.id||0)).run();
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

    if(url.pathname==="/api/lifedesk/import"&&r.method==="POST"){
      // One-time migration import (20 Dec 2026, owner ordered). Token hash only.
      const LD_IMPORT_HASH="22b86058ce66bb3d8e72eda619a39aae69abfe1a833d17532d25dfbc8536e447";
      const b=await r.json().catch(()=>({}));
      const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(b.token||"")));
      const hex=Array.from(new Uint8Array(h),x=>x.toString(16).padStart(2,"0")).join("");
      if(hex!==LD_IMPORT_HASH)return J({error:"bad token"},403);
      await ldTables(e);
      if(await ldKvGet(e,"import_done"))return J({error:"import already done"},409);
      const x=b.data||{};const counts={};
      const replace=async(coll,rows)=>{await e.DB.prepare("DELETE FROM ld_rows WHERE collection=?").bind(coll).run();const ids=[];for(const row of rows||[]){const{id,...rest}=row||{};ids.push(await ldInsert(e,coll,rest))}counts[coll]=ids.length;return ids};
      // Board: sections then cards with remapped sectionId
      await e.DB.prepare("DELETE FROM ld_rows WHERE collection IN ('boardSections','boardCards')").run();
      let nCards=0;const secs=(x.board&&x.board.sections)||[];
      for(const sec of secs){const sid=await ldInsert(e,"boardSections",{title:sec.title||"",sub:sec.sub||""});
        for(const c of sec.cards||[]){const{id,...rest}=c;await ldInsert(e,"boardCards",{...rest,sectionId:sid});nCards++}}
      counts.boardSections=secs.length;counts.boardCards=nCards;
      // Pending with id map for decisions/comments
      const pend=(x.pending&&x.pending.items)||[];
      await e.DB.prepare("DELETE FROM ld_rows WHERE collection='pending'").run();
      const pmap={};
      for(const it of pend){const{id,...rest}=it;pmap[id]=await ldInsert(e,"pending",rest)}
      counts.pending=pend.length;
      await replace("decisions",(x.decisions||[]).map(d=>({decision:d.decision,decidedAt:d.decidedAt,pendingItemId:pmap[d.pendingItemId]??d.pendingItemId})));
      await replace("comments",(x.comments||[]).map(c=>({comment:c.comment,createdAt:c.createdAt,pendingItemId:pmap[c.pendingItemId]??c.pendingItemId})));
      await replace("tickets",((x.hub&&x.hub.tickets)||[]).map(t=>{const{attachments,...rest}=t;return rest}));
      await replace("inbox",x.inbox);
      await replace("hosting",x.hosting);
      await replace("agentCredits",(x.agentCredits&&x.agentCredits.agents)||[]);
      await replace("aiTools",(x.aiToolCredits&&x.aiToolCredits.tools)||[]);
      await replace("productions",x.productionsOngoing);
      await replace("channelStats",x.channelStats);
      await replace("banks",(x.banks&&x.banks.banks)||[]);
      await replace("siteMetrics",x.liveFeedSites);
      await replace("teamMessages",x.teamMessages);
      await replace("loginBank",x.loginBank);
      if(x.hub&&x.hub.lastSync)await ldKvSet(e,"hub_last_sync",x.hub.lastSync);
      if(x.agentCredits&&x.agentCredits.refreshedAtText)await ldKvSet(e,"agent_credits_refreshed",x.agentCredits.refreshedAtText);
      if(x.aiToolCredits&&x.aiToolCredits.refreshedAtText)await ldKvSet(e,"ai_tools_refreshed",x.aiToolCredits.refreshedAtText);
      if(x.banks&&x.banks.syncedAtText)await ldKvSet(e,"banks_synced_at",x.banks.syncedAtText);
      await ldKvSet(e,"import_done",new Date().toISOString());
      return J({ok:true,counts});
    }
    if(url.pathname==="/api/lifedesk/actions"&&r.method==="POST"){
      const b=await r.json().catch(()=>({}));
      try{
        const out=await ldAction(e,r,String(b.action||""),b.args||{});
        const headers={...CORS}; if(out.cookie)headers["Set-Cookie"]=out.cookie;
        return Response.json({data:out.data},{headers});
      }catch(err){return J({error:String(err&&err.message||err).slice(0,300)},400)}
    }
    const m=url.pathname.match(/^\/api\/chatter-relay\/([a-z0-9-]{20,80})$/);
    const pm=url.pathname.match(/^\/api\/chatter-presence\/([a-z0-9-]{3,80})$/);
    if(pm&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_presence(topic TEXT PRIMARY KEY,name TEXT,last_seen TEXT)").run();await e.DB.prepare("INSERT INTO chatter_presence(topic,name,last_seen) VALUES(?,?,datetime('now')) ON CONFLICT(topic) DO UPDATE SET name=excluded.name,last_seen=datetime('now')").bind(pm[1],String(b.name||pm[1]).slice(0,80)).run();return J({ok:true,at:new Date().toISOString()})}
    if(url.pathname==="/api/chatter-push/vapid-public"&&r.method==="GET"){const k=await vapidKeys(e);return J({ok:true,publicKey:k.public_key,now:new Date().toISOString()})} if(url.pathname==="/api/chatter-push/subscribe"&&r.method==="POST"){await pushTables(e);const b=await r.json().catch(()=>({}));const sub=b.subscription||{};if(!sub.endpoint||!sub.keys||!sub.keys.p256dh||!sub.keys.auth)return J({error:"bad subscription"},400);const slug=slugOf(b.slug||b.name);await e.DB.prepare("INSERT OR REPLACE INTO chatter_push_subs(endpoint,slug,name,email,sub,updated_at) VALUES(?,?,?,?,?,datetime('now'))").bind(sub.endpoint,slug,String(b.name||slug).slice(0,80),String(b.email||"").slice(0,120),JSON.stringify(sub)).run();return J({ok:true,slug,now:new Date().toISOString()})} if(url.pathname==="/api/chatter-push/test"&&r.method==="POST"){const b=await r.json().catch(()=>({}));const slug=slugOf(b.slug||b.name||"browser-test");const res=await pushToSlug(e,slug,{title:"🔔 Chatter Push test",body:"Web Push কাজ করছে — "+new Date().toISOString()+" (sound muted)",url:"https://mnafsarsumon.github.io/task-handler/chat.html",tag:"chatter-push-test"});return J({ok:true,slug,...res,now:new Date().toISOString()})} if(url.pathname==="/api/chatter-push/status"&&r.method==="GET"){await pushTables(e);const rows=(await e.DB.prepare("SELECT slug,COUNT(*) c,MAX(updated_at) u FROM chatter_push_subs GROUP BY slug").all()).results||[];return J({ok:true,subs:rows.map(x=>({slug:x.slug,count:x.c,updated_at:isoUtc(x.u)})),now:new Date().toISOString()})} if(url.pathname==="/api/chatter-presence"&&r.method==="GET"){let results=[];try{results=(await e.DB.prepare("SELECT name,MAX(last_seen) last_seen FROM chatter_presence GROUP BY name").all()).results||[]}catch{}return J({presence:(results||[]).filter(x=>x.name).map(x=>({name:x.name,last_seen:isoUtc(x.last_seen),last_seen_iso:isoUtc(x.last_seen),slug:slugOf(x.name)})),now:new Date().toISOString()})}
    if(m&&r.method==="POST"){const b=await r.json().catch(()=>({}));await e.DB.prepare("CREATE TABLE IF NOT EXISTS chatter_relay(id INTEGER PRIMARY KEY AUTOINCREMENT,topic TEXT,kind TEXT,sender TEXT,body TEXT,created_at TEXT DEFAULT (datetime('now')))").run();await e.DB.prepare("INSERT INTO chatter_relay(topic,kind,sender,body) VALUES(?,?,?,?)").bind(m[1],String(b.kind||"").slice(0,20),String(b.from||"").slice(0,80),JSON.stringify(b).slice(0,2000)).run();const kind=String(b.kind||"message");let push=null;if(kind!=="seen"){const slug=slugOf(b.to||m[1]);const payload={title:kind==="poke"?"👉 Chatter POKE":"💬 Chatter "+kind,body:String(b.text||"").slice(0,180),url:String(b.url||"https://mnafsarsumon.github.io/task-handler/chat.html"),tag:"chatter-"+kind+"-"+Date.now(),urgency:kind==="poke"?"high":"normal"};if(ctx&&ctx.waitUntil){ctx.waitUntil(pushToSlug(e,slug,payload).catch(()=>{}));push={queued:true,slug}}else push=await pushToSlug(e,slug,payload).catch(()=>({error:true}))}return J({ok:true,at:new Date().toISOString(),push})}
    if(m&&r.method==="GET"){const since=Number(url.searchParams.get("since")||0);let results=[];try{results=(await e.DB.prepare("SELECT id,kind,sender,body,created_at FROM chatter_relay WHERE topic=? AND id>? ORDER BY id ASC LIMIT 20").bind(m[1],since).all()).results||[]}catch{}return J({messages:results.map(x=>{let b={};try{b=JSON.parse(x.body||"{}")}catch{}return{id:x.id,kind:x.kind,to:b.to||"",from:x.sender||b.from||"",fromEmail:b.fromEmail||"",text:b.text||"",refId:b.refId||"",refKind:b.refKind||"",seenBy:b.seenBy||"",seenByEmail:b.seenByEmail||"",seenAt:b.seenAt||"",at:isoUtc(x.created_at),at_raw:x.created_at}}),now:new Date().toISOString()})}
    if(url.pathname.startsWith("/api/"))return J({error:"Not found"},404);
  }catch(err){return J({error:String(err&&err.message||err).slice(0,200)},500)}
  let ok=0;try{ok=(await e.DB.prepare("SELECT 1 ok").first()).ok}catch{}
  return J({ok:!!ok,service:"promosibd-api",name:"Content Publisher API",status:ok?"healthy":"degraded",database:ok?"ok":"error",database_name:"promosibd-backend",timestamp:new Date().toISOString()},ok?200:503);
}};
