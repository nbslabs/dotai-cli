/* UI Annotate toolbar: mark what should change on the page and send it to your coding agent's session.
   Comment pins an element, Area drags a box, Text edits words in place. Everything lives in a shadow root, so the
   page's styles don't reach it and it doesn't change the page (a Text edit is a preview, undone when sent). */
(function () {
  'use strict';
  if (window.__uiAnnotate) { window.__uiAnnotate.show(); return; }
  // a copy left by an earlier load of the extension (reloaded since): take its place
  document.querySelectorAll('ui-annotate').forEach(function (n) { n.remove(); });

  var H = window.UIAnnotateHints;
  var MAX = 100;

  // ---- state ------------------------------------------------------------------------------------------------------
  var anns = [];          // {id, n, tool, comment, edit, target, shot, el, area, origHtml}
  var nextN = 1;
  var tool = null;        // 'comment' | 'area' | 'text'
  var visible = true;
  var pop = null;         // the open popover: {ann, isNew, anchor}
  var editing = null;     // the in-place Text edit: {el, before, origHtml, ce, target, shot}
  var drag = null;        // the Area being dragged: {x0, y0, x1, y1}
  var hoverEl = null;
  var conn = { names: [], down: true, checked: false };
  var job = null;         // the batch sent: {id, state, summary, count, listening}
  var flash = null;       // a short message: {kind, text, until}
  var sending = false;
  var picking = false;
  var timers = [];

  // ---- the shadow root ------------------------------------------------------------------------------------------------
  var root = document.createElement('ui-annotate');
  root.setAttribute('style', 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;');
  var shadow = root.attachShadow({ mode: 'open' });

  var ICON = {
    comment: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6A.5.5 0 0 1 5 19.2V16a1 1 0 0 1-1-1z"/></svg>',
    area: '<svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/></svg>',
    text: '<svg viewBox="0 0 24 24"><path d="M5 6V4h14v2M12 4v16M9 20h6"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><path d="M12 8v5M12 16.5v.01M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
  };

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;}',
    '[hidden]{display:none!important}',
    'svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}',
    'button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;',
    '  font-size:13px;font-weight:500;line-height:1;white-space:nowrap;border-radius:9px;height:32px;padding:0 10px;}',
    'button:focus-visible{outline:2px solid #a5b4fc;outline-offset:1px}',
    'button[disabled]{opacity:.4;cursor:default}',

    /* the toolbar */
    '.bar{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);pointer-events:auto;display:flex;flex-direction:column;',
    '  gap:6px;padding:6px;background:#111827;color:#f3f4f6;border-radius:14px;max-width:min(760px,calc(100vw - 24px));',
    '  box-shadow:0 12px 32px rgba(0,0,0,.28),0 0 0 1px rgba(255,255,255,.07);font-size:13px;}',
    '.row{display:flex;align-items:center;gap:2px}',
    '.sep{width:1px;height:20px;background:rgba(255,255,255,.12);margin:0 6px;flex:none}',
    '.conn{display:inline-flex;align-items:center;gap:7px;padding:0 8px 0 6px;color:#9ca3af;font-size:12.5px;max-width:200px;',
    '  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.dot{width:8px;height:8px;border-radius:50%;background:#6b7280;flex:none}',
    '.conn.on{color:#e5e7eb}.conn.on .dot{background:#10b981;box-shadow:0 0 0 3px rgba(16,185,129,.2)}',
    '.tool{color:#d1d5db}.tool:hover{background:rgba(255,255,255,.08);color:#fff}',
    '.tool[aria-pressed="true"]{background:#4f46e5;color:#fff}',
    '.send{background:#4f46e5;color:#fff;font-weight:600;padding:0 10px 0 12px;margin-left:2px}',
    '.send:not([disabled]):hover{background:#4338ca}',
    '.count{min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:rgba(255,255,255,.22);font-size:11px;',
    '  display:inline-flex;align-items:center;justify-content:center}',
    '.icon{width:32px;padding:0;color:#9ca3af}.icon:not([disabled]):hover{background:rgba(255,255,255,.08);color:#fff}',
    '.icon.armed{color:#fca5a5;background:rgba(239,68,68,.14);width:auto;padding:0 10px;font-size:12px}',
    '.note{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;background:rgba(255,255,255,.06);',
    '  color:#e5e7eb;font-size:12.5px;line-height:1.4;width:0;min-width:100%}',
    '.note .msg{flex:1;min-width:0;overflow-wrap:anywhere}',
    '.note code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:rgba(255,255,255,.1);',
    '  padding:1px 5px;border-radius:4px;color:#fff}',
    '.note.error{background:rgba(239,68,68,.16);color:#fecaca}.note.done{background:rgba(16,185,129,.16);color:#d1fae5}',
    '.note.warn{background:rgba(245,158,11,.16);color:#fde68a}',
    '.note button{height:24px;padding:0 8px;font-size:12px;border-radius:6px;color:#e5e7eb;background:rgba(255,255,255,.1)}',
    '.note button:hover{background:rgba(255,255,255,.18)}',
    '.spin{width:12px;height:12px;border-radius:50%;border:2px solid rgba(255,255,255,.25);border-top-color:#a5b4fc;flex:none;',
    '  animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}',

    /* marks on the page */
    '.hl{position:fixed;border:2px solid #6366f1;background:rgba(99,102,241,.08);border-radius:3px;pointer-events:none}',
    '.hl.text{border-color:#10b981;background:rgba(16,185,129,.08)}',
    '.hl-label{position:absolute;left:-2px;bottom:100%;margin-bottom:4px;background:#4f46e5;color:#fff;font:500 11px/1.5 ui-monospace,Menlo,monospace;',
    '  padding:1px 6px;border-radius:4px;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}',
    '.hl.text .hl-label{background:#059669}',
    '.drag{position:fixed;border:2px dashed #6366f1;background:rgba(99,102,241,.1);border-radius:4px;pointer-events:none}',
    '.box{position:fixed;border:1.5px dashed rgba(99,102,241,.9);background:rgba(99,102,241,.04);border-radius:4px;pointer-events:none}',
    '.box.solid{border-style:solid;border-width:2px}',
    '.pin{position:fixed;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:#4f46e5;color:#fff;',
    '  font:700 12px/20px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center;border:2px solid #fff;',
    '  box-shadow:0 2px 8px rgba(0,0,0,.3);cursor:pointer;pointer-events:auto;user-select:none;transition:transform .1s}',
    '.pin:hover,.pin.open{transform:scale(1.15)}.pin.text{background:#059669}',

    /* the comment popover */
    '.pop{position:fixed;width:320px;pointer-events:auto;background:#fff;color:#111827;border-radius:12px;padding:12px;',
    '  box-shadow:0 16px 40px rgba(0,0,0,.2),0 0 0 1px rgba(17,24,39,.08);font-size:13px}',
    '.pop-head{display:flex;align-items:center;gap:8px;margin-bottom:8px;font-weight:600;color:#374151}',
    '.badge{width:20px;height:20px;border-radius:50%;background:#4f46e5;color:#fff;font-size:11px;font-weight:700;',
    '  display:inline-flex;align-items:center;justify-content:center}.badge.text{background:#059669}',
    '.pop-what{flex:1;min-width:0;font-weight:500;color:#6b7280;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.pop-edit{font-size:12.5px;color:#374151;background:#f3f4f6;border-radius:8px;padding:7px 9px;margin-bottom:8px;overflow-wrap:anywhere}',
    '.pop-edit s{color:#9ca3af}.pop-edit b{color:#047857;font-weight:600}',
    'textarea{display:block;width:100%;min-height:72px;max-height:240px;resize:vertical;border:1px solid #d1d5db;border-radius:8px;',
    '  padding:8px 10px;font-size:13px;line-height:1.45;color:#111827;background:#fff;outline:none}',
    'textarea:focus{border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.18)}',
    '.pop-foot{display:flex;align-items:center;gap:6px;margin-top:8px}',
    '.pop-foot .hint{flex:1;color:#9ca3af;font-size:11px}',
    '.pop button{height:30px;padding:0 12px;font-size:12.5px;border-radius:8px}',
    '.pop .save{background:#4f46e5;color:#fff;font-weight:600}.pop .save:hover{background:#4338ca}',
    '.pop .del{color:#dc2626}.pop .del:hover{background:#fef2f2}'
  ].join('\n');

  shadow.innerHTML =
    '<div class="layer"><div class="marks"></div><div class="hl" hidden><span class="hl-label"></span></div>' +
    '<div class="drag" hidden></div></div>' +
    '<div class="pop" hidden role="dialog" aria-label="Annotation">' +
    '  <div class="pop-head"><span class="badge"></span><span class="pop-title"></span><span class="pop-what"></span></div>' +
    '  <div class="pop-edit" hidden></div>' +
    '  <textarea rows="3"></textarea>' +
    '  <div class="pop-foot"><span class="hint">Enter to save · Esc to cancel</span>' +
    '    <button class="del" type="button">Delete</button><button class="save" type="button">Save</button></div>' +
    '</div>' +
    '<div class="bar" role="toolbar" aria-label="UI Annotate">' +
    '  <div class="note" hidden></div>' +
    '  <div class="row">' +
    '    <span class="conn"><i class="dot"></i><span class="conn-text">Connecting…</span></span>' +
    '    <span class="sep"></span>' +
    '    <button class="tool" data-tool="comment" type="button" aria-pressed="false" title="Comment on an element (C)">' + ICON.comment + '<span>Comment</span></button>' +
    '    <button class="tool" data-tool="area" type="button" aria-pressed="false" title="Comment on an area (A)">' + ICON.area + '<span>Area</span></button>' +
    '    <button class="tool" data-tool="text" type="button" aria-pressed="false" title="Edit text in place (T)">' + ICON.text + '<span>Text</span></button>' +
    '    <span class="sep"></span>' +
    '    <button class="send" type="button" disabled title="Send the changes to your agent session">Send to agent <span class="count">0</span></button>' +
    '    <button class="icon clear" type="button" disabled title="Remove all annotations">' + ICON.trash + '</button>' +
    '    <button class="icon close" type="button" title="Hide the toolbar (Alt+Shift+A); your annotations stay">' + ICON.close + '</button>' +
    '  </div>' +
    '</div>';

  try {
    var sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];       // a constructed sheet: not blocked by the page's CSP
  } catch (e) {
    var st = document.createElement('style');
    st.textContent = CSS;
    shadow.appendChild(st);
  }
  document.documentElement.appendChild(root);

  ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'input',
   'focusin', 'focusout', 'wheel'].forEach(function (t) { shadow.addEventListener(t, function (e) { e.stopPropagation(); }); });

  function $(sel) { return shadow.querySelector(sel); }
  var bar = $('.bar'), note = $('.note'), marks = $('.marks'), hl = $('.hl'), hlLabel = $('.hl-label'), dragBox = $('.drag');
  var popEl = $('.pop'), ta = $('textarea'), sendBtn = $('.send'), clearBtn = $('.clear');

  // the page's cursor while a tool is on
  var cursorSheet = null;
  function pageCursor(c) {
    var css = c ? 'html,html *{cursor:' + c + '!important}' : '';
    try {
      if (!cursorSheet) {
        cursorSheet = new CSSStyleSheet();
        document.adoptedStyleSheets = document.adoptedStyleSheets.concat([cursorSheet]);
      }
      cursorSheet.replaceSync(css);
    } catch (e) { document.documentElement.style.cursor = c || ''; }
  }

  // ---- talking to the service worker --------------------------------------------------------------------------------
  function alive() { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } }

  function msg(m) {
    return new Promise(function (res) {
      if (!alive()) { teardown(); return res({ ok: false, error: 'The extension was reloaded: click its icon again' }); }
      try {
        chrome.runtime.sendMessage(m, function (r) {
          var err = chrome.runtime.lastError;
          res(r || { ok: false, error: err ? err.message : 'no reply' });
        });
      } catch (e) { teardown(); res({ ok: false, error: 'The extension was reloaded: click its icon again' }); }
    });
  }

  function frames(n) {
    return new Promise(function (r) { (function f(i) { if (!i) return r(); requestAnimationFrame(function () { f(i - 1); }); })(n); });
  }

  // A screenshot without our UI: all of it hidden (a crop), or just the toolbar (the whole page, with its pins).
  async function shoot(rect) {
    if (rect) root.style.visibility = 'hidden';
    else { bar.style.visibility = 'hidden'; popEl.style.visibility = 'hidden'; hl.hidden = true; }
    await frames(2);
    var r = await msg({ type: 'capture', rect: rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h, vw: innerWidth } : null });
    root.style.visibility = ''; bar.style.visibility = ''; popEl.style.visibility = '';
    if (!r.ok && !flash) say('warn', 'No screenshot: click the UI Annotate icon on this tab first.', 5000);
    return r.ok ? r.shot : null;
  }

  // ---- rendering ----------------------------------------------------------------------------------------------------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function say(kind, text, ms) {
    flash = { kind: kind, text: text, until: ms ? Date.now() + ms : 0 };
    renderNote();
    if (ms) setTimeout(function () { if (flash && flash.until && Date.now() >= flash.until) { flash = null; renderNote(); } }, ms + 20);
  }

  var HINTS = {
    comment: 'Click the element you want changed.',
    area: 'Drag a box around the part of the page you want changed.',
    text: 'Click any text and type the new words. Enter keeps it.'
  };

  var lastNote = null, lastMarks = null;
  function renderNote() {
    var kind = '', html = '';
    if (job) {
      var n = plural(job.count || 0, 'change');
      if (job.state === 'done') {
        kind = 'done';
        html = ICON.check + '<span class="msg"><b>Done.</b> ' + esc(job.summary || 'The changes are made.') + '</span>' +
               '<button type="button" data-act="reload">Reload page</button><button type="button" data-act="dismiss">' + 'Dismiss</button>';
      } else if (job.state === 'failed') {
        kind = 'error';
        html = ICON.alert + '<span class="msg"><b>Not done.</b> ' + esc(job.summary || '') + '</span>' +
               '<button type="button" data-act="dismiss">Dismiss</button>';
      } else if (job.state === 'working') {
        var mins = job.since ? Math.floor((Date.now() - job.since) / 60000) : 0;
        html = '<i class="spin"></i><span class="msg">' + (job.progress ? '<b>' + esc(job.session || 'Agent') + ':</b> ' + esc(job.progress) + '…'
               : 'Making ' + n + '…') + (mins ? ' <span style="opacity:.6">' + mins + ' min</span>' : '') + '</span>';
      } else if (job.lost) {
        kind = 'warn';
        html = '<i class="spin"></i><span class="msg">Sent ' + n + '. The bridge stopped: run the <code>ui-annotate</code> skill to pick them up.</span>';
      } else if (!conn.names.length) {
        kind = 'warn';
        html = '<i class="spin"></i><span class="msg">Sent ' + n + '. Waiting for an agent: run the <code>ui-annotate</code> skill in Claude Code or Antigravity.</span>';
      } else {
        html = '<i class="spin"></i><span class="msg">Sent ' + n + ' to ' + esc(conn.names[0]) + '…</span>';
      }
    } else if (flash) {
      kind = flash.kind;
      html = (flash.kind === 'busy' ? '<i class="spin"></i>' : flash.kind === 'error' || flash.kind === 'warn' ? ICON.alert : '') +
             '<span class="msg">' + esc(flash.text) + '</span>' + (flash.kind === 'busy' ? '' : '<button type="button" data-act="unflash">OK</button>');
    } else if (tool) {
      html = '<span class="msg">' + HINTS[tool] + ' <span style="opacity:.6">Esc to stop.</span></span>';
    } else if (conn.checked && !conn.names.length) {
      html = '<span class="msg">To connect, run the <code>ui-annotate</code> skill in Claude Code (<code>/ui-annotate</code>) or Antigravity.</span>';
    }
    var key = kind + '|' + html;
    if (key === lastNote) return;
    lastNote = key;
    note.className = 'note' + (kind ? ' ' + kind : '');
    note.innerHTML = html;
    note.hidden = !html;
  }

  function renderBar() {
    shadow.querySelectorAll('.tool').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.tool === tool)); });
    var c = $('.conn');
    c.classList.toggle('on', conn.names.length > 0);
    $('.conn-text').textContent = conn.names.length ? conn.names[0] + (conn.names.length > 1 ? ' +' + (conn.names.length - 1) : '')
                                                    : conn.checked ? 'Not connected' : 'Connecting…';
    c.title = conn.names.length ? 'Your changes go to the agent session "' + conn.names[0] + '"'
                                : 'No agent session is listening. Run the ui-annotate skill in Claude Code or Antigravity.';
    $('.count').textContent = anns.length;
    sendBtn.disabled = !anns.length || sending;
    clearBtn.disabled = !anns.length || sending;
    if (!anns.length) disarmClear();
    renderNote();
  }

  function annRect(a) {
    if (a.area) return { x: a.area.x - scrollX, y: a.area.y - scrollY, w: a.area.w, h: a.area.h };
    var el = a.el && a.el.isConnected ? a.el : (a.el = H.find(a.target));
    if (!el) return a.lastRect || null;
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) return a.lastRect || null;
    return (a.lastRect = { x: r.left, y: r.top, w: r.width, h: r.height });
  }

  function renderMarks() {
    var html = '';
    anns.forEach(function (a) {
      var r = annRect(a);
      if (!r) return;
      var open = pop && pop.ann === a;
      if (a.area || open) {
        html += '<div class="box' + (open ? ' solid' : '') + '" style="left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;height:' + r.h + 'px"></div>';
      }
      // just off the top-left corner, so it doesn't hide the first letter
      var x = Math.max(14, Math.min(innerWidth - 14, r.x - 6)), y = Math.max(14, Math.min(innerHeight - 14, r.y - 6));
      html += '<div class="pin' + (a.tool === 'text' ? ' text' : '') + (open ? ' open' : '') + '" data-id="' + a.id + '" style="left:' + x +
              'px;top:' + y + 'px" title="' + esc(a.comment || (a.edit ? 'Text: ' + a.edit.after : '')) + '">' + a.n + '</div>';
    });
    if (pop && pop.isNew && pop.anchor) {
      var r = pop.anchor;
      html += '<div class="box solid" style="left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;height:' + r.h + 'px"></div>';
    }
    if (html !== lastMarks) { lastMarks = html; marks.innerHTML = html; }
  }

  var rafPending = false;
  function schedule() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      if (!visible) return;
      if (pop && pop.isNew && pop.anchorEl) pop.anchor = rectOf(pop.anchorEl);
      renderMarks();
      if (pop) placePop();
      if (hoverEl && !hl.hidden) showHl(hoverEl);
    });
  }

  function rectOf(el) { var r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }

  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    else if (el.classList.length) s += '.' + Array.prototype.slice.call(el.classList, 0, 2).join('.');
    var t = H.clip(el.innerText || el.value || el.getAttribute('aria-label') || '', 32);
    return t ? s + '  "' + t + '"' : s;
  }

  function showHl(el, cls) {
    var r = rectOf(el);
    hl.className = 'hl' + (cls || (tool === 'text' ? ' text' : ''));
    hl.style.cssText = 'left:' + (r.x - 2) + 'px;top:' + (r.y - 2) + 'px;width:' + (r.w + 4) + 'px;height:' + (r.h + 4) + 'px';
    hlLabel.textContent = label(el);
    hlLabel.style.top = r.y < 28 ? 'calc(100% + 4px)' : '';
    hlLabel.style.bottom = r.y < 28 ? 'auto' : '';
    hl.hidden = false;
  }

  // ---- the popover --------------------------------------------------------------------------------------------------
  var TITLES = { comment: 'Comment', area: 'Area', text: 'Text change' };

  function openPop(p) {
    pop = p;
    var a = p.ann;
    var badge = $('.badge');
    badge.textContent = a.n;
    badge.className = 'badge' + (a.tool === 'text' ? ' text' : '');
    $('.pop-title').textContent = TITLES[a.tool];
    $('.pop-what').textContent = a.area ? Math.round(a.area.w) + ' × ' + Math.round(a.area.h) : a.el ? label(a.el) : '';
    var ed = $('.pop-edit');
    if (a.edit) {
      ed.innerHTML = '<s>' + esc(H.clip(a.edit.before, 160)) + '</s> → <b>' + esc(H.clip(a.edit.after, 160)) + '</b>';
      ed.hidden = false;
    } else ed.hidden = true;
    ta.value = a.comment || '';
    ta.placeholder = a.tool === 'text' ? 'Anything else? (optional)' : a.tool === 'area' ? 'What should change here?' :
                     'What should change? e.g. "Make this the primary button"';
    $('.del').textContent = p.isNew ? 'Cancel' : 'Delete';
    $('.save').textContent = p.isNew ? 'Add' : 'Save';
    popEl.hidden = false;
    hl.hidden = true;
    placePop();
    renderMarks();
    setTimeout(function () { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
  }

  function placePop() {
    var r = pop.isNew ? pop.anchor : annRect(pop.ann);
    if (!r) r = { x: innerWidth / 2 - 160, y: innerHeight / 3, w: 0, h: 0 };
    var w = 320, h = popEl.offsetHeight || 180, gap = 10;
    var x = Math.max(8, Math.min(innerWidth - w - 8, r.x));
    var y = r.y + r.h + gap;
    if (y + h > innerHeight - 80) y = r.y - h - gap;           // above, when there is no room below (the toolbar is there)
    if (y < 8) y = Math.max(8, Math.min(innerHeight - h - 80, r.y + 16));
    popEl.style.left = x + 'px';
    popEl.style.top = y + 'px';
  }

  function closePop() {
    pop = null;
    popEl.hidden = true;
    renderMarks();
  }

  function savePop() {
    if (!pop) return;
    var a = pop.ann, text = ta.value.trim();
    if (!text && !a.edit) { ta.focus(); ta.style.borderColor = '#f87171'; setTimeout(function () { ta.style.borderColor = ''; }, 900); return; }
    a.comment = text;
    if (pop.isNew) { anns.push(a); renumber(); }
    closePop();
    renderBar();
  }

  function deletePop() {
    if (!pop) return;
    var a = pop.ann;
    if (!pop.isNew) removeAnn(a);
    else if (a.tool === 'text') revertText(a);
    closePop();
    renderBar();
  }

  function removeAnn(a) {
    anns = anns.filter(function (x) { return x !== a; });
    if (a.tool === 'text') revertText(a);
    renumber();
  }

  function renumber() {
    anns.forEach(function (a, i) { a.n = i + 1; a.id = 'A' + (i + 1); });
    nextN = anns.length + 1;
  }

  function newAnn(tool, fields) {
    if (anns.length >= MAX) { say('warn', 'That is ' + MAX + ' annotations: send these first.', 4000); return null; }
    return Object.assign({ id: 'A' + nextN, n: nextN, tool: tool, comment: '' }, fields);
  }

  popEl.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); savePop(); }
    else if (e.key === 'Escape') { e.preventDefault(); pop && pop.isNew ? deletePop() : closePop(); }
  });
  $('.save').addEventListener('click', savePop);
  $('.del').addEventListener('click', deletePop);

  // ---- the tools ----------------------------------------------------------------------------------------------------
  function setTool(t) {
    if (editing) commitText();
    if (pop && pop.isNew) deletePop();
    tool = tool === t ? null : t;
    hoverEl = null;
    hl.hidden = true;
    pageCursor(tool === 'text' ? 'text' : tool ? 'crosshair' : '');
    renderBar();
  }

  function ours(e) { return e.composedPath && e.composedPath().indexOf(root) >= 0; }

  // an icon's <path> means its <svg>
  function norm(el) { return el && el.ownerSVGElement ? el.ownerSVGElement : el; }

  function pickable(el) {
    return el && el.nodeType === 1 && el !== document.documentElement && el !== document.body && el !== root;
  }

  // The element holding the words under the pointer (it has text of its own), for the Text tool.
  function textEl(el) {
    for (var i = 0; el && i < 5; i++, el = el.parentElement) {
      if (!pickable(el) || /^(INPUT|TEXTAREA|SELECT|OPTION|SCRIPT|STYLE|svg|IMG)$/i.test(el.tagName)) return null;
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && c.nodeValue.trim()) return el;
    }
    return null;
  }

  // The component that rendered el, from the page's own JavaScript world (see sw.js mainProbe). null: none found.
  async function probe(el) {
    if (el) el.setAttribute('data-ui-annotate-probe', '');
    var r = await msg({ type: 'probe' });
    if (el) el.removeAttribute('data-ui-annotate-probe');
    return r.ok ? r.info : null;
  }

  async function withComponent(target, el) {
    var info = await probe(el);
    if (info && info.component) target.component = { name: info.component, source: info.source, chain: info.chain };
    return target;
  }

  async function pickElement(el) {
    picking = true;
    var target = await withComponent(H.describe(el, false), el);
    var r = rectOf(el);
    hl.hidden = true;
    var shot = await shoot(r);
    picking = false;
    var a = newAnn('comment', { target: target, shot: shot, el: el });
    if (a) openPop({ ann: a, isNew: true, anchor: rectOf(el), anchorEl: el });
  }

  async function pickArea(r) {
    picking = true;
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    root.style.display = 'none';
    var el = document.elementFromPoint(cx, cy);
    root.style.display = '';
    // the smallest element that holds the whole box
    while (el && el.parentElement && el !== document.body) {
      var b = el.getBoundingClientRect();
      if (b.left <= r.x + 2 && b.top <= r.y + 2 && b.right >= r.x + r.w - 2 && b.bottom >= r.y + r.h - 2) break;
      el = el.parentElement;
    }
    var found = inside(r);
    // a box drawn a little bigger than a table or a panel means that table or panel, not what holds it
    if (found.biggest && (!pickable(el) || areaOf(el.getBoundingClientRect()) > 2 * r.w * r.h) &&
        areaOf(found.biggest.getBoundingClientRect()) > 0.5 * r.w * r.h) el = found.biggest;
    var target = el && pickable(el) ? await withComponent(H.describe(el, false), el) : {};
    target.area = [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)];
    target.inside = found.items;
    var shot = await shoot(r);
    picking = false;
    var a = newAnn('area', { target: target, shot: shot, area: { x: r.x + scrollX, y: r.y + scrollY, w: r.w, h: r.h } });
    if (a) openPop({ ann: a, isNew: true, anchor: r });
  }

  function areaOf(b) { return b.width * b.height; }

  // What the person boxed: the visible elements with words or a control of their own inside the box (items), and
  // the biggest element inside it.
  function inside(r) {
    var out = [], biggest = null, best = 0, all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === root || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      var b = el.getBoundingClientRect();
      if (!b.width || b.left < r.x - 2 || b.top < r.y - 2 || b.right > r.x + r.w + 2 || b.bottom > r.y + r.h + 2) continue;
      if (areaOf(b) > best) { best = areaOf(b); biggest = el; }
      if (out.length >= 15) continue;
      var own = /^(INPUT|SELECT|TEXTAREA|BUTTON|IMG)$/.test(el.tagName);
      if (!own) for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && c.nodeValue.trim()) { own = true; break; }
      if (own) out.push({ tag: el.tagName.toLowerCase(), text: H.textOf(el, false).slice(0, 80), selector: H.selectorOf(el) });
    }
    return { items: out, biggest: biggest };
  }

  async function startText(el) {
    var old = anns.filter(function (a) { return a.tool === 'text' && a.el === el; })[0];
    var target = old ? old.target : await withComponent(H.describe(el, false), el);
    var before = old ? old.edit.before : H.clip(el.innerText, 4000);
    picking = true;
    var shot = old ? old.shot : await shoot(rectOf(el));
    picking = false;
    editing = { el: el, before: before, origHtml: old ? old.origHtml : el.innerHTML, ce: el.getAttribute('contenteditable'),
                target: target, shot: shot, ann: old };
    el.setAttribute('contenteditable', 'plaintext-only');
    if (el.contentEditable !== 'plaintext-only') el.setAttribute('contenteditable', 'true');
    el.addEventListener('keydown', textKeys, true);
    el.addEventListener('blur', commitText, true);
    el.focus();
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    showHl(el, ' text');
    hlLabel.textContent = 'Type the new text · Enter to keep · Esc to undo';
  }

  function textKeys(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); commitText(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancelText(); }
    else e.stopPropagation();          // the page's own shortcuts stay out of it
  }

  function stopEditing() {
    var ed = editing;
    editing = null;
    ed.el.removeEventListener('keydown', textKeys, true);
    ed.el.removeEventListener('blur', commitText, true);
    if (ed.ce == null) ed.el.removeAttribute('contenteditable'); else ed.el.setAttribute('contenteditable', ed.ce);
    hl.hidden = true;
    return ed;
  }

  function commitText() {
    if (!editing) return;
    var ed = stopEditing();
    var after = H.clip(ed.el.innerText, 4000);
    if (ed.ann) {
      if (after === ed.before) removeAnn(ed.ann); else ed.ann.edit.after = after;
    } else if (after !== ed.before) {
      var a = newAnn('text', { target: ed.target, shot: ed.shot, el: ed.el, origHtml: ed.origHtml, edit: { before: ed.before, after: after } });
      if (a) { anns.push(a); renumber(); } else ed.el.innerHTML = ed.origHtml;
    }
    renderBar();
    renderMarks();
  }

  function cancelText() {
    if (!editing) return;
    var ed = stopEditing();
    if (ed.ann) ed.el.textContent = ed.ann.edit.after; else ed.el.innerHTML = ed.origHtml;
    renderMarks();
  }

  function revertText(a) {
    if (a.el && a.el.isConnected && a.origHtml != null) a.el.innerHTML = a.origHtml;
  }

  // ---- page events (capture phase, so the page doesn't act on clicks meant for a tool) -----------------------------
  function block(e) { e.preventDefault(); e.stopImmediatePropagation(); }

  function onMove(e) {
    if (!alive()) return teardown();
    if (!visible || !tool || ours(e)) { if (!drag && !editing) { hoverEl = null; hl.hidden = true; } return; }
    if (drag) {
      drag.x1 = e.clientX; drag.y1 = e.clientY;
      var r = dragRect();
      dragBox.style.cssText = 'left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;height:' + r.h + 'px';
      dragBox.hidden = false;
      return;
    }
    if (pop || editing || tool === 'area') return;
    var el = tool === 'text' ? textEl(e.target) : (pickable(norm(e.target)) ? norm(e.target) : null);
    hoverEl = el;
    if (el) showHl(el); else hl.hidden = true;
  }

  function dragRect() {
    return { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
  }

  function inEdit(e) { return editing && editing.el.contains(e.target); }

  function onDown(e) {
    if (!visible || ours(e)) return;
    if (inEdit(e)) { e.stopImmediatePropagation(); return; }
    if (!tool) { if (pop && !pop.isNew) closePop(); return; }
    block(e);
    if (e.button !== 0) return;
    if (pop) { ta.focus(); return; }
    if (editing) { commitText(); return; }
    if (tool === 'area' && !picking) drag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
  }

  function onUp(e) {
    if (!visible || ours(e)) return;
    if (inEdit(e)) { e.stopImmediatePropagation(); return; }
    if (!tool) return;
    block(e);
    if (drag) {
      var r = dragRect();
      drag = null;
      dragBox.hidden = true;
      if (r.w >= 8 && r.h >= 8) pickArea(r);
    }
  }

  function onClick(e) {
    if (!visible || ours(e)) return;
    if (inEdit(e)) { block(e); return; }             // no link or submit while you type in it
    if (!tool) return;
    block(e);
    if (pop || editing || picking || e.button !== 0) return;
    var t = norm(e.target);
    if (tool === 'comment' && pickable(t)) pickElement(t);
    else if (tool === 'text') { var el = textEl(e.target); if (el) startText(el); }
  }

  function onKey(e) {
    if (!visible || !alive()) return;
    if (e.key === 'Escape') {
      if (pop) { e.preventDefault(); pop.isNew ? deletePop() : closePop(); }
      else if (drag) { drag = null; dragBox.hidden = true; }
      else if (tool) { e.preventDefault(); setTool(tool); }
      return;
    }
    if (pop || editing || e.metaKey || e.ctrlKey || e.altKey || ours(e)) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var k = { c: 'comment', a: 'area', t: 'text' }[e.key.toLowerCase()];
    if (k) { e.preventDefault(); e.stopImmediatePropagation(); setTool(k); }
  }

  // pointer events: kept from the page, not cancelled (that would cancel the mousedown/mouseup that follow)
  function hush(e) { if (visible && !ours(e) && (tool || inEdit(e))) e.stopImmediatePropagation(); }
  var LISTEN = [['mousemove', onMove], ['mousedown', onDown], ['pointerdown', hush], ['pointerup', hush],
    ['mouseup', onUp], ['click', onClick], ['dblclick', function (e) { if (visible && tool && !ours(e) && !inEdit(e)) block(e); }],
    ['auxclick', function (e) { if (visible && tool && !ours(e)) block(e); }], ['keydown', onKey]];
  LISTEN.forEach(function (l) { window.addEventListener(l[0], l[1], true); });
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);
  timers.push(setInterval(function () { if (visible && anns.length) schedule(); }, 700));   // the page's own layout changes

  // ---- the toolbar's buttons ----------------------------------------------------------------------------------------
  bar.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (!b) return;
    if (b.dataset.tool) return setTool(b.dataset.tool);
    if (b.classList.contains('send')) return send();
    if (b.classList.contains('clear')) return clearClicked();
    if (b.classList.contains('close')) return hide();
    var act = b.dataset.act;
    if (act === 'reload') { msg({ type: 'forget' }); location.reload(); }
    if (act === 'dismiss') { job = null; msg({ type: 'forget' }); renderNote(); }
    if (act === 'unflash') { flash = null; renderNote(); }
  });
  marks.addEventListener('click', function (e) {
    var id = e.target.dataset && e.target.dataset.id;
    var a = anns.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    if (editing) commitText();
    if (pop && pop.isNew) deletePop();
    pop && pop.ann === a ? closePop() : openPop({ ann: a, isNew: false });
  });

  var clearArmed = null;
  function clearClicked() {
    if (clearArmed) { disarmClear(); clearAll(true); renderBar(); return; }
    clearBtn.classList.add('armed');
    clearBtn.textContent = 'Remove ' + anns.length + '?';
    clearArmed = setTimeout(disarmClear, 3000);
  }
  function disarmClear() {
    if (!clearArmed) return;
    clearTimeout(clearArmed);
    clearArmed = null;
    clearBtn.classList.remove('armed');
    clearBtn.innerHTML = ICON.trash;
  }

  function clearAll(revert) {
    if (editing) cancelText();
    if (pop) closePop();
    if (revert) anns.forEach(function (a) { if (a.tool === 'text') revertText(a); });
    anns = [];
    nextN = 1;
    renderMarks();
  }

  // ---- send ---------------------------------------------------------------------------------------------------------
  async function send() {
    if (!anns.length || sending) return;
    if (editing) commitText();
    if (pop) { if (pop.isNew) deletePop(); else closePop(); }
    if (tool) setTool(tool);
    sending = true;
    say('busy', 'Sending ' + plural(anns.length, 'change') + '…');
    renderBar();
    var pageShot = await shoot(null);
    var shots = {};
    anns.forEach(function (a) { if (a.shot) shots[a.id] = a.shot; });
    var page = H.pageInfo(false);
    var seen = await probe(null);
    if (seen && seen.framework && !page.app.framework) { page.app.framework = seen.framework; page.app.kind = seen.framework.split(' ')[0].toLowerCase(); }
    var body = {
      page: page,
      annotations: anns.map(function (a) {
        return { id: a.id, tool: a.tool, comment: a.comment || '', edit: a.edit || null, target: a.target || {} };
      }),
      shots: shots, pageShot: pageShot
    };
    var r = await msg({ type: 'send', body: body });
    sending = false;
    flash = null;
    if (!r.ok) { say('error', r.error || 'Not sent.'); renderBar(); return; }
    var count = anns.length;
    clearAll(true);                          // the Text previews go: the real change comes from the agent
    job = { id: r.id, state: 'queued', count: count };
    conn.names = (r.listening || []).length ? r.listening : conn.names;
    renderBar();
    pollJob();
  }

  var jobTimer = null;
  async function pollJob() {
    clearTimeout(jobTimer);
    if (!job || !visible || job.state === 'done' || job.state === 'failed') return;
    var r = await msg({ type: 'batch', id: job.id });
    if (!job) return;
    if (r.ok) {
      job.since = Date.parse(r.created) || job.since || Date.now();      // when it was sent
      job.state = r.state; job.summary = r.summary; job.progress = r.progress; job.session = r.session; job.count = r.count || job.count; job.lost = false;
    }
    else if (r.down) job.lost = true;
    else if (/no such batch/.test(r.error || '')) { job = null; msg({ type: 'forget' }); }
    renderNote();
    jobTimer = setTimeout(pollJob, 2000);
  }

  // ---- the connection -----------------------------------------------------------------------------------------------
  var connTimer = null;
  async function pollConn() {
    clearTimeout(connTimer);
    if (!visible) return;
    var r = await msg({ type: 'status' });
    conn.checked = true;
    conn.down = !r.ok;
    conn.names = r.ok ? (r.listening || []).map(function (s) { return s.name; }) : [];
    if (!job && r.lastBatch && Date.now() - r.lastBatch.at < 6 * 3600 * 1000 && r.ok) {
      job = { id: r.lastBatch.id, state: 'queued', count: 0 };
      pollJob();
    }
    renderBar();
    connTimer = setTimeout(pollConn, 3000);
  }

  // ---- show, hide, teardown -----------------------------------------------------------------------------------------
  function show() {
    visible = true;
    root.style.display = '';
    renderBar();
    renderMarks();
    pollConn();
    if (job) pollJob();
  }

  function hide() {
    if (editing) commitText();
    if (pop) { if (pop.isNew) deletePop(); else closePop(); }
    if (tool) setTool(tool);
    visible = false;
    root.style.display = 'none';
    clearTimeout(connTimer);
    clearTimeout(jobTimer);
  }

  function teardown() {
    LISTEN.forEach(function (l) { window.removeEventListener(l[0], l[1], true); });
    window.removeEventListener('scroll', schedule, true);
    window.removeEventListener('resize', schedule);
    timers.forEach(clearInterval);
    clearTimeout(connTimer);
    clearTimeout(jobTimer);
    pageCursor('');
    root.remove();
    window.__uiAnnotate = null;
  }

  chrome.runtime.onMessage.addListener(function (m, sender, reply) {
    if (m && m.type === 'toggle') { visible ? hide() : show(); reply({ ok: true }); }
  });

  window.__uiAnnotate = { show: show, hide: hide };
  show();
})();
