/* UI Annotate service worker. Clicking the toolbar icon shows or hides the annotate toolbar on the page. The worker
   also takes the screenshots and talks to the local bridge (127.0.0.1:4519), which hands each batch to your coding
   agent's session. */
'use strict';

var BRIDGE = 'http://127.0.0.1:4519';
var FILES = ['content/hints.js', 'content/overlay.js'];
var TITLE = 'UI Annotate: mark changes on this page';

// Hosts the toolbar never opens on: the bridge's config "deny" list (production sites, for example), cached.
var denyCache = { at: 0, list: [] };
async function denyList() {
  if (Date.now() - denyCache.at < 30000) return denyCache.list;
  var st = await bridge('/status');
  if (st.ok) denyCache = { at: Date.now(), list: st.deny || [] };
  return denyCache.list;
}

function hostMatches(host, pattern) {
  pattern = String(pattern || '').toLowerCase().trim();
  if (!pattern) return false;
  if (pattern.indexOf('*.') === 0) { var base = pattern.slice(2); return host === base || host.endsWith('.' + base); }
  return host === pattern;
}

async function denied(url) {
  var u;
  try { u = new URL(url); } catch (e) { return 'UI Annotate works on web pages only'; }
  if (!/^https?:$/.test(u.protocol)) return 'UI Annotate works on web pages only';
  var host = u.hostname.toLowerCase();
  var hit = (await denyList()).filter(function (p) { return hostMatches(host, p); })[0];
  return hit ? 'UI Annotate is off on ' + hit + ' (your deny list)' : null;
}

function flag(tabId, text, title) {
  chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: '#b42318' });
  chrome.action.setBadgeText({ tabId: tabId, text: text });
  chrome.action.setTitle({ tabId: tabId, title: title });
  setTimeout(function () {
    chrome.action.setBadgeText({ tabId: tabId, text: '' }).catch(function () {});
    chrome.action.setTitle({ tabId: tabId, title: TITLE }).catch(function () {});
  }, 4000);
}

// Show the toolbar, or toggle it if it is already on the page.
async function toggle(tab) {
  var why = await denied(tab.url || '');
  if (why) return flag(tab.id, 'off', why);
  try {
    var r = await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
    if (r && r.ok) return;
  } catch (e) { /* not injected yet */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES });
  } catch (e) {
    flag(tab.id, '!', 'UI Annotate cannot run on this page: ' + (e && e.message));
  }
}
self.toggle = toggle;
chrome.action.onClicked.addListener(toggle);

// ---- screenshots ----------------------------------------------------------------------------------------------------

