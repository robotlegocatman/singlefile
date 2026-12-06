'use strict';((()=>{
// ===== Custom Wisp server (mod) =====
// Achroma takes its Wisp server from window.__ACHROMA_TRANSPORT__. This snippet goes at the top of
// every Achroma document this worker serves, before Achroma's own scripts. It makes that value
// return our server and ignores the value Achroma's pages try to set. On the Settings page it also
// adds a "Wisp server" box (Browsing section) that saves a different server in localStorage.
// Achroma's Roblox pages (_rbx/) use special /_rbx/wisp/ endpoints and keep Achroma's servers.
function customWisp() {
  var DEFAULT = 'wss://wisp.moderncentral.net/wisp/', KEY = 'custom-wisp';
  function current() { try { return localStorage.getItem(KEY) || DEFAULT; } catch (e) { return DEFAULT; } }
  var pick = function () { return current(); };  try { Object.defineProperty(window, '__ACHROMA_TRANSPORT__', { configurable: false, get: function () { return pick; }, set: function () {} }); } catch (e) {}
  if (!/\/pages\/settings\.html$/.test(location.pathname)) return;

  // Accepts "wisp.example.com/wisp" too: adds wss:// and the trailing "/" Wisp needs. null = not a Wisp address.
  function normalize(v) {
    v = v.trim();
    if (!v) return '';
    if (!/^[a-z]+:\/\//i.test(v)) v = 'wss://' + v;
    var u;
    try { u = new URL(v); } catch (e) { return null; }
    if (u.protocol !== 'wss:' && u.protocol !== 'ws:') return null;
    if (u.hostname.indexOf('.') < 0 && u.hostname !== 'localhost') return null;
    return u.href.slice(-1) === '/' ? u.href : u.href + '/';
  }
  function probe(url, ms) {
    return new Promise(function (done) {
      var ws, timer = setTimeout(function () { try { ws.close(); } catch (e) {} done(false); }, ms);
      try { ws = new WebSocket(url); } catch (e) { clearTimeout(timer); return done(false); }
      ws.onopen = function () { clearTimeout(timer); try { ws.close(); } catch (e) {} done(true); };
      ws.onerror = function () { clearTimeout(timer); done(false); };
    });
  }
  var HINT = 'The server sites load through. Leave empty to use the default (' + DEFAULT + ').';
  function build() {
    var group = document.createElement('section');
    group.className = 'settings-group';
    group.id = 'custom-wisp-group';
    group.innerHTML =
      '<h2 class="settings-group-header">Proxy server</h2>' +
      '<div class="settings-row"><div class="settings-row-text"><div class="settings-row-title">Wisp server</div>' +
      '<div class="settings-row-subtext" id="custom-wisp-hint"></div></div>' +
      '<div class="settings-row-control" style="display:flex;align-items:center;gap:8px">' +
      '<label class="settings-field" style="width:min(280px,42vw)"><input class="settings-field-input" id="custom-wisp-input" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" inputmode="url" aria-label="Wisp server" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px"></label>' +
      '<button type="button" id="custom-wisp-save" style="height:40px;padding:0 16px;border-radius:12px;border:1px solid #ffffff24;background:#ffffff14;color:#ffffffe6;font:inherit;font-size:13.5px;font-weight:500;cursor:var(--achroma-pointer,pointer)">Save</button>' +
      '</div></div>';
    var input = group.querySelector('input'), save = group.querySelector('button'), hint = group.querySelector('#custom-wisp-hint');
    input.placeholder = DEFAULT;
    try { input.value = localStorage.getItem(KEY) || ''; } catch (e) {}
    function say(text, color) { hint.textContent = text; hint.style.color = color || ''; }
    function saved(msg) {
      say(msg + ' Reload achroma to switch servers.', '#4ade80');
      var a = document.createElement('a');
      a.href = '#'; a.textContent = ' Reload now'; a.style.color = '#fff'; a.style.fontWeight = '600';
      a.addEventListener('click', function (e) { e.preventDefault(); try { top.location.reload(); } catch (err) { location.reload(); } });
      hint.appendChild(a);
    }
    function run() {
      var url = normalize(input.value);
      if (url === null) return say('That isn\'t a Wisp address. It should look like wss://wisp.example.com/wisp/', '#f87171');
      if (!url) {
        try { localStorage.removeItem(KEY); } catch (e) {}
        input.value = '';
        return saved('Using the default server.');
      }
      input.value = url;
      save.disabled = true;
      say('Testing ' + url + ' …');
      probe(url, 8000).then(function (ok) {
        save.disabled = false;
        if (!ok) return say('No Wisp server answered at that address, so it wasn\'t saved. Check the address and that the server is running.', '#f87171');
        try { localStorage.setItem(KEY, url); } catch (e) {}
        saved('Connected and saved.');
      });
    }
    save.addEventListener('click', run);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    input.addEventListener('input', function () { if (hint.style.color) say(HINT); });
    say(HINT);
    return group;
  }
  // The settings page redraws its sections, so keep the box under "Browsing" and only there.
  var group = null;
  function place() {
    var header = null, hs = document.querySelectorAll('.settings-group-header');
    for (var i = 0; i < hs.length; i++) if (hs[i].textContent.trim() === 'Browsing') { header = hs[i]; break; }
    var mine = document.getElementById('custom-wisp-group');
    if (!header) { if (mine) mine.remove(); return; }
    var section = header.closest('.settings-group');
    if (mine && mine.previousElementSibling === section) return;
    group = group || build();
    section.parentNode.insertBefore(group, section.nextSibling);
  }
  new MutationObserver(place).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', place);
}
// Shows "achromatize" wherever Achroma's own pages show "achroma" (text, tooltips, placeholders),
// keeping the case: achroma -> achromatize, Achroma -> Achromatize, ACHROMA -> ACHROMATIZE.
// Display only: typed input values (the address bar while you edit it) and code are left alone,
// so achroma:// addresses keep working. Sites opened through the proxy are separate documents and are not touched.
function achromatize() {
  var RE = /achroma(?!tize)/gi, ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  function swap(s) { return s.replace(RE, function (m) { return m === m.toUpperCase() ? 'ACHROMATIZE' : m[0] === 'A' ? 'Achromatize' : 'achromatize'; }); }
  function skip(node) { var p = node.parentNode; return !p || /^(script|style|textarea|noscript)$/i.test(p.nodeName) || p.isContentEditable; }
  function fixText(node) { if (RE.test(node.nodeValue) && !skip(node)) node.nodeValue = swap(node.nodeValue); RE.lastIndex = 0; }
  function fixAttrs(el) {
    for (var i = 0; i < ATTRS.length; i++) { var v = el.getAttribute(ATTRS[i]); if (v && RE.test(v)) el.setAttribute(ATTRS[i], swap(v)); RE.lastIndex = 0; }
  }
  function fixTree(root) {
    if (root.nodeType === 3) return fixText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) fixAttrs(root);
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), n;
    while ((n = walker.nextNode())) n.nodeType === 3 ? fixText(n) : fixAttrs(n);
  }
  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.type === 'characterData') fixText(m.target);
      else if (m.type === 'attributes') fixAttrs(m.target);
      else for (var j = 0; j < m.addedNodes.length; j++) fixTree(m.addedNodes[j]);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  fixTree(document);

  // Text boxes (the address bar): show achromatize:// while editing, and hand achroma:// back to the
  // app on Enter, so typing either one opens Achroma's own pages.
  var nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  function setInput(el, v) {
    var all = el.selectionStart === 0 && el.selectionEnd === el.value.length;
    nativeValue.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    try { if (all) el.select(); } catch (e) {}
  }
  function isText(el) { return el && /^input$/i.test(el.nodeName) && /^(text|search|url)?$/i.test(el.getAttribute('type') || ''); }
  function showNew(el) { if (isText(el) && document.activeElement === el && /^achroma:\/\//i.test(el.value)) setInput(el, el.value.replace(/^achroma:\/\//i, 'achromatize://')); }
  // The app fills the box itself when it gets focus, so check again once it has.
  window.addEventListener('focusin', function (e) {
    var el = e.target;
    showNew(el);
    setTimeout(function () { showNew(el); }, 0);
    setTimeout(function () { showNew(el); }, 60);
  }, true);
  window.addEventListener('keydown', function (e) {
    var el = e.target;
    if (e.key === 'Enter' && isText(el) && /^achromatize:\/\//i.test(el.value)) setInput(el, el.value.replace(/^achromatize:\/\//i, 'achroma://'));
  }, true);
}
const CUSTOM_WISP = '(' + customWisp + ')();(' + achromatize + ')();';
// Adds the snippet to Achroma's own HTML pages (only files in the build, never proxied sites).
async function withCustomWisp(res, req, path) {
  if (path === null || req.mode !== 'navigate' || !/\.html?$/i.test(path) || !u.some(b => b['m']['files'][path])) return res;
  if (!res || !res.ok || !/^text\/html/i.test(res.headers.get('content-type') || '')) return res;
  const text = await res.text();
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  return new Response(text.replace('<head>', () => '<head><script>' + CUSTOM_WISP + '</script>'), { status: res.status, statusText: res.statusText, headers });
}
// ===== end custom Wisp =====
const a={'keys':['BF6fDhSmgskX8+HaG+ZZosthRofJdcIJSG2Ac7ge1AzO06aKsqUtOzJ0KU4SCjtxif649gUJ68Mi7eIKwRrm/Ss='],'heads':{'fresh':['https://bikesense.org/ld/','https://raw.githubusercontent.com/achroma-ubg/svg/main/','https://raw.githack.com/achroma-ubg/svg/main/'],'https':['https://cdn.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://fastly.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://gcore.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://testingcf.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://originfastly.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://quantil.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://cdn.jsdmirror.com/gh/achroma-ubg/svg@latest/','https://jsd.onmicrosoft.cn/gh/achroma-ubg/svg@latest/','https://jsd.liiiu.cn/gh/achroma-ubg/svg@latest/','https://jsdelivr.b-cdn.net/gh/achroma-ubg/svg@latest/','https://api.streetdirectory.sg/ld/']},'bases':{'https':['https://cdn.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://fastly.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://gcore.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://testingcf.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://originfastly.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://quantil.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://cdn.jsdmirror.com/gh/achroma-ubg/svg@{ref}/','https://jsd.onmicrosoft.cn/gh/achroma-ubg/svg@{ref}/','https://jsd.liiiu.cn/gh/achroma-ubg/svg@{ref}/','https://jsdelivr.b-cdn.net/gh/achroma-ubg/svg@{ref}/','https://rawcdn.githack.com/achroma-ubg/svg/{ref}/','https://raw.githubusercontent.com/achroma-ubg/svg/{ref}/','https://bikesense.org/ld/','https://api.streetdirectory.sg/ld/']}};const b='ld-1';const c=0x6*0xe10*0x3e8;const d=0x3c*0x3e8;const e=0x5dc;const f=new URL(self['registration']['scope']);const g=self['location']['href']['split']('?')[0x0];const h=new TextEncoder();const i=new URL('~ld/state',f)['href'];const j=a9=>new URL('~ld/f/'+encodeURIComponent(a9),f)['href'];const k={'js':'text/javascript','mjs':'text/javascript','css':'text/css','html':'text/html;\x20charset=utf-8','svg':'image/svg+xml','json':'application/json','wasm':'application/wasm','woff2':'font/woff2','woff':'font/woff','ttf':'font/ttf','png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp','gif':'image/gif','avif':'image/avif','ico':'image/x-icon','mp4':'video/mp4','webm':'video/webm','mp3':'audio/mpeg','txt':'text/plain;\x20charset=utf-8'};const l=a9=>k[a9['slice'](a9['lastIndexOf']('.')+0x1)['toLowerCase']()]||'application/octet-stream';const n=a9=>{let aa='';for(const ab of new Uint8Array(a9))aa+=String['fromCharCode'](ab);return btoa(aa);};const o=a9=>Uint8Array['from'](atob(a9),aa=>aa['charCodeAt'](0x0));const p=async a9=>n(await crypto['subtle']['digest']('SHA-256',a9));async function q(a9,aa){let ab;try{ab=o(aa['trim']());}catch{return![];}for(const ac of a['keys']){try{const ad=await crypto['subtle']['importKey']('raw',o(ac),{'name':'ECDSA','namedCurve':'P-256'},![],['verify']);if(await crypto['subtle']['verify']({'name':'ECDSA','hash':'SHA-256'},ad,ab,h['encode'](a9)))return!![];}catch{}}return![];}function r(a9){const aa=JSON['parse'](a9);const ab=ac=>typeof ac==='string'&&ac['length']>0x0;if(!aa||typeof aa!=='object')throw new Error('not\x20a\x20manifest');if(!Number['isInteger'](aa['v']))throw new Error('no\x20format');if(aa['v']!==0x1)return{'v':aa['v']};if(!Number['isSafeInteger'](aa['seq'])||aa['seq']<=0x0)throw new Error('no\x20sequence');if(!ab(aa['ref'])||!ab(aa['sw'])||typeof aa['dir']!=='string')throw new Error('incomplete');if(!Array['isArray'](aa['docs'])||!aa['docs']['length']||!aa['docs']['every'](ab))throw new Error('no\x20documents');if(!Array['isArray'](aa['boot'])||!aa['boot']['every'](ab))throw new Error('no\x20boot\x20set');if(aa['warm']!==undefined&&!(Array['isArray'](aa['warm'])&&aa['warm']['every'](ab)))throw new Error('bad\x20warm\x20set');if(!aa['files']||typeof aa['files']!=='object')throw new Error('no\x20files');for(const ac of[aa['sw'],...aa['docs'],...aa['boot'],...aa['warm']||[]])if(!aa['files'][ac])throw new Error('unlisted\x20file\x20'+ac);for(const ad of Object['values'](aa['files']))if(!Array['isArray'](ad)||!ab(ad[0x0])||!Number['isInteger'](ad[0x1]))throw new Error('bad\x20file\x20entry');return aa;}async function t(a9){const {s:aa,m:ab}=JSON['parse'](a9);if(typeof aa!=='string'||typeof ab!=='string')throw new Error('not\x20an\x20envelope');if(!await q(ab,aa))throw new Error('bad\x20signature');return{'m':r(ab),'text':ab};}let u=[];let v={};let w=0x0;let x='';let y=new Map();let z=![];let A=null,B=![];const C=()=>caches['open'](b);function D(){B=!![];if(!z)return Promise['resolve']();A||=(async()=>{while(B){B=![];const a9=JSON['stringify']({'builds':u['map'](aa=>({'text':aa['text']})),'down':v,'checked':w,'entry':x,'clients':[...y]});await(await C())['put'](i,new Response(a9));}})()['finally'](()=>{A=null;});return A;}const E=(a9,aa)=>[...new Set([...a9||[],...aa||[]])];function F(a9){const aa=a9&&a9['src']||{};const ab=aa['heads']||{};const ac=aa['bases']||{};return{'fresh':E(ab['fresh'],a['heads']['fresh']),'heads':E(ab['https'],a['heads']['https']),'bases':E(ac['https'],a['bases']['https'])};}const G=a9=>{const aa=Date['now']();const ab=a9['filter'](ac=>!(aa-(v[ac]||-Infinity)<c));return ab['length']?ab:a9;};const H=a9=>{v[a9]=Date['now']();D()['catch'](()=>{});};const I=(a9,aa)=>{let ab;return Promise['race']([a9,new Promise((ac,ad)=>{ab=setTimeout(()=>ad(new Error('timeout')),aa);})])['finally'](()=>clearTimeout(ab));};function J(a9,aa,ab){return new Promise((ac,ad)=>{const ae=new Set();let af=0x0,ag=0x0,ah=![],ai;const aj=()=>{clearTimeout(ai);if(ah)return;if(af>=a9['length']){if(!ag)ad(new Error('no\x20source\x20left'));return;}const ak=a9[af++],al=new AbortController();ae['add'](al);ag++;ai=setTimeout(aj,ab);aa(ak,al['signal'])['then'](am=>{if(ah)return;ah=!![];clearTimeout(ai);for(const an of ae)if(an!==al)an['abort']();ac(am);},()=>{ae['delete'](al);ag--;if(!ah)aj();});};aj();});}async function K(a9,aa,ab,ac){for(const ad of['default','reload']){const ae=new AbortController();ac['addEventListener']('abort',()=>ae['abort'](),{'once':!![]});const af=setTimeout(()=>ae['abort'](),0x1f40);let ag;try{ag=await fetch(aa,{'mode':'cors','credentials':'omit','cache':ad,'signal':ae['signal']});}catch(ai){if(!ac['aborted'])H(a9);throw ai;}finally{clearTimeout(af);}if(!ag['ok']){if(ag['status']>=0x1f4)H(a9);throw new Error('http\x20'+ag['status']);}const ah=new Uint8Array(await I(ag['arrayBuffer'](),0x1d4c0));if(await p(ah)===ab)return ah;}H(a9);throw new Error('wrong\x20bytes');}const L=new Map();async function M(a9,aa){const ab=a9['files'][aa];if(!ab)throw new Error('not\x20in\x20this\x20build:\x20'+aa);const ac=ab[0x0];const ad=G(F(a9)['bases']);try{return await J(ad,(af,ag)=>K(af,af['replace']('{ref}',a9['ref'])+a9['dir']+aa,ac,ag),e);}catch{}const ae=await fetch(new URL(a9['dir']+aa,f),{'cache':'no-store'});if(ae['ok']){const af=new Uint8Array(await ae['arrayBuffer']());if(await p(af)===ac)return af;}throw new Error('unreachable:\x20'+aa);}async function N(a9,aa){const ab=a9['files'][aa]&&a9['files'][aa][0x0];if(!ab)throw new Error('not\x20in\x20this\x20build:\x20'+aa);const ac=j(ab);const ad=await C();const ae=await ad['match'](ac);const af={'content-type':l(aa)};if(ae)return new Response(ae['body'],{'headers':af});let ag=L['get'](ab);if(!ag){ag=M(a9,aa)['finally'](()=>L['delete'](ab));L['set'](ab,ag);}const ah=await ag;ad['put'](ac,new Response(ah))['catch'](()=>{});return new Response(ah,{'headers':af});}async function O(a9,aa){const ab=new AbortController();const ac=setTimeout(()=>ab['abort'](),0x1770);try{const ad=await fetch(a9+'m.json',{'cache':'no-store','mode':'cors','credentials':'omit','signal':ab['signal']});if(!ad['ok'])throw new Error('http\x20'+ad['status']);return await t(await I(ad['text'](),0x1770));}finally{clearTimeout(ac);}}async function P(){const a9=F(u[0x0]&&u[0x0]['m']);const aa=[a9['fresh'],a9['heads']['filter'](ab=>!a9['fresh']['includes'](ab))];for(const ab of aa){const ac=await Promise['all'](ab['map'](ae=>O(ae)['catch'](()=>null)));const ad=ac['filter'](Boolean)['sort']((ae,af)=>(af['m']['seq']||0x0)-(ae['m']['seq']||0x0))[0x0];if(ad)return ad;}try{const ae=await fetch(new URL('m.json',f),{'cache':'no-store'});if(ae['ok'])return await t(await ae['text']());}catch{}return null;}async function Q(a9,aa,ab){let ac=0x0;await Promise['all'](Array['from']({'length':Math['min'](aa,a9['length'])},async()=>{while(ac<a9['length'])await ab(a9[ac++]);}));}async function R(a9){const aa=await(await N(a9,a9['sw']))['text']();const ab={};self['addEventListener']=(ac,ad)=>{(ab[ac]||=[])['push'](ad);};try{new Function(aa)['call'](self);}finally{delete self['addEventListener'];}return ab;}let S=null;function T(a9){return S||=(async()=>{await X;w=Date['now']();const aa=await P();const ab=u[0x0]?u[0x0]['m']['seq']:0x0;const ac=!aa?'none':aa['m']['v']!==0x1?'format':aa['m']['seq']>ab?'ok':'old';if(ac!=='ok'){if(u[0x0])return![];throw new Error(ac==='format'?'outdated':'unreachable');}const {m:ad,text:ae}=aa;let af=0x0,ag=0x0;const ah=ad['boot']['reduce']((aj,ak)=>aj+ad['files'][ak][0x1],0x0);await Q(ad['boot'],0x4,async aj=>{await N(ad,aj);ag+=ad['files'][aj][0x1];a9&&a9({'done':++af,'total':ad['boot']['length'],'bytes':ag,'size':ah});});const ai=await R(ad);u=[{'m':ad,'text':ae,'handlers':ai},...u]['slice'](0x0,0x2);await D();W()['catch'](()=>{});U=null;return!![];})()['finally'](()=>{S=null;});}let U=null;function V(){const a9=u[0x0]&&u[0x0]['m'];if(!a9||!a9['warm']||!a9['warm']['length'])return Promise['resolve']();return U||=Q(a9['warm'],0x2,aa=>N(a9,aa)['then'](()=>{},()=>{}));}async function W(){const a9=new Set([i]);for(const ab of u)for(const ac of Object['values'](ab['m']['files']))a9['add'](j(ac[0x0]));const aa=await C();for(const ad of await aa['keys']())if(!a9['has'](ad['url']))await aa['delete'](ad);}const X=((async()=>{try{const a9=await(await C())['match'](i);if(!a9)return;const aa=await a9['json']();v=aa['down']||{};w=aa['checked']||0x0;x=aa['entry']||'';const ab=new Set((await self['clients']['matchAll']({'includeUncontrolled':!![]}))['map'](ac=>ac['id']));y=new Map((aa['clients']||[])['filter'](([ac])=>ab['has'](ac)));for(const ac of aa['builds']||[]){try{const ad=r(ac['text']);u['push']({'m':ad,'text':ac['text'],'handlers':await R(ad)});}catch{}}}catch{}finally{z=!![];if(B)D()['catch'](()=>{});}})());const Y=a9=>u['find'](aa=>aa['m']['seq']===y['get'](a9))||null;function Z(a9,aa){if(!a9||y['get'](a9)===aa)return;y['set'](a9,aa);D()['catch'](()=>{});}function a0(a9,aa){let ab=null;const ac={'type':'fetch','request':aa['request'],'clientId':aa['clientId'],'resultingClientId':aa['resultingClientId'],'replacesClientId':aa['replacesClientId'],'preloadResponse':aa['preloadResponse'],'handled':aa['handled'],'respondWith':ad=>{ab=Promise['resolve'](ad);},'waitUntil':ad=>{try{aa['waitUntil'](ad);}catch{}}};for(const ad of a9['handlers']['fetch']||[]){try{ad['call'](self,ac);}catch{}if(ab)return ab;}return null;}function a1(a9){const aa=Y(a9['clientId']);for(const ab of aa?[aa,...u['filter'](ac=>ac!==aa)]:u){const ac=a0(ab,a9);if(ac){Z(a9['resultingClientId'],ab['m']['seq']);return ac;}}return null;}function a2(a9,aa){const ab=Y(a9);return ab&&ab['m']['files'][aa]?ab:u['find'](ac=>ac['m']['files'][aa])||null;}const a3='(function(){var\x20s=navigator.serviceWorker;if(!s)return;var\x20r=s.register.bind(s);s.register=function(u,o){return\x20r(u,o).catch(function(e){return\x20s.getRegistration().then(function(g){if(g&&g.active)return\x20g;throw\x20e})})}})();';function a4(a9,aa){if(aa['m']['docs']['includes'](a9))return a9;if(a9===''||a9===x)return aa['m']['docs'][0x0];return null;}async function a5(a9,aa){const ab=u[0x0];const ac=await(await N(ab['m'],aa))['text']();Z(a9['resultingClientId'],ab['m']['seq']);const ad='window.__ACHROMA_LD__={sw:'+JSON['stringify'](g)+',seq:'+ab['m']['seq']+'};'+a3+CUSTOM_WISP;const ae=aa['endsWith']('.svg')?'<script>/*<![CDATA[*/'+ad+'/*]]>*/</script>':'<script>'+ad+'</script>';a9['waitUntil'](Date['now']()-w>d?T()['then'](V,()=>{}):V());return new Response(ac['replace']('<head>',()=>'<head>'+ae),{'headers':{'content-type':l(aa),'cache-control':'no-store'}});}async function a6(a9,aa,ab){return withCustomWisp(await a6raw(a9,aa,ab),a9['request'],aa);}async function a6raw(a9,aa,ab){await X;const ac=a9['request'];if(aa!==null&&ac['mode']==='navigate'&&u[0x0]&&!ab['searchParams']['has']('ld')){const ae=a4(aa,u[0x0]);if(ae){try{return await a5(a9,ae);}catch{}}}const ad=a1(a9);if(ad)return ad;if(aa!==null&&ac['method']==='GET'){const af=a2(a9['clientId'],aa);if(af){try{return await N(af['m'],aa);}catch{return new Response(null,{'status':0x1f8});}}}return fetch(ac);}function a7(a9){if(a9['origin']!==f['origin']||!a9['pathname']['startsWith'](f['pathname']))return null;const aa=a9['pathname']['slice'](f['pathname']['length']);try{return decodeURIComponent(aa);}catch{return aa;}}self['addEventListener']('install',()=>self['skipWaiting']());self['addEventListener']('activate',a9=>a9['waitUntil'](self['clients']['claim']()));self['addEventListener']('fetch',a9=>{const aa=new URL(a9['request']['url']);const ab=a7(aa);if(ab===null){if(z){const ac=a1(a9);if(ac)a9['respondWith'](ac);}else{a9['respondWith'](a6(a9,null,aa));}return;}a9['respondWith'](a6(a9,ab,aa));});const a8=async(a9,aa)=>{for(const ab of await self['clients']['matchAll']({'type':'window'}))if(ab['id']!==a9)ab['postMessage'](aa);};self['addEventListener']('message',a9=>{const aa=a9['data'];if(aa&&aa['ld']==='prepare'){const ab=a9['source'];if(typeof aa['entry']==='string'&&aa['entry']!==x){x=aa['entry'];D()['catch'](()=>{});}a9['waitUntil'](T(ac=>ab['postMessage']({'ld':'progress',...ac}))['then'](ac=>{ab['postMessage']({'ld':'ready'});return ac?a8(ab['id'],{'ld':'update'}):null;},ac=>ab['postMessage']({'ld':'failed','why':String(ac&&ac['message']||ac)}))['then'](()=>V()));return;}if(aa&&aa['ld']==='reset'){a9['waitUntil'](caches['delete'](b)['then'](()=>{u=[];y=new Map();v={};}));return;}a9['waitUntil'](X['then'](()=>{const ac=Y(a9['source']&&a9['source']['id']);const ad={'type':'message','data':a9['data'],'ports':a9['ports'],'source':a9['source'],'origin':a9['origin'],'lastEventId':a9['lastEventId'],'waitUntil':ae=>{try{a9['waitUntil'](ae);}catch{}}};for(const ae of ac?[ac]:u)for(const af of ae['handlers']['message']||[]){try{af['call'](self,ad);}catch{}}}));});})());