'use strict';((()=>{
// ===== Custom Wisp server (mod) =====
// Achroma takes its Wisp server from window.__ACHROMA_TRANSPORT__. This snippet goes at the top of
// every Achroma document this worker serves, before Achroma's own scripts. It makes that value
// return our server and ignores the value Achroma's pages try to set. On the Settings page it also
// adds a "Wisp server" box (Browsing section) that saves a different server in localStorage.
// Achroma's Roblox pages (_rbx/) use special /_rbx/wisp/ endpoints and keep Achroma's servers.
function customWisp() {
  var DEFAULT = 'wss://wisp.moderncentral.net/wisp/', KEY = 'custom-wisp', ROUTE = 'achromatize-wisp-route';
  // The same server through this site: poop.skin's router passes /a/~w/ (the singlefile Worker /~w/) on to
  // DEFAULT, so a filter that blocks wisp.moderncentral.net but allows this site still lets pages load.
  var TUNNEL = (location.protocol === 'http:' ? 'ws://' : 'wss://') + location.host + (location.pathname.indexOf('/a/') === 0 ? '/a/' : '/') + '~w/';
  function custom() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  // Up = the socket opens and the first packet is Wisp's CONTINUE (type 3).
  function wispUp(url, ms) {
    return new Promise(function (done) {
      var ws, t0 = Date.now(), timer = setTimeout(function () { end(false, 'no answer in ' + (ms / 1000) + 's'); }, ms);
      function end(ok, why) {
        clearTimeout(timer);
        try { ws.close(); } catch (e) {}
        var msg = '[Wisp] test ' + url + ': ' + (ok ? 'works (' + (Date.now() - t0) + ' ms)' : 'failed, ' + why);
        ok ? console.info(msg) : console.warn(msg);
        done(ok); done = function () {}; end = function () {};
      }
      try { ws = new WebSocket(url); } catch (e) { return end(false, 'could not start: ' + e.message); }
      ws.binaryType = 'arraybuffer';
      ws.onmessage = function (e) { var t = new Uint8Array(e.data)[0]; end(t === 3, 'not a Wisp server (first packet ' + t + ')'); };
      ws.onerror = function () { end(false, 'connection error (blocked, or the server is down)'); };
      ws.onclose = function (e) { end(false, 'closed with code ' + e.code); };
    });
  }
  // No custom server: use whichever route answers first, remembered for this tab (all its frames).
  var chosen = null;
  function auto() {
    if (chosen) return chosen;
    var known = null;
    try { known = sessionStorage.getItem(ROUTE); } catch (e) {}
    if (known === TUNNEL || known === DEFAULT) return (chosen = Promise.resolve(known));
    return (chosen = new Promise(function (resolve) {
      var left = 2, done = false;
      [TUNNEL, DEFAULT].forEach(function (u) {
        wispUp(u, 7000).then(function (ok) {
          if (done) return;
          if (ok) {
            done = true;
            try { sessionStorage.setItem(ROUTE, u); } catch (e) {}
            console.info('[Wisp] connected ' + (u === TUNNEL ? 'through this site: ' : 'directly: ') + u);
            return resolve(u);
          }
          if (--left === 0) { done = true; console.error('[Wisp] neither ' + TUNNEL + ' nor ' + DEFAULT + ' answered'); resolve(TUNNEL); }
        });
      });
    }));
  }
  var said = false;
  var pick = function () {
    var c = custom();
    if (c && !said) { said = true; console.info('[Wisp] using your server from Settings: ' + c); }
    return c || auto();
  };  try { Object.defineProperty(window, '__ACHROMA_TRANSPORT__', { configurable: false, get: function () { return pick; }, set: function () {} }); } catch (e) {}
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
  var HINT = 'The server sites load through. Leave empty to pick the best route to ours automatically.';
  function build() {
    var group = document.createElement('section');
    group.className = 'settings-group';
    group.id = 'custom-wisp-group';
    group.innerHTML =
      '<h2 class="settings-group-header">Advanced</h2>' +
      '<div class="settings-row"><div class="settings-row-text"><div class="settings-row-title">Wisp server</div>' +
      '<div class="settings-row-subtext" id="custom-wisp-hint"></div></div>' +
      '<div class="settings-row-control" style="display:flex;align-items:center;gap:8px">' +
      '<label class="settings-field" style="width:min(280px,42vw)"><input class="settings-field-input" id="custom-wisp-input" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" inputmode="url" aria-label="Wisp server" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px"></label>' +
      '<button type="button" id="custom-wisp-save" style="height:40px;padding:0 16px;border-radius:12px;border:1px solid #ffffff24;background:#ffffff14;color:#ffffffe6;font:inherit;font-size:13.5px;font-weight:500;cursor:var(--achroma-pointer,pointer)">Save</button>' +
      '</div></div>' +
      '<div class="settings-row"><div class="settings-row-text"><div class="settings-row-title">Debug console</div>' +
      '<div class="settings-row-subtext">Shows a &gt;_ button you can drag to either side. It opens a log of errors and connections, handy when a site won\'t load.</div></div>' +
      '<div class="settings-row-control"><button type="button" role="switch" aria-label="Debug console" class="settings-toggle" id="achromatize-console-switch"><span class="settings-toggle-thumb"></span></button></div></div>';
    var input = group.querySelector('input'), save = group.querySelector('#custom-wisp-save'), hint = group.querySelector('#custom-wisp-hint');
    // Debug console on/off: saved in localStorage; the main page hears the change (storage event) and shows or hides it.
    var sw = group.querySelector('#achromatize-console-switch');
    function showSwitch() {
      var on = false;
      try { on = localStorage.getItem('achromatize-console') === '1'; } catch (e) {}
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    sw.addEventListener('click', function () {
      var on = sw.getAttribute('aria-checked') !== 'true';
      try { localStorage.setItem('achromatize-console', on ? '1' : '0'); } catch (e) {}
      showSwitch();
    });
    showSwitch();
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
  // The AI page's model label too: its answers come from our Workers AI (Llama 3.3 70B), not Achroma's "GPT-5.6 Luna".
  var RE = /achroma(?!tize)|GPT-5\.6 Luna/gi, ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
  function swap(s) { return s.replace(RE, function (m) { return /^gpt/i.test(m) ? 'Llama 3.3 70B' : m === m.toUpperCase() ? 'ACHROMATIZE' : m[0] === 'A' ? 'Achromatize' : 'achromatize'; }); }
  // The debug console (#azc-root) shows real addresses (achroma-ubg/...), so it's left as is.
  function skip(node) { var p = node.parentNode; return !p || /^(script|style|textarea|noscript)$/i.test(p.nodeName) || p.isContentEditable || (p.closest && p.closest('#azc-root')); }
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
// The home page logo is a traced SVG of "achroma" in the Hurricane font. This hides it and shows
// "achromatize" in the same font, size and glow (outline in LOGO_D, from Hurricane at 1000 units),
// written on with a left-to-right reveal.
function achromatizeLogo(LOGO_D) {
  var NS = 'http://www.w3.org/2000/svg', W = 3317, H = 653, n = 0;
  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function build() {
    var id = 'achromatize-logo-' + (++n);
    // Same letter size as the original: its width rule scaled by 3317/2353.
    var svg = el('svg', { 'class': 'trace-svg achromatize-logo', viewBox: '0 0 ' + W + ' ' + H, 'aria-label': 'achromatize', role: 'img',
      style: 'width:min(clamp(304px,40.2vw,558px),86vw)' });
    var defs = el('defs', {}, svg);
    // Three stops so the Lumen theme (lumenTheme) can recolor them for Christmas: white, pink, mint like Lumen's logo.
    var grad = el('linearGradient', { id: id + '-g', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
    el('stop', { offset: '30%', 'stop-color': '#ffffff', 'class': 'azl-s1' }, grad);
    el('stop', { offset: '65%', 'stop-color': '#e4e4e7', 'class': 'azl-s2' }, grad);
    el('stop', { offset: '100%', 'stop-color': '#c9c9ce', 'class': 'azl-s3' }, grad);
    var mask = el('mask', { id: id + '-m', maskUnits: 'userSpaceOnUse', x: '-100', y: '-100', width: W + 300, height: H + 200 }, defs);
    var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var rect = el('rect', { x: '-100', y: '-100', height: H + 200, width: still ? W + 300 : 0, fill: '#fff' }, mask);
    if (!still) el('animate', { attributeName: 'width', from: '0', to: W + 300, dur: '1.6s', begin: 'indefinite', fill: 'freeze',
      calcMode: 'spline', keyTimes: '0;1', keySplines: '.45 0 .25 1' }, rect);
    el('path', { d: LOGO_D, fill: 'url(#' + id + '-g)', mask: 'url(#' + id + '-m)' }, svg);
    // Lumen's Santa hat (its 64-unit drawing), tipped onto the end of the word. Shown only in the Christmas season.
    var hat = el('g', { 'class': 'azl-hat', transform: 'translate(2985 10) scale(5.2) rotate(24 32 32)' }, svg);
    el('path', { d: 'M12 44C14 22 30 10 52 14C46 22 45 32 48 44H12Z', fill: '#DC2626' }, hat);
    el('path', { d: 'M12 44C14 22 30 10 52 14C42 18 35 28 36 44H12Z', fill: '#EF4444' }, hat);
    el('rect', { x: '8', y: '41', width: '44', height: '11', rx: '5.5', fill: '#F8FAFC' }, hat);
    el('circle', { cx: '54', cy: '15', r: '6.5', fill: '#FFFFFF' }, hat);
    return svg;
  }
  // Lumen's bar under the logo: a glowing white line, candy-cane stripes at Christmas (styled by lumenTheme).
  function bar(logo) {
    var next = logo.nextElementSibling;
    if (next && next.classList && next.classList.contains('azx-logo-bar')) return;
    var b = document.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    b.setAttribute('class', 'azx-logo-bar');
    logo.parentNode.insertBefore(b, logo.nextSibling);
  }
  function swap() {
    var olds = document.querySelectorAll('svg.trace-svg:not(.achromatize-logo)');
    for (var i = 0; i < olds.length; i++) {
      var old = olds[i], next = old.nextElementSibling;
      if (old.style.display !== 'none') old.style.display = 'none';
      if (next && next.classList.contains('achromatize-logo')) { bar(next); continue; }
      var logo = build();
      old.parentNode.insertBefore(logo, old.nextSibling);
      bar(logo);
      var anim = logo.querySelector('animate');
      if (anim && anim.beginElement) anim.beginElement();
    }
  }
  new MutationObserver(swap).observe(document, { childList: true, subtree: true });
  swap();
}

// Settings > Tab: adds Schoology and Clever next to Achroma's favicons, like Lumen's cloaks. Picking one
// fills in Achroma's own "Custom favicon" URL and "Tab title" boxes, so Achroma saves and applies it
// (localStorage achroma-tab-icon / achroma-tab-title).
function tabPresets() {
  if (!/\/pages\/settings\.html$/.test(location.pathname)) return;
  var PRESETS = [
    { name: 'Schoology', title: 'Home | Schoology', icon: 'https://asset-cdn.schoology.com/sites/all/themes/schoology_theme/favicon.ico' },
    { name: 'Clever', title: 'Resources', icon: 'https://assets.clever.com/oauth/384bff2602e41dd1dea226e11ea109ad814b614a/favicon.ico?1' }
  ];
  var setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function fill(input, v) {
    setValue.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function current() { try { return localStorage.getItem('achroma-tab-icon') || ''; } catch (e) { return ''; } }
  function pick(p) {
    var group = document.querySelector('.settings-favicons');
    if (!group) return;
    var urlBox = document.querySelector('input[aria-label="Custom favicon URL"]');
    if (!urlBox) {
      var custom = group.querySelector('.settings-favicon[aria-label="Custom favicon"]');
      if (custom) custom.click();
    }
    // The URL box appears after the app redraws.
    var tries = 0;
    (function apply() {
      var box = document.querySelector('input[aria-label="Custom favicon URL"]');
      if (!box) { if (++tries < 20) setTimeout(apply, 25); return; }
      fill(box, p.icon);
      var title = document.querySelector('input[aria-label="Tab title"]');
      if (title) fill(title, p.title);
      setTimeout(sync, 50);
    })();
  }
  var busy = false;
  // Keep our buttons in the favicon row, and show ours (not "Custom") as selected when its icon is in use.
  function sync() {
    if (busy) return;
    busy = true;
    try {
      var group = document.querySelector('.settings-favicons');
      if (!group) return;
      var custom = group.querySelector('.settings-favicon[aria-label="Custom favicon"]');
      var icon = current(), match = null;
      PRESETS.forEach(function (p) {
        var b = group.querySelector('.settings-favicon[data-preset="' + p.name + '"]');
        if (!b) {
          b = document.createElement('button');
          b.type = 'button'; b.className = 'settings-favicon'; b.setAttribute('role', 'radio');
          b.setAttribute('data-preset', p.name); b.setAttribute('aria-label', p.name); b.title = p.name + ' (sets the tab title too)';
          var img = document.createElement('img'); img.alt = ''; img.src = p.icon; b.appendChild(img);
          b.addEventListener('click', function () { pick(p); });
          group.insertBefore(b, custom || null);
        }
        var on = icon === p.icon;
        if (on) match = p;
        if (b.classList.contains('selected') !== on) b.classList.toggle('selected', on);
        if (b.getAttribute('aria-checked') !== String(on)) b.setAttribute('aria-checked', String(on));
      });
      if (custom && match) {
        if (custom.classList.contains('selected')) custom.classList.remove('selected');
        if (custom.getAttribute('aria-checked') !== 'false') custom.setAttribute('aria-checked', 'false');
      }
      var box = document.querySelector('input[aria-label="Custom favicon URL"]');
      var row = box && box.closest('.settings-row');
      if (row) { var hide = match ? 'none' : ''; if (row.style.display !== hide) row.style.display = hide; }
    } finally { busy = false; }
  }
  new MutationObserver(sync).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('DOMContentLoaded', sync);
}

const LOGO_D = "M260 618L260 618Q251 618 239.5 610Q228 602 220 591.5Q212 581 212 572L212 572Q212 557 223 531.5Q234 506 248.5 481Q263 456 271 444L271 444Q257 456 235.5 482.5Q214 509 189.5 538.5Q165 568 142.5 589Q120 610 104 610L104 610Q82 610 68.5 594.5Q55 579 55 557L55 557Q55 527 72 492.5Q89 458 116.5 425.5Q144 393 176.5 366Q209 339 240.5 323Q272 307 297 307L297 307Q324 307 341 319.5Q358 332 358 357L358 357Q358 361 356.5 372Q355 383 349 383L349 383Q346 383 339.5 374Q333 365 322 356Q311 347 294 347L294 347Q266 347 235.5 367.5Q205 388 177 419.5Q149 451 128 484Q107 517 96 541L96 541Q93 548 90.5 556Q88 564 88 572L88 572Q88 581 93 581L93 581Q98 581 114.5 570Q131 559 138 554L138 554Q173 529 204.5 497Q236 465 261 431L261 431Q269 420 276 409Q283 398 290 388L290 388Q295 381 300 381L300 381Q311 381 321.5 396Q332 411 332 422L332 422Q332 427 330.5 428Q329 429 324 434L324 434Q309 449 294.5 476Q280 503 269.5 530.5Q259 558 254 577L254 577Q253 580 252.5 584.5Q252 589 257 588L257 588Q267 585 289.5 565.5Q312 546 338.5 520.5Q365 495 386.5 473Q408 451 415 442L415 442Q417 440 419.5 437.5Q422 435 425 435L425 435Q432 435 432 442L432 442Q432 446 416 465.5Q400 485 376 510.5Q352 536 327 560.5Q302 585 283.5 601.5Q265 618 260 618ZM443 623L443 623Q410 623 390.5 601Q371 579 371 545L371 545Q371 513 391.5 475Q412 437 444.5 401Q477 365 512 338Q547 311 575 301L575 301Q588 296 599 296L599 296Q612 296 616 302Q620 308 622.5 315Q625 322 631 326L631 326Q642 332 642 347L642 347Q642 358 636.5 373.5Q631 389 621 400.5Q611 412 597 412L597 412Q584 412 584 401L584 401Q584 394 591 386Q598 378 605 368.5Q612 359 612 350L612 350Q612 341 603 341L603 341Q586 341 561 358.5Q536 376 510 404Q484 432 461 463.5Q438 495 424 523Q410 551 410 569L410 569Q410 582 416.5 590.5Q423 599 436 599L436 599Q457 599 483 587Q509 575 532.5 558Q556 541 571 528L571 528Q599 503 625.5 477.5Q652 452 678 426L678 426Q681 423 685 423L685 423Q694 423 694 431L694 431Q694 435 678 452.5Q662 470 640 492Q618 514 599 532Q580 550 574 555L574 555Q558 569 535.5 585Q513 601 489 612Q465 623 443 623ZM810 620L810 620Q795 620 775 610Q755 600 755 583L755 583Q755 568 766 545Q777 522 793 496Q809 470 826 445.5Q843 421 855.5 403.5Q868 386 871 380L871 380Q885 361 888 356Q891 351 892 348L892 348Q884 354 867 366.5Q850 379 833 392Q816 405 808 412L808 412Q752 461 714.5 505.5Q677 550 645 600L645 600Q644 601 640 601.5Q636 602 634 602L634 602Q628 602 616.5 599Q605 596 607 586L607 586Q613 571 623 554Q633 537 651 507.5Q669 478 698 424L698 424Q707 407 728.5 368Q750 329 781.5 279Q813 229 852.5 179.5Q892 130 938 91Q984 52 1034 35L1034 35Q1047 30 1057 30L1057 30Q1076 30 1083.5 42.5Q1091 55 1104 63L1104 63Q1112 68 1112 79L1112 79Q1112 95 1085.5 122.5Q1059 150 1018 182.5Q977 215 932 247Q887 279 847.5 306Q808 333 787 348L787 348Q783 356 771.5 373.5Q760 391 747 411Q734 431 723 448Q712 465 709 472L709 472Q737 446 768.5 417Q800 388 830.5 361Q861 334 884 315L884 315Q889 311 896.5 310Q904 309 909 309L909 309Q923 309 942 321Q961 333 961 350L961 350Q961 361 949 372L949 372Q919 399 888 434.5Q857 470 832 509L832 509Q825 521 812.5 544Q800 567 800 581L800 581Q800 591 806 591L806 591Q818 591 839.5 578Q861 565 886.5 544.5Q912 524 937.5 502Q963 480 983 461Q1003 442 1012 432L1012 432Q1018 426 1022 426L1022 426Q1028 426 1028 432L1028 432Q1028 435 1024 441L1024 441Q1011 458 986 483.5Q961 509 931 535.5Q901 562 873.5 583.5Q846 605 828 616L828 616Q821 620 810 620ZM808 309L808 309Q816 303 835.5 289.5Q855 276 879.5 258.5Q904 241 928 223.5Q952 206 968 192L968 192Q1000 164 1021.5 146Q1043 128 1059 104L1059 104Q1063 99 1064 95Q1065 91 1065 88L1065 88Q1065 82 1059.5 79Q1054 76 1046 76L1046 76Q1031 76 1007 92Q983 108 955 134.5Q927 161 899 192Q871 223 847 253.5Q823 284 808 309ZM1093 621L1093 621Q1077 621 1059.5 604.5Q1042 588 1042 572L1042 572Q1042 552 1056 526.5Q1070 501 1089 477Q1108 453 1122 435.5Q1136 418 1136 412L1136 412L1136 410Q1127 402 1119 394.5Q1111 387 1097 387L1097 387Q1087 387 1071.5 399Q1056 411 1040 427Q1024 443 1011 457Q998 471 992 476L992 476Q988 480 984.5 481Q981 482 979 482L979 482Q975 482 975 478L975 478Q975 474 979 470L979 470Q995 449 1016 427Q1037 405 1054 386.5Q1071 368 1074 360L1074 360Q1082 337 1090.5 319Q1099 301 1118 285L1118 285Q1126 277 1137 272Q1148 267 1159 267L1159 267Q1169 267 1175.5 272.5Q1182 278 1182 289L1182 289Q1182 301 1171.5 313Q1161 325 1147 335.5Q1133 346 1122.5 354Q1112 362 1113 367L1113 367Q1119 371 1136.5 377Q1154 383 1161 383L1161 383Q1169 383 1176 380Q1183 377 1190 377L1190 377Q1200 377 1210 383Q1220 389 1220 401L1220 401Q1220 411 1212.5 419.5Q1205 428 1197 434L1197 434Q1185 443 1165 461Q1145 479 1124.5 501Q1104 523 1089.5 544.5Q1075 566 1075 582L1075 582Q1075 586 1077 590L1077 590Q1078 591 1081 591L1081 591Q1101 591 1126 573Q1151 555 1176.5 529Q1202 503 1224.5 477.5Q1247 452 1263 438L1263 438Q1265 436 1268 434Q1271 432 1274 432L1274 432Q1279 432 1279 439L1279 439Q1279 443 1265.5 459Q1252 475 1231 497Q1210 519 1187.5 542Q1165 565 1146 582.5Q1127 600 1119 607L1119 607Q1108 616 1103 618.5Q1098 621 1093 621ZM1283 620L1283 620Q1254 620 1240 596.5Q1226 573 1226 548L1226 548Q1226 514 1244 474.5Q1262 435 1287.5 399Q1313 363 1333 340L1333 340Q1338 334 1346 334L1346 334Q1355 334 1364 341L1364 341Q1385 326 1412.5 314Q1440 302 1466 302L1466 302Q1511 302 1511 348L1511 348Q1511 392 1489.5 429Q1468 466 1442 501L1442 501Q1435 510 1428.5 518Q1422 526 1414 534L1414 534Q1458 522 1491 494Q1524 466 1556 436L1556 436Q1560 432 1563.5 429.5Q1567 427 1573 427L1573 427Q1578 427 1578 434L1578 434Q1578 435 1575 439Q1572 443 1571 445L1571 445Q1538 485 1489.5 519.5Q1441 554 1388 562L1388 562Q1369 581 1340 600.5Q1311 620 1283 620ZM1361 541L1361 541Q1365 541 1368.5 541Q1372 541 1376 540L1376 540Q1396 516 1417.5 483Q1439 450 1454 414.5Q1469 379 1469 350L1469 350Q1469 332 1452 332L1452 332Q1435 332 1413 342Q1391 352 1376 363L1376 363L1376 366Q1376 376 1360.5 394.5Q1345 413 1327.5 432Q1310 451 1302 464L1302 464Q1299 497 1315 519Q1331 541 1361 541ZM1284 603L1284 603Q1303 603 1321.5 589Q1340 575 1353 563L1353 563Q1329 561 1309.5 546.5Q1290 532 1274 514L1274 514Q1271 520 1266 537Q1261 554 1261 571L1261 571Q1261 584 1266 593.5Q1271 603 1284 603ZM1920 621L1920 621Q1909 621 1894 612.5Q1879 604 1867.5 591.5Q1856 579 1856 566L1856 566Q1856 549 1870 523Q1884 497 1904.5 469Q1925 441 1944.5 416.5Q1964 392 1976 377L1976 377Q1990 359 1989 356.5Q1988 354 1988 351L1988 351Q1960 365 1925 392.5Q1890 420 1858 450Q1826 480 1806 504L1806 504Q1792 520 1779.5 537.5Q1767 555 1755 573L1755 573Q1748 583 1737.5 594Q1727 605 1714 605L1714 605Q1707 605 1701.5 600Q1696 595 1696 588L1696 588Q1696 574 1714.5 545.5Q1733 517 1753 483L1753 483Q1766 461 1781.5 437.5Q1797 414 1808.5 395Q1820 376 1820 369L1820 369L1819 369Q1816 369 1805.5 374Q1795 379 1794 380L1794 380Q1745 413 1700.5 462Q1656 511 1619 555L1619 555Q1612 564 1604 573.5Q1596 583 1588 592L1588 592Q1584 596 1577 598.5Q1570 601 1564 601L1564 601Q1558 601 1547.5 597Q1537 593 1537 583L1537 583Q1537 571 1548 548Q1559 525 1575.5 496Q1592 467 1610.5 438.5Q1629 410 1644.5 386.5Q1660 363 1667 352L1667 352Q1636 379 1611.5 401.5Q1587 424 1556 462L1556 462Q1554 464 1548 470Q1542 476 1536 477L1536 477Q1534 477 1531.5 474Q1529 471 1530 469L1530 469Q1531 464 1544 448.5Q1557 433 1576 413Q1595 393 1614 373Q1633 353 1647.5 338Q1662 323 1665 319L1665 319Q1687 296 1704.5 282Q1722 268 1738 268L1738 268Q1747 268 1759 276Q1771 284 1771 295L1771 295Q1771 299 1769 300L1769 300Q1724 337 1689 384.5Q1654 432 1623 479L1623 479Q1622 480 1616.5 490Q1611 500 1604 512Q1597 524 1592 533Q1587 542 1588 541L1588 541Q1641 491 1699.5 434.5Q1758 378 1813 332L1813 332Q1821 325 1831 320Q1841 315 1852 315L1852 315Q1864 315 1871.5 322.5Q1879 330 1879 342L1879 342Q1879 355 1871 368Q1863 381 1856 392L1856 392Q1846 410 1834.5 428Q1823 446 1818 457L1818 457Q1864 416 1906 377.5Q1948 339 1991 311L1991 311Q2001 304 2015 304L2015 304Q2024 304 2038.5 307Q2053 310 2064.5 316Q2076 322 2076 333L2076 333Q2076 339 2072 344.5Q2068 350 2063 354L2063 354L2016 394Q2003 406 1984.5 427.5Q1966 449 1948.5 474.5Q1931 500 1919.5 527Q1908 554 1908 577L1908 577Q1908 591 1915 591L1915 591Q1919 591 1924 588.5Q1929 586 1935 583L1935 583Q1956 571 1980 548Q2004 525 2027.5 499Q2051 473 2069 453Q2087 433 2096 428L2096 428Q2098 426 2101.5 427Q2105 428 2105 431L2105 431Q2105 435 2101 440Q2097 445 2095 448L2095 448Q2078 468 2063.5 486.5Q2049 505 2031 525L2031 525Q2010 549 1984.5 575.5Q1959 602 1931 618L1931 618Q1927 621 1920 621ZM2239 618L2239 618Q2230 618 2218.5 610Q2207 602 2199 591.5Q2191 581 2191 572L2191 572Q2191 557 2202 531.5Q2213 506 2227.5 481Q2242 456 2250 444L2250 444Q2236 456 2214.5 482.5Q2193 509 2168.5 538.5Q2144 568 2121.5 589Q2099 610 2083 610L2083 610Q2061 610 2047.5 594.5Q2034 579 2034 557L2034 557Q2034 527 2051 492.5Q2068 458 2095.5 425.5Q2123 393 2155.5 366Q2188 339 2219.5 323Q2251 307 2276 307L2276 307Q2303 307 2320 319.5Q2337 332 2337 357L2337 357Q2337 361 2335.5 372Q2334 383 2328 383L2328 383Q2325 383 2318.5 374Q2312 365 2301 356Q2290 347 2273 347L2273 347Q2245 347 2214.5 367.5Q2184 388 2156 419.5Q2128 451 2107 484Q2086 517 2075 541L2075 541Q2072 548 2069.5 556Q2067 564 2067 572L2067 572Q2067 581 2072 581L2072 581Q2077 581 2093.5 570Q2110 559 2117 554L2117 554Q2152 529 2183.5 497Q2215 465 2240 431L2240 431Q2248 420 2255 409Q2262 398 2269 388L2269 388Q2274 381 2279 381L2279 381Q2290 381 2300.5 396Q2311 411 2311 422L2311 422Q2311 427 2309.5 428Q2308 429 2303 434L2303 434Q2288 449 2273.5 476Q2259 503 2248.5 530.5Q2238 558 2233 577L2233 577Q2232 580 2231.5 584.5Q2231 589 2236 588L2236 588Q2246 585 2268.5 565.5Q2291 546 2317.5 520.5Q2344 495 2365.5 473Q2387 451 2394 442L2394 442Q2396 440 2398.5 437.5Q2401 435 2404 435L2404 435Q2411 435 2411 442L2411 442Q2411 446 2395 465.5Q2379 485 2355 510.5Q2331 536 2306 560.5Q2281 585 2262.5 601.5Q2244 618 2239 618ZM2445 635L2445 635Q2427 635 2414.5 623Q2402 611 2395.5 593.5Q2389 576 2389 560L2389 560Q2389 544 2393 528.5Q2397 513 2404 498L2404 498Q2417 469 2435.5 433.5Q2454 398 2475.5 360.5Q2497 323 2519 292L2519 292Q2502 299 2479.5 307.5Q2457 316 2450 316L2450 316Q2446 315 2444.5 310Q2443 305 2443 300L2443 300Q2443 279 2463 272L2463 272Q2494 262 2546 254L2546 254Q2584 204 2628.5 154Q2673 104 2719 75L2719 75Q2728 69 2739 80.5Q2750 92 2751 104L2751 104Q2751 115 2743 119L2743 119Q2703 144 2669 175.5Q2635 207 2599 247L2599 247Q2619 244 2634 243Q2649 242 2653 242L2653 242Q2656 242 2663 241.5Q2670 241 2678 241L2678 241Q2690 241 2700.5 243Q2711 245 2711 250L2711 250Q2711 254 2702.5 256.5Q2694 259 2684 259.5Q2674 260 2669 261L2669 261Q2639 265 2615.5 269Q2592 273 2572 279L2572 279Q2549 307 2536.5 326Q2524 345 2515.5 360.5Q2507 376 2495 395L2495 395Q2469 445 2450.5 497Q2432 549 2432 581L2432 581Q2432 586 2433 589Q2434 592 2439 592L2439 592Q2445 592 2450.5 588.5Q2456 585 2460 581L2460 581Q2474 570 2486.5 555.5Q2499 541 2511 528L2511 528Q2533 504 2556 481Q2579 458 2601 435L2601 435Q2603 433 2605 431.5Q2607 430 2609 430L2609 430Q2616 430 2616 438L2616 438Q2616 441 2612 447L2612 447Q2600 463 2586 478.5Q2572 494 2559 510L2559 510Q2533 541 2507.5 571Q2482 601 2457 633L2457 633Q2454 634 2451 634.5Q2448 635 2445 635ZM2794 232L2794 232Q2771 232 2771 215L2771 215Q2771 203 2784 189Q2797 175 2822 169L2822 169Q2837 165 2846.5 164.5Q2856 164 2865 161L2865 161Q2861 180 2848.5 202Q2836 224 2816 229L2816 229Q2806 232 2794 232ZM2634 630L2634 630Q2618 630 2604.5 617Q2591 604 2588 589L2588 589Q2591 570 2601.5 542.5Q2612 515 2626 485Q2640 455 2654 428.5Q2668 402 2678 386L2678 386Q2659 403 2637.5 424Q2616 445 2597 463L2597 463Q2596 464 2592.5 467Q2589 470 2586 470L2586 470Q2579 470 2579 464L2579 464Q2579 459 2583 455L2583 455Q2610 425 2639.5 395Q2669 365 2697 333L2697 333Q2706 322 2712.5 315.5Q2719 309 2733 309L2733 309Q2739 309 2751.5 311.5Q2764 314 2772.5 320Q2781 326 2775 335L2775 335Q2768 346 2751 371Q2734 396 2712.5 428Q2691 460 2670.5 492.5Q2650 525 2637 551Q2624 577 2624 590L2624 590Q2624 596 2628 596L2628 596Q2634 596 2648.5 585Q2663 574 2677.5 561.5Q2692 549 2697 545L2697 545Q2726 520 2754 493.5Q2782 467 2807 438L2807 438Q2809 436 2812.5 432Q2816 428 2820 428L2820 428Q2825 428 2825 434L2825 434Q2825 441 2820 448L2820 448Q2807 464 2791 479.5Q2775 495 2761 510L2761 510Q2735 536 2710.5 561.5Q2686 587 2662 614L2662 614Q2657 620 2649.5 625Q2642 630 2634 630ZM2983 626L2983 626Q2976 626 2976 615L2976 615Q2984 605 2990.5 592Q2997 579 2997 569L2997 569Q2997 558 2987 553.5Q2977 549 2962 549L2962 549Q2941 549 2915 555Q2889 561 2868 567.5Q2847 574 2839 577L2839 577Q2833 579 2827.5 585.5Q2822 592 2816 595L2816 595Q2800 604 2783 604L2783 604Q2773 604 2765 598.5Q2757 593 2757 581L2757 581Q2757 571 2765 563L2765 563Q2777 550 2806 528Q2835 506 2870.5 479Q2906 452 2941 425Q2976 398 3001 374.5Q3026 351 3032 337L3032 337L3032 335Q3032 330 3020 330Q3008 330 3003 330L3003 330Q2988 330 2967.5 334Q2947 338 2928.5 345.5Q2910 353 2902 365L2902 365Q2899 368 2896.5 369.5Q2894 371 2889 371L2889 371Q2881 370 2871 363Q2861 356 2861 346L2861 346Q2861 332 2879 323.5Q2897 315 2923 311.5Q2949 308 2972.5 306.5Q2996 305 3008 305L3008 305Q3052 303 3080 310.5Q3108 318 3108 334L3108 334Q3108 345 3091 359L3091 359Q3051 391 2999 426.5Q2947 462 2894.5 497.5Q2842 533 2799 565L2799 565Q2811 559 2839.5 551Q2868 543 2902 536.5Q2936 530 2966 525.5Q2996 521 3009 521L3009 521Q3025 521 3038 526.5Q3051 532 3049 542L3049 542Q3045 564 3032 583.5Q3019 603 3005.5 614.5Q2992 626 2983 626ZM3144 600L3144 600Q3084 600 3084 541L3084 541Q3084 518 3096.5 487.5Q3109 457 3130 426Q3151 395 3177 368.5Q3203 342 3230.5 325.5Q3258 309 3282 309L3282 309Q3290 309 3293.5 312.5Q3297 316 3299 324L3299 324Q3301 328 3302 333Q3303 338 3305 343L3305 343Q3309 350 3312 357Q3315 364 3315 372L3315 372Q3315 382 3310 389.5Q3305 397 3298 403L3298 403Q3288 412 3268 425.5Q3248 439 3224.5 452.5Q3201 466 3179.5 476Q3158 486 3145 488L3145 488Q3136 502 3126.5 522.5Q3117 543 3117 560L3117 560Q3117 569 3121.5 576Q3126 583 3136 583L3136 583Q3152 583 3178.5 567.5Q3205 552 3234 529.5Q3263 507 3287.5 485.5Q3312 464 3324 452L3324 452L3356 418Q3362 412 3369 412L3369 412Q3375 412 3375 417L3375 417Q3375 423 3358 441.5Q3341 460 3317.5 482.5Q3294 505 3274 523.5Q3254 542 3248 547L3248 547Q3227 565 3200 582.5Q3173 600 3144 600ZM3162 462L3162 462Q3172 456 3192.5 443Q3213 430 3235 414Q3257 398 3272.5 382Q3288 366 3288 354L3288 354Q3288 351 3287 349L3287 349Q3286 348 3283 348L3283 348Q3270 348 3252 362Q3234 376 3216 395.5Q3198 415 3183.5 433.5Q3169 452 3162 462Z";
// Debug console, like Lumen's: a >_ button you drag anywhere (it bounces to the nearest side and stays there),
// which opens a log of console messages, errors, failed requests and WebSocket (Wisp) connections.
// Turned on in Settings > Advanced (localStorage 'achromatize-console'); logging runs even while it's hidden.
// Every Achroma document logs; frames hand their lines to the parent, and the top Achroma page shows them.
// The top page (app.svg) is XHTML inside SVG, so elements are made with the XHTML namespace.
function achromatizeConsole() {
  if (window.__achromatizeLog) return;
  var KEY = 'achromatize-console', POS = 'achromatize-console-pos', XH = 'http://www.w3.org/1999/xhtml', MAX = 500;
  var up = null;
  try { if (window.parent !== window && typeof window.parent.__achromatizeLog === 'function') up = window.parent.__achromatizeLog; } catch (e) {}
  var where = up ? (location.pathname.split('/').pop() || 'frame') : '';
  var buffer = [], body = null;
  function stamp() {
    var d = new Date(), p = function (n, l) { return String(n).padStart(l || 2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3);
  }
  function show(line) {
    var el = document.createElementNS(XH, 'div');
    el.className = 'azc-line' + (line.type ? ' azc-' + line.type : '');
    el.textContent = '[' + line.time + '] ' + (line.where ? '(' + line.where + ') ' : '') + line.msg;
    body.appendChild(el);
    while (body.childNodes.length > MAX) body.removeChild(body.firstChild);
    body.scrollTop = body.scrollHeight;
  }
  var log = window.__achromatizeLog = function (msg, type, from, time) {
    msg = String(msg).slice(0, 2000);
    if (up) { try { return up(msg, type, from || where, time || stamp()); } catch (e) { up = null; } }
    var line = { msg: msg, type: type || '', where: from || '', time: time || stamp() };
    buffer.push(line);
    if (buffer.length > MAX) buffer.shift();
    if (body) show(line);
  };
  function text(a) {
    if (a instanceof Error) return a.name + ': ' + a.message;
    if (a && typeof a === 'object') { try { return JSON.stringify(a); } catch (e) { return String(a); } }
    return String(a);
  }
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
    var orig = console[level];
    if (typeof orig !== 'function') return;
    console[level] = function () {
      try { log('[' + level + '] ' + Array.prototype.map.call(arguments, text).join(' '), level === 'error' ? 'error' : level === 'warn' ? 'warn' : ''); } catch (e) {}
      return orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (e) {
    if (e.target && e.target !== window) log('[Load failed] ' + (e.target.src || e.target.href || e.target.nodeName), 'error');
    else log('[Error] ' + e.message + (e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : ''), 'error');
  }, true);
  window.addEventListener('unhandledrejection', function (e) { log('[Unhandled] ' + text(e.reason), 'error'); });
  var origFetch = window.fetch;
  if (origFetch) window.fetch = function (input) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    return origFetch.apply(this, arguments).then(function (res) {
      if (!res.ok && res.status) log('[Fetch ' + res.status + '] ' + url, 'warn');
      return res;
    }, function (err) { log('[Fetch failed] ' + url + ' -> ' + (err && err.message), 'error'); throw err; });
  };
  var NativeWS = window.WebSocket;
  if (NativeWS) {
    var WS = function (url, protocols) {
      log('[WS connecting] ' + url);
      var ws = protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
      ws.addEventListener('open', function () { log('[WS open] ' + url, 'ok'); });
      ws.addEventListener('error', function () { log('[WS error] ' + url, 'error'); });
      ws.addEventListener('close', function (ev) { log('[WS closed] ' + url + ' (code ' + ev.code + (ev.reason ? ', ' + ev.reason : '') + ')', ev.code === 1000 || ev.code === 1005 ? '' : 'warn'); });
      return ws;
    };
    WS.prototype = NativeWS.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { WS[k] = NativeWS[k]; });
    window.WebSocket = WS;
  }
  if (up) return; // only the top Achroma page draws the console

  function el(tag, attrs, kids) {
    var n = document.createElementNS(XH, tag);
    for (var k in attrs || {}) n.setAttribute(k, attrs[k]);
    (kids || []).forEach(function (c) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  var CSS =
    '#azc-root{position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;color:inherit}' +
    '#azc-root::backdrop{background:transparent}' +
    '#azc-root>*{pointer-events:auto}' +
    '#azc-btn{position:fixed;right:14px;bottom:56px;z-index:2147483000;width:40px;height:40px;box-sizing:border-box;border-radius:11px;border:1px solid rgba(255,255,255,.14);background:rgba(14,14,18,.88);color:rgba(255,255,255,.7);font:700 13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;display:flex;align-items:center;justify-content:center;cursor:pointer;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);touch-action:none;user-select:none;-webkit-user-select:none;transition:color .2s,border-color .2s,transform .06s;padding:0;margin:0}' +
    '#azc-btn:hover{color:#fff;border-color:rgba(255,255,255,.32)}' +
    '#azc-btn:active{transform:scale(.965)}' +
    '#azc-btn.dragging{cursor:grabbing;transition:none;transform:scale(1.08);box-shadow:0 10px 28px rgba(0,0,0,.45)}' +
    '#azc-btn.snapping{transition:left .55s cubic-bezier(.34,1.56,.64,1),top .55s cubic-bezier(.34,1.56,.64,1),color .2s,border-color .2s}' +
    '#azc-panel{position:fixed;left:14px;right:14px;bottom:104px;max-height:38vh;z-index:2147483001;display:none;flex-direction:column;background:rgba(10,10,13,.96);border:1px solid rgba(255,255,255,.18);border-radius:14px;overflow:hidden;font:11.5px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#e4e4e7;box-shadow:0 18px 45px rgba(0,0,0,.65)}' +
    '#azc-panel.open{display:flex}' +
    '#azc-panel.top{bottom:auto;top:62px}' +
    '.azc-head{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:rgba(255,255,255,.04);border-bottom:1px solid rgba(255,255,255,.1);font-weight:700;color:#fff}' +
    '.azc-head button{background:rgba(255,255,255,.08);border:none;color:#fff;border-radius:6px;padding:4px 10px;font:inherit;font-weight:500;font-size:11px;cursor:pointer;margin-left:6px}' +
    '.azc-head button:hover{background:rgba(255,255,255,.16)}' +
    '.azc-body{overflow-y:auto;padding:10px 12px;flex:1;min-height:60px}' +
    '.azc-line{margin-bottom:4px;word-break:break-all;white-space:pre-wrap}' +
    '.azc-error{color:#f87171}.azc-warn{color:#fbbf24}.azc-ok{color:#4ade80}';

  function build() {
    var host = document.querySelector('body') || document.documentElement;
    if (!host || document.getElementById('azc-root')) return;
    var btn = el('button', { type: 'button', id: 'azc-btn', title: 'Debug console', 'aria-label': 'Debug console' }, ['>_']);
    var clear = el('button', { type: 'button' }, ['Clear']);
    var copy = el('button', { type: 'button' }, ['Copy']);
    var close = el('button', { type: 'button', 'aria-label': 'Close' }, ['✕']);
    body = el('div', { 'class': 'azc-body' });
    var panel = el('div', { id: 'azc-panel', role: 'log' }, [el('div', { 'class': 'azc-head' }, [el('span', {}, ['Console']), el('span', {}, [copy, clear, close])]), body]);
    var root = el('div', { id: 'azc-root' }, [el('style', {}, [CSS]), btn, panel]);
    host.appendChild(root);
    buffer.forEach(show);

    // On top of everything: the console is a popover, so it sits in the browser's top layer, above any
    // z-index and above fullscreen views and modal overlays. Something that enters the top layer later
    // would cover it, so it moves back to the front when that happens (checked on fullscreen changes,
    // when the button is used, and every second while it's on).
    var TOP = typeof root.showPopover === 'function', shown = false, layers = '';
    if (TOP) root.setAttribute('popover', 'manual');
    function others() {
      var list = [];
      try { list = document.querySelectorAll(':modal, :fullscreen, :popover-open'); } catch (e) {
        try { list = document.querySelectorAll(':modal, :fullscreen'); } catch (e2) {}
      }
      var sig = [];
      for (var i = 0; i < list.length; i++) if (list[i] !== root) sig.push(list[i].nodeName + '#' + (list[i].id || i));
      return sig.join(',');
    }
    function raise() {
      if (!shown) return;
      if (!TOP) { root.style.display = ''; return; }
      // A modal overlay makes everything outside it unclickable, so the console moves inside it while it's open.
      var modal = null;
      try { modal = document.querySelector(':modal'); } catch (e) {}
      var home = modal || host;
      if (root.parentNode !== home) home.appendChild(root);
      try { if (root.matches(':popover-open')) root.hidePopover(); } catch (e) {}
      try { root.showPopover(); } catch (e) {}
      layers = others();
    }
    function setOn(on) {
      shown = on;
      if (on) raise();
      else if (TOP) { try { root.hidePopover(); } catch (e) {} }
      else root.style.display = 'none';
      if (!on) panel.classList.remove('open');
      else restore(false);
    }
    document.addEventListener('fullscreenchange', function () { setTimeout(raise, 0); });
    document.addEventListener('webkitfullscreenchange', function () { setTimeout(raise, 0); });
    setInterval(function () { if (shown && others() !== layers) raise(); }, 1000);
    function isOn() { try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } }
    window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === null) setOn(isOn()); });

    btn.addEventListener('click', function () {
      if (btn.__dragged) return; // a drag ends with a click; ignore it
      raise();
      panel.classList.toggle('open');
      body.scrollTop = body.scrollHeight;
    });
    close.addEventListener('click', function () { panel.classList.remove('open'); });
    clear.addEventListener('click', function () { buffer.length = 0; while (body.firstChild) body.removeChild(body.firstChild); });
    copy.addEventListener('click', function () {
      var t = buffer.map(function (l) { return '[' + l.time + '] ' + (l.where ? '(' + l.where + ') ' : '') + l.msg; }).join('\n');
      var done = function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy'; }, 1200); };
      // The clipboard API can be blocked inside frames (the about:blank cloak), so fall back to a hidden textarea.
      var fallback = function () {
        var ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0' });
        ta.value = t;
        root.appendChild(ta);
        ta.select();
        try { if (document.execCommand('copy')) done(); } catch (e) {}
        root.removeChild(ta);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fallback);
      else fallback();
    });

    // Drag the button anywhere; on release it bounces to the nearest left/right edge and keeps that spot.
    var M = 14, drag = null;
    function clampTop(y) { return Math.min(Math.max(y, M), window.innerHeight - btn.offsetHeight - M); }
    function snapTo(side, top, animate) {
      var y = clampTop(top);
      btn.classList.toggle('snapping', !!animate);
      btn.style.left = (side === 'right' ? window.innerWidth - btn.offsetWidth - M : M) + 'px';
      btn.style.top = y + 'px';
      btn.style.bottom = 'auto';
      panel.classList.toggle('top', y + btn.offsetHeight / 2 > window.innerHeight / 2 ? false : true);
      try { localStorage.setItem(POS, JSON.stringify({ side: side, top: y / window.innerHeight })); } catch (e) {}
      if (animate) setTimeout(function () { btn.classList.remove('snapping'); }, 600);
    }
    function restore(animate) {
      var s = null;
      try { s = JSON.parse(localStorage.getItem(POS) || 'null'); } catch (e) {}
      if (s && (s.side === 'left' || s.side === 'right')) snapTo(s.side, s.top * window.innerHeight, animate);
    }
    btn.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      var r = btn.getBoundingClientRect();
      drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false };
      try { btn.setPointerCapture(e.pointerId); } catch (err) {}
    });
    btn.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
      if (!drag.moved) { drag.moved = true; btn.classList.remove('snapping'); btn.classList.add('dragging'); }
      e.preventDefault();
      btn.style.left = Math.min(Math.max(e.clientX - drag.ox, 0), window.innerWidth - btn.offsetWidth) + 'px';
      btn.style.top = Math.min(Math.max(e.clientY - drag.oy, 0), window.innerHeight - btn.offsetHeight) + 'px';
      btn.style.bottom = 'auto';
    });
    function endDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var moved = drag.moved;
      drag = null;
      btn.classList.remove('dragging');
      if (!moved) return;
      btn.__dragged = true;
      setTimeout(function () { btn.__dragged = false; }, 0);
      var r = btn.getBoundingClientRect();
      snapTo(r.left + r.width / 2 < window.innerWidth / 2 ? 'left' : 'right', r.top, true);
    }
    btn.addEventListener('pointerup', endDrag);
    btn.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', function () { restore(false); });
    setOn(isOn());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
}
// Games open in a frame straight from Achroma's server (api.../games/v1/gm/<provider>/<game>/index.html) or
// Lumin's, which this site's service worker can't reach and school filters block. This moves those frames
// onto our domain: /a/~g/<scrambled folder>/<file>. The service worker turns that back into the real
// address and loads it directly, or through our domain when the host is blocked. The game's own relative
// files follow the same path. Same host list and key as OUTSIDE_HOSTS / MKEY in the service worker.
function gameFrames() {
  var HOSTS = ['api.spf50krem.com', 'api.tuplantaforma.com', 'api.fotograflar.com', 'api.shor.ch', 'api.tenspot.net', 'api.rymconstrucciones.cl', 'api.bsfa.info', 'api.jurematoz.com', 'api.whatastupididea.com', 'api.alcrb.ru', 'api.shredstreet.com', 'api.garnier-audebourg.org', 'api.fysiomotion.se', 'api.sexualidadesrosario.com.ar', 'api.vaizer.cl', 'ach-api.duckdns.org', 'classwork90.duckdns.org', 'mathclass10.duckdns.org', 'notesbox17.duckdns.org', 'studyhall42.duckdns.org', 'mathstudies.gcorecdn.com', 'd3830kezgbmpki.cloudfront.net', 'd309zhak1ulf.cloudfront.net', 'd3j0d35yiktvmz.cloudfront.net', 'bikesense.org'];
  var KEY = [189,243,221,44,25,236,67,208,161,40,162,161,71,178,233,138,80,55,220,96,137,21,157,80,238,156,7,167,111,239,6,185];
  var BASE = location.origin + (location.pathname.indexOf('/a/') === 0 ? '/a/' : '/') + '~g/';
  function token(s) {
    var b = new TextEncoder().encode(s), out = '';
    for (var i = 0; i < b.length; i++) out += String.fromCharCode(b[i] ^ KEY[i & 31]);
    return btoa(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function move(v) {
    if (typeof v !== 'string' && !(v instanceof URL)) return v;
    var u;
    try { u = new URL(String(v), location.href); } catch (e) { return v; }
    if (u.protocol !== 'https:' || !(HOSTS.indexOf(u.hostname) >= 0 || /(^|\.)luminsdk\.com$/i.test(u.hostname))) return v;
    var cut = u.pathname.lastIndexOf('/') + 1;
    var moved = BASE + token(u.origin + u.pathname.slice(0, cut)) + '/' + u.pathname.slice(cut) + u.search + u.hash;
    try { console.info('[Games] loading ' + u.hostname + u.pathname + ' through this site'); } catch (e) {}
    return moved;
  }
  if (!window.HTMLIFrameElement) return;
  var desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
  if (desc && desc.set) {
    Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
      configurable: true, enumerable: desc.enumerable, get: desc.get,
      set: function (v) { return desc.set.call(this, move(v)); }
    });
  }
  var setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'src') value = move(value);
    return setAttr.call(this, name, value);
  };
  // Frames written as HTML (innerHTML) don't go through either of those.
  function sweep(root) {
    var list = root.querySelectorAll ? root.querySelectorAll('iframe[src]') : [];
    for (var i = 0; i < list.length; i++) {
      var src = list[i].getAttribute('src'), moved = move(src);
      if (moved !== src) setAttr.call(list[i], 'src', moved);
    }
  }
  new MutationObserver(function (records) {
    records.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1) { if (n.nodeName.toLowerCase() === 'iframe') sweep(n.parentNode || n); else sweep(n); } }); });
  }).observe(document.documentElement, { childList: true, subtree: true });
}
// Pictures in Achroma's own screens (tab favicons, shortcut icons from cdn.simpleicons.org, favicon presets)
// load straight from their sites, which a school filter may block. This sends every outside picture through
// /a/~i/<scrambled address> on our domain (the singlefile Worker fetches it). Achroma's API hosts and Lumin
// are left to the service worker, which already tries them directly first. k.html (the Khan cover) is left alone.
function iconProxy(SKIP) {
  if (/\/k\.html$/i.test(location.pathname)) return;
  var KEY = [189,243,221,44,25,236,67,208,161,40,162,161,71,178,233,138,80,55,220,96,137,21,157,80,238,156,7,167,111,239,6,185];
  var BASE = location.origin + (location.pathname.indexOf('/a/') === 0 ? '/a/' : '/') + '~i/';
  function token(s) {
    var b = new TextEncoder().encode(s), out = '';
    for (var i = 0; i < b.length; i++) out += String.fromCharCode(b[i] ^ KEY[i & 31]);
    return btoa(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function move(v) {
    if (typeof v !== 'string' && !(v instanceof URL)) return v;
    var u;
    try { u = new URL(String(v), location.href); } catch (e) { return v; }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.origin === location.origin) return v;
    if (SKIP.indexOf(u.hostname) >= 0 || /(^|\.)luminsdk\.com$/i.test(u.hostname)) return v;
    return BASE + token(u.href);
  }
  function isIcon(el) { return el instanceof HTMLLinkElement && /(^|\s)icon(\s|$)/i.test(el.getAttribute('rel') || ''); }
  function hook(proto, prop) {
    var d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!d || !d.set) return;
    Object.defineProperty(proto, prop, { configurable: true, enumerable: d.enumerable, get: d.get,
      set: function (v) { return d.set.call(this, prop === 'href' && !isIcon(this) ? v : move(v)); } });
  }
  if (window.HTMLImageElement) hook(HTMLImageElement.prototype, 'src');
  if (window.HTMLLinkElement) hook(HTMLLinkElement.prototype, 'href');
  var setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    var n = String(name).toLowerCase();
    if ((n === 'src' && this instanceof HTMLImageElement) || (n === 'href' && isIcon(this))) value = move(value);
    return setAttr.call(this, name, value);
  };
  function fix(el) {
    var attr = el instanceof HTMLImageElement ? 'src' : isIcon(el) ? 'href' : null;
    if (!attr) return;
    var v = el.getAttribute(attr), moved = v && move(v);
    if (moved && moved !== v) setAttr.call(el, attr, moved);
  }
  function sweep(root) {
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) fix(root);
    var list = root.querySelectorAll('img[src], link[href]');
    for (var i = 0; i < list.length; i++) fix(list[i]);
  }
  new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === 'attributes') fix(r.target);
      else for (var j = 0; j < r.addedNodes.length; j++) sweep(r.addedNodes[j]);
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href', 'rel'] });
  sweep(document);
}
// The commit in the home page's bottom-right corner (.home-status-commit) is baked into Achroma's build
// (build-info.js). This shows the latest commit of robotlegocatman/singlefile (Achromatize) on GitHub instead, read by the singlefile
// Worker (/a/~build) so it works where GitHub is blocked.
function buildCommit() {
  var ENDPOINT = location.origin + (location.pathname.indexOf('/a/') === 0 ? '/a/' : '/') + '~build';
  var sha = null, asked = false, wait = 30000;
  function apply() {
    if (!sha) return;
    var els = document.querySelectorAll('.home-status-commit');
    for (var i = 0; i < els.length; i++) {
      if (els[i].textContent !== sha.slice(0, 7)) els[i].textContent = sha.slice(0, 7);
      var t = 'Achromatize build: latest robotlegocatman/singlefile commit on GitHub, ' + sha;
      if (els[i].getAttribute('title') !== t) els[i].setAttribute('title', t);
    }
  }
  function check() {
    if (!document.querySelector('.home-status-commit')) return;
    if (sha) return apply();
    if (asked) return;
    asked = true;
    fetch(ENDPOINT, { cache: 'no-store', credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && /^[0-9a-f]{40}$/.test(j.sha)) { sha = j.sha; apply(); } else retry();
    }).catch(retry);
  }
  // A failed check waits (30 s, doubling up to 10 min) before the next page change may ask again.
  function retry() {
    setTimeout(function () { asked = false; check(); }, wait);
    wait = Math.min(wait * 2, 600000);
  }
  new MutationObserver(check).observe(document, { childList: true, subtree: true, characterData: true });
  check();
}
// Lumen's look for Achromatize, in every Achroma document (home, sidebar, and the pages: Games, AI, Chat,
// Music, Movies, Settings...). Same rules as Lumen: its Christmas theme is dated, on from December 1 to
// January 1 (localStorage 'achromatize-season' = 'christmas' or 'off' overrides), and its plain dark look
// the rest of the year. Achroma's background video and dot particles are swapped for Lumen's background
// and falling snow (stars out of season); everything else, icons included, is only recolored.
function lumenTheme() {
  if (/\/k\.html$/i.test(location.pathname) || /\/_rbx\//.test(location.pathname)) return;
  var XHTML = 'http://www.w3.org/1999/xhtml';
  var season = null;
  try { season = localStorage.getItem('achromatize-season'); } catch (e) {}
  var now = new Date();
  var xmas = season === 'christmas' || (season !== 'off' && (now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() === 1)));
  // Achroma rewrites the root's class list, so the theme classes are put back whenever they go missing.
  function mark() {
    // In app.svg the page's <html> sits inside an outer <svg>; mark it and everything above it.
    var els = [document.documentElement];
    for (var p = document.querySelector('html'); p; p = p.parentElement) if (els.indexOf(p) < 0) els.push(p);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el) continue;
      if (!el.classList.contains('azx')) el.classList.add('azx');
      if (el.classList.contains('azx-xmas') !== xmas) el.classList.toggle('azx-xmas', xmas);
    }
  }
  mark();
  // Settings > Appearance > Christmas theme (christmasSetting) switches every open Achroma page at once.
  var onSeason = [];
  window.__azxSetXmas = function (on) {
    if (xmas === !!on) return;
    xmas = !!on;
    mark();
    for (var i = 0; i < onSeason.length; i++) onSeason[i]();
  };

  // Class selectors, not :root: in app.svg the root is the outer <svg> and the page is an <html> inside it.
  var X = '.azx-xmas ', A = '.azx ';
  var GOLD = 'rgba(250,204,21,.38)', GOLD_SOFT = 'rgba(255,215,130,.18)', DEEP = 'rgba(34,14,24,.86)', SOLID = '#1a1019';
  var GRAD = 'linear-gradient(135deg,rgba(220,38,38,.44),rgba(16,185,129,.38))';
  var RED = 'linear-gradient(135deg,#ef4444,#dc2626)';
  function list(sel, pre) { return sel.split(',').map(function (s) { return pre + s.trim(); }).join(','); }
  var css = [
    // Background and particles (top page).
    A + '#bg-video,' + A + '.bg-twin,' + A + '#dots{display:none!important}',
    '#azx-bg{position:fixed;inset:0;z-index:0;pointer-events:none;background:#050507}',
    X + '#azx-bg{background:radial-gradient(circle at 18% 22%,rgba(239,68,68,.44) 0%,transparent 46%),radial-gradient(circle at 82% 24%,rgba(16,185,129,.4) 0%,transparent 48%),radial-gradient(circle at 50% 82%,rgba(245,158,11,.28) 0%,transparent 52%),linear-gradient(145deg,#240a14 0%,#0d261b 50%,#260b16 100%)}',
    '#azx-snow{position:fixed;inset:0;width:100%;height:100%;z-index:1;pointer-events:none}',
    A + '.center-content{z-index:2}',
    // Christmas: Lumen's soft red/green wash over everything and the red-gold-green line along the top.
    X + 'body::before{content:"";position:fixed;inset:0;pointer-events:none;z-index:999;background:radial-gradient(circle at 50% 15%,rgba(220,38,38,.12) 0%,rgba(5,150,105,.1) 45%,transparent 75%)}',
    X + 'body::after{content:"";position:fixed;top:0;left:0;right:0;height:3px;z-index:9999;pointer-events:none;background:linear-gradient(90deg,#ef4444,#facc15,#10b981,#ef4444,#facc15,#10b981);box-shadow:0 2px 14px rgba(239,68,68,.65)}',
    X + '::selection{background:rgba(239,68,68,.45);color:#fff}',
    // Logo: Lumen's gradient, glow, Santa hat and bar.
    '.azl-hat{display:none}',
    X + '.azl-hat{display:inline}',
    '.achromatize-logo{overflow:visible}',
    X + '.achromatize-logo .azl-s1{stop-color:#ffffff}' + X + '.achromatize-logo .azl-s2{stop-color:#fecaca}' + X + '.achromatize-logo .azl-s3{stop-color:#bbf7d0}',
    X + '.achromatize-logo{filter:drop-shadow(0 0 28px rgba(239,68,68,.45))}',
    '.azx-logo-bar{width:110px;height:4px;margin:10px auto 18px;border-radius:999px;background:linear-gradient(90deg,rgba(255,255,255,.25),#fff,rgba(255,255,255,.25));box-shadow:0 0 14px rgba(255,255,255,.35);animation:azxBreath 3.6s ease-in-out infinite;flex-shrink:0}',
    X + '.azx-logo-bar{background:repeating-linear-gradient(-45deg,#ef4444 0,#ef4444 8px,#fff 8px,#fff 16px,#10b981 16px,#10b981 24px);box-shadow:0 0 18px rgba(239,68,68,.65)}',
    '@keyframes azxBreath{0%,100%{opacity:.8;transform:scaleX(.94)}50%{opacity:1;transform:scaleX(1.06)}}',
    // Home search and its buttons: Lumen's pill search bar and pill links.
    A + '.search{border-radius:999px!important;min-height:52px;padding-left:8px;backdrop-filter:blur(18px);transition:border-color .3s,box-shadow .3s,transform .3s}',
    A + '.search:focus-within{transform:translateY(-2px)}',
    A + '.quick-link{background:rgba(255,255,255,.04)!important;border:1px solid rgba(255,255,255,.1)!important;backdrop-filter:blur(10px)}',
    A + '.quick-link:hover{background:rgba(255,255,255,.12)!important;border-color:rgba(255,255,255,.28)!important;color:#fff!important}',
    X + '.search{background:' + DEEP + '!important;border:1.5px solid rgba(250,204,21,.5)!important;box-shadow:0 12px 36px rgba(220,38,38,.3),0 0 24px rgba(16,185,129,.22)!important}',
    X + '.search:focus-within{border-color:rgba(250,204,21,.6)!important}',
    X + '.quick-link{background:rgba(16,185,129,.12)!important;border-color:rgba(16,185,129,.32)!important;color:#d1fae5!important}',
    X + '.quick-link:hover{background:rgba(16,185,129,.24)!important;border-color:rgba(250,204,21,.48)!important;color:#fff!important}',
    // Sidebar and top bar.
    A + '.sidebar{background:rgba(5,5,7,.82)!important;border-right:1px solid rgba(255,255,255,.07)!important}',
    X + '.sidebar{background:linear-gradient(180deg,rgba(38,12,23,.94) 0%,rgba(15,41,30,.94) 52%,rgba(36,11,21,.94) 100%)!important;border-right:1.5px solid rgba(250,204,21,.32)!important;box-shadow:6px 0 32px rgba(220,38,38,.24)!important}',
    X + '.topbar{background:rgba(22,8,15,.82)!important;border-bottom:1px solid rgba(250,204,21,.22)!important}',
    A + '.url-bar{border-radius:999px!important}',
    X + '.url-bar{background:' + DEEP + '!important;border:1.5px solid rgba(250,204,21,.32)!important;box-shadow:0 0 18px rgba(220,38,38,.18)!important}',
    A + '.sidebar-tab-indicator{background:rgba(255,255,255,.12)!important;border:1px solid rgba(255,255,255,.28);box-shadow:0 4px 18px rgba(0,0,0,.35)}',
    A + '.sidebar-tab.active{color:#fff!important}',
    X + '.sidebar-tab-indicator{background:' + GRAD + '!important;border:1px solid rgba(250,204,21,.55)!important;box-shadow:0 4px 18px rgba(239,68,68,.34)!important}',
    X + '.sidebar-tab.active{color:#fef08a!important}',
    X + '.sidebar-tab:not(.active):hover,' + X + '.sidebar-nav-item:hover{background:linear-gradient(135deg,rgba(239,68,68,.3),rgba(16,185,129,.26))!important;color:#fff!important}',
    X + '.sidebar-nav-item.active{background:' + GRAD + '!important;color:#fef08a!important;border-radius:12px}',
    X + '.sidebar-shortcut{background:rgba(255,255,255,.09)!important;border:1px solid rgba(250,204,21,.22)!important}',
    X + '.sidebar-shortcut:hover{border-color:rgba(250,204,21,.5)!important}',
    X + '.sidebar-divider{background:rgba(250,204,21,.18)!important}',
    X + '.home-status,' + X + '.home-discord{color:rgba(254,240,138,.55)!important}',
    // Pages show the Christmas background through their frame.
    X + '.page-overlay-frame,' + X + '.page-loading{background:rgba(18,6,12,.5)!important}',
    X + '.page-progress{background:linear-gradient(90deg,#ef4444,#facc15,#10b981)!important}',
    // Main buttons (white in Achroma): Lumen's red Launch button.
    list('.auth-submit,.forum-new-btn,.room-send,.cm-save,.mv-btn-primary,.shop-buy,.warning-ack,.vs-done,.modal-new-playlist-btn,.profile-friend-btn,.modal-submit-btn,.ai-chat-send,.ai-share-send', X) +
      '{background:' + RED + '!important;color:#fff!important;border-color:transparent!important;box-shadow:0 0 16px rgba(239,68,68,.45)!important}',
    // Sliding selections and active markers: Lumen's red-to-green pick with a gold edge.
    list('.mode-toggle-thumb,.mv-toggle-thumb,.cm-kind-thumb,.dl-toggle-thumb', X) + '{background:' + GRAD + '!important;border:1px solid rgba(250,204,21,.55);box-shadow:0 4px 14px rgba(239,68,68,.3)}',
    list('.mode-toggle-option.selected,.cm-kind-option.selected,.dl-toggle-option.selected,.mv-toggle button.selected', X) + '{color:#fef08a!important}',
    X + '.forum-filter button.selected{background:' + GRAD + '!important;color:#fef08a!important}',
    X + '.settings-nav-line{background:linear-gradient(180deg,#ef4444,#facc15,#10b981)!important}',
    X + '.settings-nav-item.active{color:#fef08a!important}',
    X + '.settings-nav-new,' + X + '.sidebar-nav-new{background:#ef4444!important}',
    list('.settings-toggle.on,.linkgen-check', X) + '{background:#10b981!important;border-color:#10b981!important}',
    list('.cloud-spinner,.chat-spinner,.vms-spinner,.page-loading-spinner', X) + '{border-top-color:#facc15!important;border-color:rgba(250,204,21,.85)!important;border-right-color:transparent!important}',
    // Boxes, search fields and pickers.
    list('.games-search,.music-search,.mv-search,.ai-search,.ai-chat-field,.mode-toggle,.mv-toggle,.dl-toggle,.games-fav-toggle,.source-picker-trigger,.settings-select-trigger,.linkgen-select-trigger,.room-field,.forum-search,.forum-filter,.gm-search-wrap,.ai-model-trigger,.ai-share-field,.linkgen-count,.auth-field,.cm-kind,.vs-mode,.gift-seg,.tw-coins,.gif-picker-search', X) +
      '{background:' + DEEP + '!important;border-color:rgba(250,204,21,.32)!important}',
    list('.games-search:focus-within,.music-search:focus-within,.mv-search:focus-within,.ai-search:focus-within,.ai-chat-field:focus-within,.room-field:focus-within,.auth-field:focus-within', X) +
      '{border-color:rgba(250,204,21,.6)!important;box-shadow:0 0 0 3px rgba(250,204,21,.12),0 0 22px rgba(220,38,38,.22)!important}',
    // Menus, pop-ups and dialogs.
    list('.modal-card,.status-menu,.mention-popup,.emoji-picker,.gif-picker,.search-suggest,.room-panel,.call-user-pop,.sidebar-voice-pop,.source-picker-menu,.settings-select-menu,.linkgen-select-menu,.playing-pill-card,.ai-share,.reaction-tip,.call-incoming,.status-bubble-card', X) +
      '{background:' + SOLID + '!important;border-color:' + GOLD_SOFT + '!important}',
    // Cards.
    list('.game-card,.linkgen-card,.shop-card,.mv-poster-art,.voice-panel,.tw-side,.fm-attach-preview', X) + '{background:rgba(255,255,255,.06)!important;border-color:rgba(255,215,130,.16)!important}',
    list('.game-card:hover,.linkgen-card:hover', X) + '{border-color:rgba(250,204,21,.48)!important;box-shadow:0 6px 22px rgba(220,38,38,.25)!important}',
    X + '.ai-msg-bubble{background:linear-gradient(135deg,rgba(220,38,38,.28),rgba(16,185,129,.22))!important;border:1px solid rgba(250,204,21,.3)}',
    X + '.ai-usage-bar>*{background:linear-gradient(90deg,#ef4444,#facc15,#10b981)!important}',
    list('input:not(#azc-root *),textarea:not(#azc-root *),select:not(#azc-root *)', X) + '{caret-color:#facc15}'
  ].join('\n');

  function addStyle() {
    if (document.getElementById('azx-style')) return true;
    var head = document.head || document.querySelector('head');
    if (!head) return false;
    var st = document.createElementNS(XHTML, 'style');
    st.id = 'azx-style';
    st.textContent = css;
    head.appendChild(st);
    return true;
  }

  // Lumen's falling particles: snowflakes at Christmas (1.6-4.8px), small stars otherwise, swaying as they
  // fall and pushed aside by the pointer. Drawn on a canvas in place of Achroma's dots, behind the sidebar.
  var started = false;
  function snow() {
    var dots = document.getElementById('dots');
    if (started || !dots || !dots.parentNode) return;
    started = true;
    var bg = document.createElementNS(XHTML, 'div');
    bg.id = 'azx-bg';
    var canvas = document.createElementNS(XHTML, 'canvas');
    canvas.id = 'azx-snow';
    dots.parentNode.insertBefore(bg, dots);
    dots.parentNode.insertBefore(canvas, dots);
    var ctx = canvas.getContext('2d');
    var W = 0, H = 0, flakes = [], R = 90, px = null, py = null;
    function size() { return xmas ? Math.random() * 3.2 + 1.6 : Math.random() * 2.2 + 0.8; }
    function make(y) {
      return { x: Math.random() * W, y: y, size: size(), alpha: Math.random() * 0.7 + 0.3, speed: Math.random() * 0.9 + 0.3, dx: 0, dy: 0 };
    }
    onSeason.push(function () { for (var i = 0; i < flakes.length; i++) flakes[i].size = size(); });
    function fit() {
      var w = window.innerWidth, h = window.innerHeight;
      if (!w || !h || (w === W && h === H)) return;
      var first = flakes.length === 0;
      W = w; H = h;
      canvas.width = W; canvas.height = H;
      var count = Math.min(140, Math.floor((W * H) / 5000));
      flakes = flakes.filter(function (s) { return s.x <= W + 10; });
      while (flakes.length > count) flakes.pop();
      while (flakes.length < count) flakes.push(make(first ? Math.random() * H : -10 - Math.random() * H * 0.3));
    }
    window.addEventListener('pointermove', function (e) { px = e.clientX; py = e.clientY; }, { passive: true });
    window.addEventListener('pointerdown', function (e) { px = e.clientX; py = e.clientY; }, { passive: true });
    document.addEventListener('pointerleave', function () { px = null; }, { passive: true });
    function draw() {
      if (!canvas.isConnected) { started = false; return; }
      if (!document.hidden) {
        fit();
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = '#ffffff';
        for (var i = 0; i < flakes.length; i++) {
          var s = flakes[i];
          s.y += s.speed;
          s.x += Math.sin(s.y / 40) * 0.3;
          if (s.y > H + 10) { s.y = -10; s.x = Math.random() * W; s.dx = 0; s.dy = 0; }
          s.dx *= 0.92; s.dy *= 0.92;
          if (px !== null) {
            var ex = s.x + s.dx - px, ey = s.y + s.dy - py, d = Math.sqrt(ex * ex + ey * ey);
            if (d < R) {
              var nx = d > 0.01 ? ex / d : 1, ny = d > 0.01 ? ey / d : 0, push = (R - d) * 0.35;
              s.dx += nx * push; s.dy += ny * push;
            }
          }
          ctx.globalAlpha = s.alpha;
          ctx.beginPath();
          ctx.arc(s.x + s.dx, s.y + s.dy, s.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      requestAnimationFrame(draw);
    }
    fit();
    draw();
  }

  function check() { mark(); addStyle(); snow(); }
  new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  check();
}
// No ads: blocks pop-ups and new tabs that go to the pop-under ad networks Achroma used (their links look like
// https://<host>/4/<id> or /dc/?blockID=), in case an ad script ever gets past the service worker.
function noAds() {
  var HOSTS = /(^|\.)(arwf\.org|araplhn\.org|directyp\.org|budgetezy\.org|demper\.org|ardance\.org|viiukuhe\.com)$/i;
  function isAd(v) {
    var u;
    try { u = new URL(String(v), location.href); } catch (e) { return false; }
    if (HOSTS.test(u.hostname)) return true;
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return false;
    return /^\/4\/[0-9a-f]{20,}$/i.test(u.pathname) || (u.pathname === '/dc/' && /blockID=/.test(u.search));
  }
  var open = window.open;
  window.open = function (url) {
    if (url && isAd(url)) { try { console.info('[No ads] blocked a pop-up ad'); } catch (e) {} return null; }
    return open.apply(this, arguments);
  };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (isAd(this.href)) { try { console.info('[No ads] blocked a pop-up ad'); } catch (e) {} return; }
    return click.apply(this, arguments);
  };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (a && isAd(a.href)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
// Settings > Appearance: a "Christmas theme" switch, like Lumen's season setting (lumen_season_override). It
// follows the date (on from December 1 to January 1) until flipped; flipping saves 'christmas' or 'off' in
// localStorage 'achromatize-season' and switches every open Achroma page at once. "Follow the date" clears it.
function christmasSetting() {
  if (!/\/pages\/settings\.html$/.test(location.pathname)) return;
  var KEY = 'achromatize-season';
  function saved() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function byDate() { var d = new Date(); return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() === 1); }
  function isOn() { var s = saved(); return s === 'christmas' ? true : s === 'off' ? false : byDate(); }
  function apply(on) {
    var wins = [window];
    try { if (window.top && wins.indexOf(window.top) < 0) wins.push(window.top); } catch (e) {}
    try { var fr = window.top.document.querySelectorAll('iframe'); for (var i = 0; i < fr.length; i++) if (fr[i].contentWindow && wins.indexOf(fr[i].contentWindow) < 0) wins.push(fr[i].contentWindow); } catch (e) {}
    for (var j = 0; j < wins.length; j++) { try { if (wins[j].__azxSetXmas) wins[j].__azxSetXmas(on); } catch (e) {} }
  }
  var row = null;
  function build() {
    var r = document.createElement('div');
    r.className = 'settings-row';
    r.id = 'azx-christmas-row';
    r.innerHTML = '<div class="settings-row-text"><div class="settings-row-title">Christmas theme</div>' +
      '<div class="settings-row-subtext" id="azx-christmas-hint"></div></div>' +
      '<div class="settings-row-control"><button type="button" role="switch" aria-label="Christmas theme" class="settings-toggle" id="azx-christmas-switch"><span class="settings-toggle-thumb"></span></button></div>';
    var sw = r.querySelector('#azx-christmas-switch'), hint = r.querySelector('#azx-christmas-hint');
    function show() {
      var on = isOn();
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
      hint.textContent = 'Lumen\'s festive look: snow, a Santa hat and red, green and gold. ' +
        (saved() ? 'You turned it ' + (on ? 'on' : 'off') + '. ' : 'Follows the date: on from December 1 to January 1. ');
      if (saved()) {
        var a = document.createElement('a');
        a.href = '#'; a.textContent = 'Follow the date'; a.style.cssText = 'color:inherit;text-decoration:underline;cursor:pointer';
        a.addEventListener('click', function (e) {
          e.preventDefault();
          try { localStorage.removeItem(KEY); } catch (err) {}
          apply(isOn()); show();
        });
        hint.appendChild(a);
      }
    }
    sw.addEventListener('click', function () {
      var on = !isOn();
      try { localStorage.setItem(KEY, on ? 'christmas' : 'off'); } catch (e) {}
      apply(on); show();
    });
    show();
    return r;
  }
  // The settings page redraws its sections, so keep the row at the top of "Appearance".
  function place() {
    var header = null, hs = document.querySelectorAll('.settings-group-header');
    for (var i = 0; i < hs.length; i++) if (hs[i].textContent.trim() === 'Appearance') { header = hs[i]; break; }
    var mine = document.getElementById('azx-christmas-row');
    if (!header) { if (mine) mine.remove(); return; }
    if (mine && mine.previousElementSibling === header) return;
    row = row || build();
    header.parentNode.insertBefore(row, header.nextSibling);
  }
  new MutationObserver(place).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', place);
}
const ICON_SKIP = ['api.spf50krem.com', 'api.tuplantaforma.com', 'api.fotograflar.com', 'api.shor.ch', 'api.tenspot.net', 'api.rymconstrucciones.cl', 'api.bsfa.info', 'api.jurematoz.com', 'api.whatastupididea.com', 'api.alcrb.ru', 'api.shredstreet.com', 'api.garnier-audebourg.org', 'api.fysiomotion.se', 'api.sexualidadesrosario.com.ar', 'api.vaizer.cl', 'ach-api.duckdns.org', 'classwork90.duckdns.org', 'mathclass10.duckdns.org', 'notesbox17.duckdns.org', 'studyhall42.duckdns.org', 'mathstudies.gcorecdn.com', 'd3830kezgbmpki.cloudfront.net', 'd309zhak1ulf.cloudfront.net', 'd3j0d35yiktvmz.cloudfront.net', 'bikesense.org'];
const CUSTOM_WISP = '(' + noAds + ')();(' + achromatizeConsole + ')();(' + lumenTheme + ')();(' + christmasSetting + ')();(' + gameFrames + ')();(' + iconProxy + ')(' + JSON.stringify(ICON_SKIP) + ');(' + buildCommit + ')();(' + customWisp + ')();(' + achromatize + ')();(' + achromatizeLogo + ')(' + JSON.stringify(LOGO_D) + ');(' + tabPresets + ')();';
// Achroma's app.svg carries a pop-under ad script ("smartlink"): it checks a set of ad domains (arwf.org,
// araplhn.org, directyp.org, budgetezy.org, demper.org, ardance.org, viiukuhe.com...) and opens one in a new
// tab on the next click. This drops that script (and any script loaded from those ad hosts) from Achroma's
// documents before they're served. noAds() above also blocks any pop-up to them that still gets through.
// Google Analytics / Tag Manager (Achroma's tracking: the GTM loader, gtag.js and its config) goes too.
const AD_SCRIPT = /martlink|smart:(?:frame|blocked)|\.(?:org|com)\/4\/[0-9a-f]{6}|\/dc\/\?blockID=|googletagmanager\.com\/gtm\.js|\bgtag\('(?:js|config)'/i;
const AD_HOSTS = /(^|\.)(arwf\.org|araplhn\.org|directyp\.org|budgetezy\.org|demper\.org|ardance\.org|viiukuhe\.com|googletagmanager\.com|google-analytics\.com)$/i;
function stripAds(text) {
  return text.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, body) => {
    const src = /\bsrc\s*=\s*["']([^"']+)/i.exec(attrs);
    if (src) { try { if (AD_HOSTS.test(new URL(src[1], 'https://x/').hostname)) return ''; } catch (e) {} return all; }
    return AD_SCRIPT.test(body) ? '' : all;
  });
}
// Adds the snippet to Achroma's own HTML pages (only files in the build, never proxied sites).
async function withCustomWisp(res, req, path) {
  if (path === null || req.mode !== 'navigate' || !/\.html?$/i.test(path) || !u.some(b => b['m']['files'][path])) return res;
  if (!res || !res.ok || !/^text\/html/i.test(res.headers.get('content-type') || '')) return res;
  const text = await res.text();
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  return new Response(stripAds(text).replace('<head>', () => '<head><script>' + CUSTOM_WISP + '</script>'), { status: res.status, statusText: res.statusText, headers });
}
// Our own mirror of Achroma's build files (see cloudflare-worker/src/index.js), tried before Achroma's
// hosts: school filters can block or alter files there (k.html, a saved Khan Academy page, especially).
// Files are still checked against the signed manifest. Where the site has no mirror (jsDelivr), the
// request fails fast and the next host is used.
const MIRROR = self.registration.scope + '~mirror/';
// Filters also read file names (pages/account.html) and contents, so mirror requests are scrambled:
// the path goes as base64url of (path XOR key) to ~d/, and the body comes back XORed with the same key
// (byte i ^ key[i % 32]; the Worker does the same). It's unscrambled here before the hash check.
const MKEY = new Uint8Array([189,243,221,44,25,236,67,208,161,40,162,161,71,178,233,138,80,55,220,96,137,21,157,80,238,156,7,167,111,239,6,185]);
function mirrorToken(rest) {
  const b = new TextEncoder().encode(rest);
  for (let i = 0; i < b.length; i++) b[i] ^= MKEY[i & 31];
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function mfetch(url, opts) {
  if (typeof url !== 'string' || !url.startsWith(MIRROR)) return fetch(url, opts);
  const res = await fetch(self.registration.scope + '~d/' + mirrorToken(url.slice(MIRROR.length)), opts);
  if (!res.ok || !res.body) return res;
  let pos = 0;
  const body = res.body.pipeThrough(new TransformStream({
    transform(chunk, ctl) {
      const out = new Uint8Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) out[i] = chunk[i] ^ MKEY[(pos + i) & 31];
      pos += chunk.length;
      ctl.enqueue(out);
    }
  }));
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/octet-stream' } });
}
// Achroma also loads code from jsDelivr while it runs, outside the signed build: its engine
// (cdn.jsdelivr.net/gh/achroma-ubg/engine@latest/...: transport client, runtime, inject script, wasm).
// School filters block jsDelivr, which shows up as "Could not load the transport client". This worker
// sees those requests, so it answers them from the scrambled mirror on our own domain (type set from the
// file's extension) and only goes to jsDelivr itself if the mirror fails.
const ENGINE_PATH = /^\/gh\/achroma-ubg\/([\w.-]+)@([\w.-]+)\/(.+)$/;
const ENGINE_TYPES = { js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', cjs: 'text/javascript; charset=utf-8', wasm: 'application/wasm', json: 'application/json', map: 'application/json', css: 'text/css; charset=utf-8', html: 'text/html; charset=utf-8', svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8' };
function engineMatch(url) {
  if (!/(^|\.)jsdelivr\.net$/i.test(url.hostname)) return null;
  return ENGINE_PATH.exec(url.pathname);
}
async function engineMirror(request, m) {
  const repo = m[1], ref = m[2], file = m[3];
  const type = ENGINE_TYPES[(file.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
  try {
    const res = await mfetch(MIRROR + '@' + repo + '@' + ref + '/' + file, { mode: 'cors', credentials: 'omit' });
    if (res.ok) {
      const bytes = await res.arrayBuffer(); // whole file, so a cut-off download falls back instead of half-loading
      return new Response(bytes, { status: 200, headers: { 'content-type': type, 'access-control-allow-origin': '*' } });
    }
  } catch (e) {}
  return fetch(request);
}
// Outside servers Achroma's pages and games talk to: its API (the list in its pages; game info, thumbnails,
// and the games themselves at /games/v1/gm/...) and the Lumin game catalog (luminsdk.com). School filters
// block them ("Failed to load games from Lumin"). Requests to them try the server directly first; if that
// fails, the host is remembered as blocked for 10 minutes and requests go through our domain instead
// (/~x/<token>, token = scrambled full address; the Worker only forwards to these hosts).
// Game frames are moved onto our domain too (see gameFrames(): /~g/<scrambled folder>/<file>), so a
// game and its files load the same way.
const OUTSIDE_HOSTS = new Set(['api.spf50krem.com', 'api.tuplantaforma.com', 'api.fotograflar.com', 'api.shor.ch', 'api.tenspot.net', 'api.rymconstrucciones.cl', 'api.bsfa.info', 'api.jurematoz.com', 'api.whatastupididea.com', 'api.alcrb.ru', 'api.shredstreet.com', 'api.garnier-audebourg.org', 'api.fysiomotion.se', 'api.sexualidadesrosario.com.ar', 'api.vaizer.cl', 'ach-api.duckdns.org', 'classwork90.duckdns.org', 'mathclass10.duckdns.org', 'notesbox17.duckdns.org', 'studyhall42.duckdns.org', 'mathstudies.gcorecdn.com', 'd3830kezgbmpki.cloudfront.net', 'd309zhak1ulf.cloudfront.net', 'd3j0d35yiktvmz.cloudfront.net', 'bikesense.org']);
function outsideHost(host) { return OUTSIDE_HOSTS.has(host) || /(^|\.)luminsdk\.com$/i.test(host); }
const GAME_PREFIX = self.registration.scope + '~g/';
const blockedUntil = new Map();
// For testing the school path from anywhere: navigator.serviceWorker.controller.postMessage({ achromatizeBlock: 'api.spf50krem.com' })
self.addEventListener('message', e => {
  const h = e.data && e.data.achromatizeBlock;
  if (typeof h === 'string' && outsideHost(h)) blockedUntil.set(h, Date.now() + 10 * 60 * 1000);
});
function untoken(t) {
  const bin = atob(t.replace(/-/g, '+').replace(/_/g, '/'));
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i) ^ MKEY[i & 31];
  return new TextDecoder().decode(b);
}
// /~g/<token>/<file> -> the real address, or null if it isn't one of ours.
function gameTarget(url) {
  const rest = url.href.slice(GAME_PREFIX.length);
  const cut = rest.indexOf('/');
  if (cut < 1) return null;
  try {
    const target = new URL(rest.slice(cut + 1), untoken(rest.slice(0, cut)));
    return target.protocol === 'https:' && outsideHost(target.hostname) ? target.href : null;
  } catch (e) { return null; }
}
function unscrambler() {
  let pos = 0;
  return new TransformStream({
    transform(chunk, ctl) {
      const out = new Uint8Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) out[i] = chunk[i] ^ MKEY[(pos + i) & 31];
      pos += chunk.length;
      ctl.enqueue(out);
    }
  });
}
// A fresh Response (no URL of its own), so it can answer a navigation on our domain or a request to the real host.
function rewrap(res, type, body) {
  const headers = new Headers();
  res.headers.forEach((v, k) => { if (!/^(x-achromatize-|content-type$|content-length$|content-encoding$)/i.test(k)) headers.set(k, v); });
  headers.set('content-type', type || res.headers.get('content-type') || 'application/octet-stream');
  const empty = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(empty ? null : body, { status: res.status, statusText: res.statusText, headers });
}
// Achroma's pages ask its API every few seconds whether it's up and what's new (ping, chat notifications, who's
// signed in, visits). Through our domain each ask is a request to our Worker, and a school full of open tabs used
// up its free 100,000 a day, so there the last answer is reused for a while (per address and sign-in). And while
// the Worker is over its daily limit (429), nothing is sent through it for a minute instead of retried at once.
const POLLS = [[/^\/api\/ping$/, 60000], [/^\/api\/chat\/(notifications|me)$/, 30000], [/^\/api\/chat\/visit$/, 300000]];
const pollAnswers = new Map();
let relayRestUntil = 0;
function savedAnswer(a) { return new Response(a.body, { status: a.status, statusText: a.statusText, headers: a.headers }); }
async function outside(target, request) {
  const host = new URL(target).hostname;
  const method = request.method;
  const body = method === 'GET' || method === 'HEAD' ? undefined : await request.clone().arrayBuffer();
  const headers = new Headers();
  request.headers.forEach((v, k) => headers.set(k, v));
  // Achroma's AI server answers every message with "No response — try rephrasing that.", so the AI page's
  // chat goes to our own AI (the singlefile Worker's /~ai/chat, Workers AI), which answers in the same format.
  if (method === 'POST' && OUTSIDE_HOSTS.has(host) && new URL(target).pathname === '/api/ai/chat') {
    headers.set('x-achromatize', '1');
    const res = await fetch(self.registration.scope + '~ai/chat', { method, headers, body, credentials: 'omit', cache: 'no-store' });
    return rewrap(res, res.headers.get('x-achromatize-type'), res.headers.get('x-achromatize-s') === '1' && res.body ? res.body.pipeThrough(unscrambler()) : res.body);
  }
  if ((blockedUntil.get(host) || 0) < Date.now()) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const res = await fetch(target, { method, headers, body, mode: 'cors', credentials: 'omit', redirect: 'follow', signal: ctl.signal });
      clearTimeout(timer);
      return rewrap(res, null, res.body);
    } catch (e) {
      clearTimeout(timer);
      blockedUntil.set(host, Date.now() + 10 * 60 * 1000);
    }
  }
  const poll = OUTSIDE_HOSTS.has(host) && POLLS.find(p => p[0].test(new URL(target).pathname));
  const key = poll && method + ' ' + target + ' ' + (headers.get('authorization') || '');
  const saved = poll && pollAnswers.get(key);
  if (saved && saved.until > Date.now()) return savedAnswer(saved);
  if (relayRestUntil > Date.now()) return saved ? savedAnswer(saved) : new Response(null, { status: 503, statusText: 'Busy' });
  const res = await fetch(self.registration.scope + '~x/' + mirrorToken(target), { method, headers, body, credentials: 'omit', cache: 'no-store', redirect: 'follow' });
  if (res.status === 429) relayRestUntil = Date.now() + 60000;
  const scrambled = res.headers.get('x-achromatize-s') === '1';
  const out = rewrap(res, res.headers.get('x-achromatize-type'), scrambled && res.body ? res.body.pipeThrough(unscrambler()) : res.body);
  if (!poll || res.status === 429 || res.status >= 500) return out;
  // Kept for its time; an error (signed out: 401) for 5 minutes. Signing in changes the key, so it's asked again.
  const a = { status: out.status, statusText: out.statusText, headers: [...out.headers], body: out.status === 204 ? null : await out.arrayBuffer(), until: Date.now() + (res.ok ? poll[1] : Math.max(poll[1], 300000)) };
  if (pollAnswers.size > 200) pollAnswers.clear();
  pollAnswers.set(key, a);
  return savedAnswer(a);
}
// ===== end custom Wisp =====
const a={'keys':['BF6fDhSmgskX8+HaG+ZZosthRofJdcIJSG2Ac7ge1AzO06aKsqUtOzJ0KU4SCjtxif649gUJ68Mi7eIKwRrm/Ss='],'heads':{'fresh':['https://bikesense.org/ld/','https://raw.githubusercontent.com/achroma-ubg/svg/main/','https://raw.githack.com/achroma-ubg/svg/main/'],'https':['https://cdn.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://fastly.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://gcore.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://testingcf.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://originfastly.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://quantil.jsdelivr.net/gh/achroma-ubg/svg@latest/','https://cdn.jsdmirror.com/gh/achroma-ubg/svg@latest/','https://jsd.onmicrosoft.cn/gh/achroma-ubg/svg@latest/','https://jsd.liiiu.cn/gh/achroma-ubg/svg@latest/','https://jsdelivr.b-cdn.net/gh/achroma-ubg/svg@latest/','https://api.streetdirectory.sg/ld/']},'bases':{'https':['https://cdn.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://fastly.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://gcore.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://testingcf.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://originfastly.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://quantil.jsdelivr.net/gh/achroma-ubg/svg@{ref}/','https://cdn.jsdmirror.com/gh/achroma-ubg/svg@{ref}/','https://jsd.onmicrosoft.cn/gh/achroma-ubg/svg@{ref}/','https://jsd.liiiu.cn/gh/achroma-ubg/svg@{ref}/','https://jsdelivr.b-cdn.net/gh/achroma-ubg/svg@{ref}/','https://rawcdn.githack.com/achroma-ubg/svg/{ref}/','https://raw.githubusercontent.com/achroma-ubg/svg/{ref}/','https://bikesense.org/ld/','https://api.streetdirectory.sg/ld/']}};const b='ld-1';const c=0x6*0xe10*0x3e8;const d=0x3c*0x3e8;const e=0x5dc;const f=new URL(self['registration']['scope']);const g=self['location']['href']['split']('?')[0x0];const h=new TextEncoder();const i=new URL('~ld/state',f)['href'];const j=a9=>new URL('~ld/f/'+encodeURIComponent(a9),f)['href'];const k={'js':'text/javascript','mjs':'text/javascript','css':'text/css','html':'text/html;\x20charset=utf-8','svg':'image/svg+xml','json':'application/json','wasm':'application/wasm','woff2':'font/woff2','woff':'font/woff','ttf':'font/ttf','png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp','gif':'image/gif','avif':'image/avif','ico':'image/x-icon','mp4':'video/mp4','webm':'video/webm','mp3':'audio/mpeg','txt':'text/plain;\x20charset=utf-8'};const l=a9=>k[a9['slice'](a9['lastIndexOf']('.')+0x1)['toLowerCase']()]||'application/octet-stream';const n=a9=>{let aa='';for(const ab of new Uint8Array(a9))aa+=String['fromCharCode'](ab);return btoa(aa);};const o=a9=>Uint8Array['from'](atob(a9),aa=>aa['charCodeAt'](0x0));const p=async a9=>n(await crypto['subtle']['digest']('SHA-256',a9));async function q(a9,aa){let ab;try{ab=o(aa['trim']());}catch{return![];}for(const ac of a['keys']){try{const ad=await crypto['subtle']['importKey']('raw',o(ac),{'name':'ECDSA','namedCurve':'P-256'},![],['verify']);if(await crypto['subtle']['verify']({'name':'ECDSA','hash':'SHA-256'},ad,ab,h['encode'](a9)))return!![];}catch{}}return![];}function r(a9){const aa=JSON['parse'](a9);const ab=ac=>typeof ac==='string'&&ac['length']>0x0;if(!aa||typeof aa!=='object')throw new Error('not\x20a\x20manifest');if(!Number['isInteger'](aa['v']))throw new Error('no\x20format');if(aa['v']!==0x1)return{'v':aa['v']};if(!Number['isSafeInteger'](aa['seq'])||aa['seq']<=0x0)throw new Error('no\x20sequence');if(!ab(aa['ref'])||!ab(aa['sw'])||typeof aa['dir']!=='string')throw new Error('incomplete');if(!Array['isArray'](aa['docs'])||!aa['docs']['length']||!aa['docs']['every'](ab))throw new Error('no\x20documents');if(!Array['isArray'](aa['boot'])||!aa['boot']['every'](ab))throw new Error('no\x20boot\x20set');if(aa['warm']!==undefined&&!(Array['isArray'](aa['warm'])&&aa['warm']['every'](ab)))throw new Error('bad\x20warm\x20set');if(!aa['files']||typeof aa['files']!=='object')throw new Error('no\x20files');for(const ac of[aa['sw'],...aa['docs'],...aa['boot'],...aa['warm']||[]])if(!aa['files'][ac])throw new Error('unlisted\x20file\x20'+ac);for(const ad of Object['values'](aa['files']))if(!Array['isArray'](ad)||!ab(ad[0x0])||!Number['isInteger'](ad[0x1]))throw new Error('bad\x20file\x20entry');return aa;}async function t(a9){const {s:aa,m:ab}=JSON['parse'](a9);if(typeof aa!=='string'||typeof ab!=='string')throw new Error('not\x20an\x20envelope');if(!await q(ab,aa))throw new Error('bad\x20signature');return{'m':r(ab),'text':ab};}let u=[];let v={};let w=0x0;let x='';let y=new Map();let z=![];let A=null,B=![];const C=()=>caches['open'](b);function D(){B=!![];if(!z)return Promise['resolve']();A||=(async()=>{while(B){B=![];const a9=JSON['stringify']({'builds':u['map'](aa=>({'text':aa['text']})),'down':v,'checked':w,'entry':x,'clients':[...y]});await(await C())['put'](i,new Response(a9));}})()['finally'](()=>{A=null;});return A;}const E=(a9,aa)=>[...new Set([...a9||[],...aa||[]])];function F(a9){const aa=a9&&a9['src']||{};const ab=aa['heads']||{};const ac=aa['bases']||{};return{'fresh':E([MIRROR+'main/'],E(ab['fresh'],a['heads']['fresh'])),'heads':E(ab['https'],a['heads']['https']),'bases':E([MIRROR+'{ref}/'],E(ac['https'],a['bases']['https']))};}const G=a9=>{const aa=Date['now']();const ab=a9['filter'](ac=>!(aa-(v[ac]||-Infinity)<c));return ab['length']?ab:a9;};const H=a9=>{v[a9]=Date['now']();D()['catch'](()=>{});};const I=(a9,aa)=>{let ab;return Promise['race']([a9,new Promise((ac,ad)=>{ab=setTimeout(()=>ad(new Error('timeout')),aa);})])['finally'](()=>clearTimeout(ab));};function J(a9,aa,ab){return new Promise((ac,ad)=>{const ae=new Set();let af=0x0,ag=0x0,ah=![],ai;const aj=()=>{clearTimeout(ai);if(ah)return;if(af>=a9['length']){if(!ag)ad(new Error('no\x20source\x20left'));return;}const ak=a9[af++],al=new AbortController();ae['add'](al);ag++;ai=setTimeout(aj,ab);aa(ak,al['signal'])['then'](am=>{if(ah)return;ah=!![];clearTimeout(ai);for(const an of ae)if(an!==al)an['abort']();ac(am);},()=>{ae['delete'](al);ag--;if(!ah)aj();});};aj();});}async function K(a9,aa,ab,ac){for(const ad of['default','reload']){const ae=new AbortController();ac['addEventListener']('abort',()=>ae['abort'](),{'once':!![]});const af=setTimeout(()=>ae['abort'](),0x1f40);let ag;try{ag=await mfetch(aa,{'mode':'cors','credentials':'omit','cache':ad,'signal':ae['signal']});}catch(ai){if(!ac['aborted'])H(a9);throw ai;}finally{clearTimeout(af);}if(!ag['ok']){if(ag['status']>=0x1f4)H(a9);throw new Error('http\x20'+ag['status']);}const ah=new Uint8Array(await I(ag['arrayBuffer'](),0x1d4c0));if(await p(ah)===ab)return ah;}H(a9);throw new Error('wrong\x20bytes');}const L=new Map();async function M(a9,aa){const ab=a9['files'][aa];if(!ab)throw new Error('not\x20in\x20this\x20build:\x20'+aa);const ac=ab[0x0];const ad=G(F(a9)['bases']);try{return await J(ad,(af,ag)=>K(af,af['replace']('{ref}',a9['ref'])+a9['dir']+aa,ac,ag),e);}catch{}const ae=await fetch(new URL(a9['dir']+aa,f),{'cache':'no-store'});if(ae['ok']){const af=new Uint8Array(await ae['arrayBuffer']());if(await p(af)===ac)return af;}throw new Error('unreachable:\x20'+aa);}async function N(a9,aa){const ab=a9['files'][aa]&&a9['files'][aa][0x0];if(!ab)throw new Error('not\x20in\x20this\x20build:\x20'+aa);const ac=j(ab);const ad=await C();const ae=await ad['match'](ac);const af={'content-type':l(aa)};if(ae)return new Response(ae['body'],{'headers':af});let ag=L['get'](ab);if(!ag){ag=M(a9,aa)['finally'](()=>L['delete'](ab));L['set'](ab,ag);}const ah=await ag;ad['put'](ac,new Response(ah))['catch'](()=>{});return new Response(ah,{'headers':af});}async function O(a9,aa){const ab=new AbortController();const ac=setTimeout(()=>ab['abort'](),0x1770);try{const ad=await mfetch(a9+'m.json',{'cache':'no-store','mode':'cors','credentials':'omit','signal':ab['signal']});if(!ad['ok'])throw new Error('http\x20'+ad['status']);return await t(await I(ad['text'](),0x1770));}finally{clearTimeout(ac);}}async function P(){const a9=F(u[0x0]&&u[0x0]['m']);const aa=[a9['fresh'],a9['heads']['filter'](ab=>!a9['fresh']['includes'](ab))];for(const ab of aa){const ac=await Promise['all'](ab['map'](ae=>O(ae)['catch'](()=>null)));const ad=ac['filter'](Boolean)['sort']((ae,af)=>(af['m']['seq']||0x0)-(ae['m']['seq']||0x0))[0x0];if(ad)return ad;}try{const ae=await fetch(new URL('m.json',f),{'cache':'no-store'});if(ae['ok'])return await t(await ae['text']());}catch{}return null;}async function Q(a9,aa,ab){let ac=0x0;await Promise['all'](Array['from']({'length':Math['min'](aa,a9['length'])},async()=>{while(ac<a9['length'])await ab(a9[ac++]);}));}async function R(a9){const aa=await(await N(a9,a9['sw']))['text']();const ab={};self['addEventListener']=(ac,ad)=>{(ab[ac]||=[])['push'](ad);};try{new Function(aa)['call'](self);}finally{delete self['addEventListener'];}return ab;}let S=null;function T(a9){return S||=(async()=>{await X;w=Date['now']();const aa=await P();const ab=u[0x0]?u[0x0]['m']['seq']:0x0;const ac=!aa?'none':aa['m']['v']!==0x1?'format':aa['m']['seq']>ab?'ok':'old';if(ac!=='ok'){if(u[0x0])return![];throw new Error(ac==='format'?'outdated':'unreachable');}const {m:ad,text:ae}=aa;let af=0x0,ag=0x0;const ah=ad['boot']['reduce']((aj,ak)=>aj+ad['files'][ak][0x1],0x0);await Q(ad['boot'],0x4,async aj=>{await N(ad,aj);ag+=ad['files'][aj][0x1];a9&&a9({'done':++af,'total':ad['boot']['length'],'bytes':ag,'size':ah});});const ai=await R(ad);u=[{'m':ad,'text':ae,'handlers':ai},...u]['slice'](0x0,0x2);await D();W()['catch'](()=>{});U=null;return!![];})()['finally'](()=>{S=null;});}let U=null;function V(){const a9=u[0x0]&&u[0x0]['m'];if(!a9||!a9['warm']||!a9['warm']['length'])return Promise['resolve']();return U||=Q(a9['warm'],0x2,aa=>N(a9,aa)['then'](()=>{},()=>{}));}async function W(){const a9=new Set([i]);for(const ab of u)for(const ac of Object['values'](ab['m']['files']))a9['add'](j(ac[0x0]));const aa=await C();for(const ad of await aa['keys']())if(!a9['has'](ad['url']))await aa['delete'](ad);}const X=((async()=>{try{const a9=await(await C())['match'](i);if(!a9)return;const aa=await a9['json']();v=aa['down']||{};w=aa['checked']||0x0;x=aa['entry']||'';const ab=new Set((await self['clients']['matchAll']({'includeUncontrolled':!![]}))['map'](ac=>ac['id']));y=new Map((aa['clients']||[])['filter'](([ac])=>ab['has'](ac)));for(const ac of aa['builds']||[]){try{const ad=r(ac['text']);u['push']({'m':ad,'text':ac['text'],'handlers':await R(ad)});}catch{}}}catch{}finally{z=!![];if(B)D()['catch'](()=>{});}})());const Y=a9=>u['find'](aa=>aa['m']['seq']===y['get'](a9))||null;function Z(a9,aa){if(!a9||y['get'](a9)===aa)return;y['set'](a9,aa);D()['catch'](()=>{});}function a0(a9,aa){let ab=null;const ac={'type':'fetch','request':aa['request'],'clientId':aa['clientId'],'resultingClientId':aa['resultingClientId'],'replacesClientId':aa['replacesClientId'],'preloadResponse':aa['preloadResponse'],'handled':aa['handled'],'respondWith':ad=>{ab=Promise['resolve'](ad);},'waitUntil':ad=>{try{aa['waitUntil'](ad);}catch{}}};for(const ad of a9['handlers']['fetch']||[]){try{ad['call'](self,ac);}catch{}if(ab)return ab;}return null;}function a1(a9){const aa=Y(a9['clientId']);for(const ab of aa?[aa,...u['filter'](ac=>ac!==aa)]:u){const ac=a0(ab,a9);if(ac){Z(a9['resultingClientId'],ab['m']['seq']);return ac;}}return null;}function a2(a9,aa){const ab=Y(a9);return ab&&ab['m']['files'][aa]?ab:u['find'](ac=>ac['m']['files'][aa])||null;}const a3='(function(){var\x20s=navigator.serviceWorker;if(!s)return;var\x20r=s.register.bind(s);s.register=function(u,o){return\x20r(u,o).catch(function(e){return\x20s.getRegistration().then(function(g){if(g&&g.active)return\x20g;throw\x20e})})}})();';function a4(a9,aa){if(aa['m']['docs']['includes'](a9))return a9;if(a9===''||a9===x)return aa['m']['docs'][0x0];return null;}async function a5(a9,aa){const ab=u[0x0];let ac=await(await N(ab['m'],aa))['text']();Z(a9['resultingClientId'],ab['m']['seq']);const ad='window.__ACHROMA_LD__={sw:'+JSON['stringify'](g)+',seq:'+ab['m']['seq']+'};'+a3+CUSTOM_WISP;ac=stripAds(ac);const ae=aa['endsWith']('.svg')?'<script>/*<![CDATA[*/'+ad+'/*]]>*/</script>':'<script>'+ad+'</script>';a9['waitUntil'](Date['now']()-w>d?T()['then'](V,()=>{}):V());return new Response(ac['replace']('<head>',()=>'<head>'+ae),{'headers':{'content-type':l(aa),'cache-control':'no-store'}});}async function a6(a9,aa,ab){return withCustomWisp(await a6raw(a9,aa,ab),a9['request'],aa);}async function a6raw(a9,aa,ab){await X;const ac=a9['request'];if(aa!==null&&ac['mode']==='navigate'&&u[0x0]&&!ab['searchParams']['has']('ld')){const ae=a4(aa,u[0x0]);if(ae){try{return await a5(a9,ae);}catch{}}}const ad=a1(a9);if(ad)return ad;if(aa!==null&&ac['method']==='GET'){const af=a2(a9['clientId'],aa);if(af){try{return await N(af['m'],aa);}catch{return new Response(null,{'status':0x1f8});}}}return fetch(ac);}function a7(a9){if(a9['origin']!==f['origin']||!a9['pathname']['startsWith'](f['pathname']))return null;const aa=a9['pathname']['slice'](f['pathname']['length']);try{return decodeURIComponent(aa);}catch{return aa;}}self['addEventListener']('install',()=>self['skipWaiting']());self['addEventListener']('activate',a9=>a9['waitUntil'](self['clients']['claim']()));self['addEventListener']('fetch',a9=>{const aa=new URL(a9['request']['url']);if(aa.href.startsWith(self.registration.scope+'~i/')||aa.href===self.registration.scope+'~build')return;const em=engineMatch(aa);if(em){a9['respondWith'](engineMirror(a9['request'],em));return;}if(aa.href.startsWith(GAME_PREFIX)){const gt=gameTarget(aa);if(gt){a9['respondWith'](outside(gt,a9['request']));return;}}if(aa.protocol==='https:'&&outsideHost(aa.hostname)){a9['respondWith'](outside(aa.href,a9['request']));return;}const ab=a7(aa);if(ab===null){if(z){const ac=a1(a9);if(ac)a9['respondWith'](ac);}else{a9['respondWith'](a6(a9,null,aa));}return;}a9['respondWith'](a6(a9,ab,aa));});const a8=async(a9,aa)=>{for(const ab of await self['clients']['matchAll']({'type':'window'}))if(ab['id']!==a9)ab['postMessage'](aa);};self['addEventListener']('message',a9=>{const aa=a9['data'];if(aa&&aa['ld']==='prepare'){const ab=a9['source'];if(typeof aa['entry']==='string'&&aa['entry']!==x){x=aa['entry'];D()['catch'](()=>{});}a9['waitUntil'](T(ac=>ab['postMessage']({'ld':'progress',...ac}))['then'](ac=>{ab['postMessage']({'ld':'ready'});return ac?a8(ab['id'],{'ld':'update'}):null;},ac=>ab['postMessage']({'ld':'failed','why':String(ac&&ac['message']||ac)}))['then'](()=>V()));return;}if(aa&&aa['ld']==='reset'){a9['waitUntil'](caches['delete'](b)['then'](()=>{u=[];y=new Map();v={};}));return;}a9['waitUntil'](X['then'](()=>{const ac=Y(a9['source']&&a9['source']['id']);const ad={'type':'message','data':a9['data'],'ports':a9['ports'],'source':a9['source'],'origin':a9['origin'],'lastEventId':a9['lastEventId'],'waitUntil':ae=>{try{a9['waitUntil'](ae);}catch{}}};for(const ae of ac?[ac]:u)for(const af of ae['handlers']['message']||[]){try{af['call'](self,ad);}catch{}}}));});})());