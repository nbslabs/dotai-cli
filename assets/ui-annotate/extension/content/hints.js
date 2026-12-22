/* UI Annotate: what an annotated element tells the agent about where its code is (selector, text, form, React
   component, CSS rules). Pure reads of the page; nothing here changes it. */
(function () {
  'use strict';
  if (window.UIAnnotateHints) return;
  var MASK = '•••';

  function cssEscape(s) { return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/[^A-Za-z0-9_-]/g, '\\$&'); }
  function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function unique(sel) { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } }
  // Ids that look generated (React useId, numbers) don't survive a reload.
  function stableId(id) { return id && !/^:|^\d|[0-9]{4,}|^(react|mui|rc)-/.test(id); }

  function testidOf(el) {
    return el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-qa') || null;
  }

  // A short CSS selector that matches only this element.
  function selectorOf(el) {
    if (el.id && stableId(el.id) && unique('#' + cssEscape(el.id))) return '#' + cssEscape(el.id);
    var parts = [], node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      var part = node.tagName.toLowerCase();
      var tid = testidOf(node);
      if (node.id && stableId(node.id)) { parts.unshift('#' + cssEscape(node.id)); break; }
      if (tid) part += '[data-testid="' + String(tid).replace(/"/g, '\\"') + '"]';
      else if (node.getAttribute('name')) part += '[name="' + node.getAttribute('name').replace(/"/g, '\\"') + '"]';
      else if (node.tagName === 'LABEL' && node.getAttribute('for')) part += '[for="' + node.getAttribute('for').replace(/"/g, '\\"') + '"]';
      else {
        var parent = node.parentElement;
        if (parent) {
          var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === node.tagName; });
          if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
        }
      }
      parts.unshift(part);
      var sel = parts.join(' > ');
      if (unique(sel)) return sel;
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  function xpathOf(el) {
    var parts = [];
    for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
      var i = 1;
      for (var s = node.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === node.tagName) i++;
      parts.unshift(node.tagName.toLowerCase() + '[' + i + ']');
    }
    return '/' + parts.join('/');
  }

  // Page h1, the nearest heading before the element, and its fieldset legend.
  function headingPath(el) {
    var out = [];
    var h1 = document.querySelector('h1');
    if (h1) out.push(clip(h1.textContent, 80));
    var heads = document.querySelectorAll('h1, h2, h3, h4, .breadcrumb li:last-child');
    var nearest = null;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i] === el || heads[i].contains(el)) continue;
      if (heads[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) nearest = heads[i]; else break;
    }
    if (nearest) out.push(clip(nearest.textContent, 80));
    var fs = el.closest('fieldset');
    var legend = fs && fs.querySelector('legend');
    if (legend) out.push(clip(legend.textContent, 80));
    return out.filter(function (t, i) { return t && out.indexOf(t) === i; });
  }

  // A copy of the element with input values and table-cell text masked (when the page is masked).
  function maskedClone(el) {
    var clone = el.cloneNode(true);
    var all = [clone].concat(Array.prototype.slice.call(clone.querySelectorAll('*')));
    all.forEach(function (n) {
      if (n.tagName === 'INPUT' || n.tagName === 'OPTION') { if (n.hasAttribute('value')) n.setAttribute('value', MASK); }
      if (n.tagName === 'TEXTAREA') n.textContent = MASK;
      if (n.tagName === 'TD' || n.tagName === 'TH') n.textContent = MASK;
    });
    return clone;
  }

  // outerHTML, at most 2000 characters.
  function htmlOf(el, masked) {
    var c = masked ? maskedClone(el) : el.cloneNode(true);
    // A password's value never leaves the page (React mirrors a controlled input's value into the attribute).
    [c].concat(Array.prototype.slice.call(c.querySelectorAll ? c.querySelectorAll('input') : [])).forEach(function (n) {
      if (n.tagName === 'INPUT' && (n.getAttribute('type') || '').toLowerCase() === 'password' && n.hasAttribute('value')) n.setAttribute('value', MASK);
    });
    var s = c.outerHTML || '';
    return s.length > 2000 ? s.slice(0, 1999) + '…' : s;
  }

  var STYLE_KEYS = ['display', 'position', 'font-family', 'font-size', 'font-weight', 'color', 'background-color',
    'margin', 'padding', 'border', 'width', 'height', 'text-align', 'gap', 'flex-direction', 'justify-content', 'align-items'];
  function stylesOf(el) {
    var cs = getComputedStyle(el), out = {};
    STYLE_KEYS.forEach(function (k) { var v = cs.getPropertyValue(k); if (v) out[k] = v; });
    return out;
  }

  // Same-origin style rules that match the element (cross-origin sheets throw: skipped).
  function cssRulesOf(el) {
    var out = [];
    function walk(rules, sheet) {
      for (var i = 0; i < rules.length && out.length < 15; i++) {
        var r = rules[i];
        if (r.selectorText) {
          try { if (el.matches(r.selectorText)) out.push({ sheet: sheet, selector: r.selectorText }); } catch (e) { /* bad selector */ }
        } else if (r.cssRules) walk(r.cssRules, sheet);
      }
    }
    for (var i = 0; i < document.styleSheets.length; i++) {
      var sh = document.styleSheets[i], name;
      try { name = sh.href ? new URL(sh.href).pathname : 'inline <style>'; walk(sh.cssRules, name); } catch (e) { /* cross-origin */ }
    }
    return out;
  }

  function rectOf(el) {
    var r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  }

  function textOf(el, masked) {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      if (masked || (el.type || '').toLowerCase() === 'password') return MASK;
      return clip(el.value || el.getAttribute('placeholder') || '', 200);
    }
    if (masked && (el.querySelector('td, th, input, textarea, option') || /^(TD|TH)$/.test(el.tagName))) return clip(maskedClone(el).textContent, 200);
    return clip(el.innerText || el.textContent || '', 200);
  }

  function describe(el, masked) {
    var form = el.closest('form');
    var names = [];
    if (form) {
      Array.prototype.forEach.call(form.querySelectorAll('[name]'), function (n) {
        var v = n.getAttribute('name');
        if (v && names.indexOf(v) < 0 && names.length < 30) names.push(v);
      });
    }
    return {
      selector: selectorOf(el), xpath: xpathOf(el),
      testid: testidOf(el), id: el.id || null, name: el.getAttribute('name'), role: el.getAttribute('role') || null,
      aria: el.getAttribute('aria-label'), tag: el.tagName.toLowerCase(),
      classes: Array.prototype.slice.call(el.classList || []).slice(0, 12),
      text: textOf(el, masked), headingPath: headingPath(el),
      formAction: form ? form.getAttribute('action') : null, fieldNames: names,
      rect: rectOf(el), scroll: [Math.round(window.scrollX), Math.round(window.scrollY)],
      html: htmlOf(el, masked), styles: stylesOf(el), cssRules: cssRulesOf(el)
    };
  }

  // What kind of front end served the page, so the agent knows where to look.
  function appInfo() {
    var d = document, out = { kind: 'html', framework: null, dev: null };
    function has(sel) { try { return !!d.querySelector(sel); } catch (e) { return false; } }
    var scripts = Array.prototype.map.call(d.querySelectorAll('script[src]'), function (n) { return n.getAttribute('src') || ''; });
    function src(re) { return scripts.some(function (u) { return re.test(u); }); }
    if (has('script#__NEXT_DATA__') || src(/\/_next\//)) out.framework = 'Next.js';
    else if (src(/\/_nuxt\//)) out.framework = 'Nuxt';
    else if (has('[ng-version]')) out.framework = 'Angular ' + d.querySelector('[ng-version]').getAttribute('ng-version');
    else if (has('[data-v-app]')) out.framework = 'Vue';
    else if (has('[data-svelte-h]')) out.framework = 'Svelte';
    if (src(/\/@vite\/client/)) out.dev = 'Vite dev server (hot reload)';
    else if (src(/webpack-dev-server|hot-update/)) out.dev = 'webpack dev server (hot reload)';
    if (out.framework) out.kind = out.framework.split(' ')[0].toLowerCase();
    return out;
  }




  // Query values can hold ids: keep the names, hide the values.
  function maskUrl(url) {
    try {
      var u = new URL(url), q = [];
      u.searchParams.forEach(function (v, k) { q.push(encodeURIComponent(k) + '=' + (v === '' ? '' : MASK)); });
      return u.origin + u.pathname + (q.length ? '?' + q.join('&') : '');
    } catch (e) { return String(url); }
  }

  function pageInfo(masked) {
    return {
      url: maskUrl(location.href), title: clip(document.title, 120),
      viewport: [window.innerWidth, window.innerHeight], app: appInfo(), masked: !!masked
    };
  }

  // Find an annotation's element again: selector → testid / id / name → tag + text. null = lost.
  function find(t) {
    if (!t) return null;
    function q(sel) { try { var r = document.querySelectorAll(sel); return r.length === 1 ? r[0] : null; } catch (e) { return null; } }
    var el = t.selector && q(t.selector);
    if (el) return el;
    if (t.testid) el = q('[data-testid="' + t.testid + '"],[data-test="' + t.testid + '"],[data-qa="' + t.testid + '"]');
    if (!el && t.id) el = document.getElementById(t.id);
    if (!el && t.name) el = q((t.tag || '') + '[name="' + String(t.name).replace(/"/g, '\\"') + '"]');
    if (!el && t.text && t.tag && t.text !== MASK) {
      var cands = document.getElementsByTagName(t.tag);
      for (var i = 0; i < cands.length; i++) if (clip(cands[i].innerText || cands[i].textContent, 200) === t.text) { el = cands[i]; break; }
    }
    return el || null;
  }

  window.UIAnnotateHints = { describe: describe, pageInfo: pageInfo, find: find, selectorOf: selectorOf, clip: clip, textOf: textOf, MASK: MASK };
})();
