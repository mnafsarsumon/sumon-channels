/* BizBondhu chat widget — promosibd
   Usage: <script src="https://mnafsarsumon.github.io/sumon-channels/bizbondhu-widget.js"
     data-key="bb_..." data-name="Shop Name" data-site="example.com" data-color="#7c3aed" async></script> */
(function () {
  var script = document.currentScript;
  var KEY = script && script.getAttribute("data-key");
  if (!KEY) return;
  var NAME = (script.getAttribute("data-name") || "BizBondhu").slice(0, 60);
  var COLOR = script.getAttribute("data-color") || "#7c3aed";
  var API = "https://promosibd-api.promosibd.workers.dev/api/biz/embed-chat";
  var css = document.createElement("style");
  css.textContent =
    "#bbw-btn{position:fixed;right:16px;bottom:16px;z-index:999999;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;background:" + COLOR + ";color:#fff;font-size:26px;box-shadow:0 6px 20px rgba(0,0,0,.3)}" +
    "#bbw-box{position:fixed;right:16px;bottom:84px;z-index:999999;width:min(360px,calc(100vw - 32px));height:min(520px,calc(100vh - 120px));background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);display:none;flex-direction:column;overflow:hidden;font-family:system-ui,sans-serif}" +
    "#bbw-head{background:" + COLOR + ";color:#fff;padding:12px 14px;font-weight:800}" +
    "#bbw-msgs{flex:1;overflow-y:auto;padding:12px;background:#f6f6fb}" +
    ".bbw-m{max-width:85%;padding:9px 12px;border-radius:14px;margin:6px 0;line-height:1.45;font-size:14px;white-space:pre-wrap;word-break:break-word}" +
    ".bbw-u{background:" + COLOR + ";color:#fff;margin-left:auto;border-bottom-right-radius:4px}" +
    ".bbw-a{background:#fff;color:#111;border:1px solid #e5e5ef;border-bottom-left-radius:4px}" +
    "#bbw-row{display:flex;gap:8px;padding:10px;border-top:1px solid #eee;background:#fff}" +
    "#bbw-in{flex:1;border:1px solid #ddd;border-radius:10px;padding:10px;font-size:14px;resize:none}" +
    "#bbw-send{background:" + COLOR + ";color:#fff;border:0;border-radius:10px;padding:0 16px;font-weight:800;cursor:pointer}";
  document.head.appendChild(css);
  var btn = document.createElement("button"); btn.id = "bbw-btn"; btn.textContent = "💬"; btn.setAttribute("aria-label", NAME + " chat");
  var box = document.createElement("div"); box.id = "bbw-box";
  box.innerHTML = '<div id="bbw-head">🤖 ' + NAME.replace(/</g, "&lt;") + '</div><div id="bbw-msgs"></div>' +
    '<div id="bbw-row"><textarea id="bbw-in" rows="1" placeholder="আপনার প্রশ্ন লিখুন…"></textarea><button id="bbw-send">পাঠান</button></div>';
  document.body.appendChild(btn); document.body.appendChild(box);
  var msgs = box.querySelector("#bbw-msgs"), input = box.querySelector("#bbw-in"), send = box.querySelector("#bbw-send");
  var greeted = false;
  function add(text, cls) {
    var d = document.createElement("div"); d.className = "bbw-m " + cls; d.textContent = text;
    msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; return d;
  }
  btn.onclick = function () {
    var open = box.style.display === "flex";
    box.style.display = open ? "none" : "flex";
    btn.textContent = open ? "💬" : "✕";
    if (!open && !greeted) { greeted = true; add("আসসালামু আলাইকুম! " + NAME + "-এ স্বাগতম। কী জানতে চান?", "bbw-a"); }
    if (!open) input.focus();
  };
  function ask() {
    var q = input.value.trim(); if (!q) return;
    input.value = ""; add(q, "bbw-u");
    var wait = add("⏳ উত্তর আসছে…", "bbw-a");
    fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: KEY, prompt: q }) })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) { wait.textContent = d.text || d.error || "দুঃখিত, এখন উত্তর দেওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।"; msgs.scrollTop = msgs.scrollHeight; })
      .catch(function () { wait.textContent = "দুঃখিত, connection সমস্যা। একটু পরে আবার চেষ্টা করুন।"; });
  }
  send.onclick = ask;
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } });
})();