function toBase64(buf) {
  var bytes = new Uint8Array(buf), s = '', CH = 0x8000;
  for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

var lastCapture = 0;
// The visible tab, or the part of it in rect ({x, y, w, h} in CSS pixels, with some margin).
async function capture(tab, rect) {
  var wait = 550 - (Date.now() - lastCapture);          // Chrome allows about two captures a second
  if (wait > 0) await new Promise(function (r) { setTimeout(r, wait); });
  lastCapture = Date.now();
  var url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  if (!rect) return url;
  var img = await createImageBitmap(await (await fetch(url)).blob());
  var k = img.width / Math.max(1, rect.vw || img.width), pad = 24;
  var x = Math.max(0, Math.floor((rect.x - pad) * k)), y = Math.max(0, Math.floor((rect.y - pad) * k));
  var w = Math.min(img.width - x, Math.ceil((rect.w + 2 * pad) * k));
  var h = Math.min(img.height - y, Math.ceil((rect.h + 2 * pad) * k));
  if (w < 2 || h < 2) return null;
  var c = new OffscreenCanvas(w, h);
  c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
  return 'data:image/png;base64,' + toBase64(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

// ---- the bridge -----------------------------------------------------------------------------------------------------

var NOT_CONNECTED = 'No agent session: run the ui-annotate skill in Claude Code or Antigravity';

async function bridge(path, body) {
  var res;
  try {
    res = await fetch(BRIDGE + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
                                          : { cache: 'no-store' });
  } catch (e) {
    return { ok: false, down: true, error: NOT_CONNECTED };
  }
  var data = await res.json().catch(function () { return {}; });
  if (!res.ok || data.ok === false) return { ok: false, error: data.error || ('the bridge said ' + res.status) };
  if (data.protocol && data.protocol !== 1) return { ok: false, down: true, error: 'Another bridge version is running: run the ui-annotate skill again' };
  return data;
}

// Runs in the page: the framework, and the component that rendered the element marked data-ui-annotate-probe.
function mainProbe() {
  var out = { framework: null, component: null, source: null, chain: [] };
  if (window.__NEXT_DATA__) out.framework = 'Next.js';
  else if (window.__NUXT__) out.framework = 'Nuxt';
  else if (window.ng || document.querySelector('[ng-version]')) out.framework = 'Angular';
  var el = document.querySelector('[data-ui-annotate-probe]');
  var nodes = el ? [el] : Array.prototype.slice.call(document.querySelectorAll('body *'), 0, 300);
  for (var i = 0; i < nodes.length; i++) {
    for (var node = nodes[i], d = 0; node && d < (el ? 15 : 1); node = node.parentElement, d++) {
      var keys = Object.keys(node);
      var key = keys.filter(function (k) { return /^__react(Fiber|InternalInstance|Container)\$/.test(k); })[0];
      if (key) {
        out.framework = out.framework || 'React';
        if (!el) return out;
        for (var f = node[key], n = 0; f && n < 80 && out.chain.length < 4; f = f.return, n++) {
          var t = f.type;
          if (!t || typeof t === 'string') continue;
          var fn = typeof t === 'function' ? t : (t.render || t.type);
          var name = t.displayName || (fn && (fn.displayName || fn.name));
          if (!name || name.length < 2 || out.chain.indexOf(name) >= 0) continue;
          out.chain.push(name);
          if (!out.component) {
            out.component = name;
            var ds = f._debugSource;
            if (ds) out.source = ds.fileName + ':' + ds.lineNumber;
          }
        }
        return out;
      }
      var vue = node.__vueParentComponent || node.__vue__;
      if (vue) {
        out.framework = out.framework || 'Vue';
        if (!el) return out;
        for (var c = vue, m = 0; c && m < 20 && out.chain.length < 4; c = c.parent || c.$parent, m++) {
          var opt = c.type || c.$options || {};
          var nm = opt.name || opt.__name;
          if (nm && out.chain.indexOf(nm) < 0) {
            out.chain.push(nm);
            if (!out.component) { out.component = nm; out.source = opt.__file || null; }
          }
        }
        return out;
      }
    }
  }
  return out;
}

chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  (async function () {
    switch (msg && msg.type) {
      case 'capture':
        if (!sender.tab) return { ok: false, error: 'not from a tab' };
        try { return { ok: true, shot: await capture(sender.tab, msg.rect) }; } catch (e) {
          return { ok: false, error: 'no screenshot (' + (e && e.message) + ')' };
        }
      case 'status': {
        var st = await bridge('/status');
        if (st.ok) denyCache = { at: Date.now(), list: st.deny || [] };
        var last = (await chrome.storage.local.get('lastBatch')).lastBatch || null;
        return Object.assign(st, { lastBatch: last });
      }
      case 'send': {
        var r = await bridge('/send', msg.body);
        if (r.ok) await chrome.storage.local.set({ lastBatch: { id: r.id, url: msg.body.page && msg.body.page.url, at: Date.now() } });
        return r;
      }
      case 'probe': {
        // the page's own JavaScript world: React and Vue keep their component on the DOM node there, out of a
        // content script's sight
        if (!sender.tab) return { ok: false };
        try {
          var res = await chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] },
                                                           world: 'MAIN', func: mainProbe });
          return { ok: true, info: res && res[0] && res[0].result };
        } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      }
      case 'batch':
        return bridge('/batches/' + encodeURIComponent(msg.id));
      case 'forget':
        await chrome.storage.local.remove('lastBatch');
        return { ok: true };
      default:
        return { ok: false, error: 'unknown message' };
    }
  })().then(reply, function (e) { reply({ ok: false, error: String(e && e.message || e) }); });
  return true;
});
