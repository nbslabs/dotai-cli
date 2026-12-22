/* ==========================================================================
   dotai Web & Docs Interactive Behavior
   ========================================================================== */
(function () {
  'use strict';

  // ── 1. Theme Toggle ──
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('dotai-theme');
  if (savedTheme) {
    root.setAttribute('data-theme', savedTheme);
  } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    root.setAttribute('data-theme', 'dark');
  }

  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      localStorage.setItem('dotai-theme', next);
    });
  });

  // ── 2. Copy Buttons (install bar + all docs code blocks) ──
  function bindCopy(btn, getText, labelIdle) {
    btn.addEventListener('click', () => {
      const text = getText();
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(text).then(() => {
        btn.classList.add('is-copied');
        const prev = btn.textContent;
        btn.textContent = 'Copied';
        setTimeout(() => {
          btn.classList.remove('is-copied');
          btn.textContent = labelIdle || prev;
        }, 1600);
      });
    });
  }

  document.querySelectorAll('[data-copy-text]').forEach((btn) => {
    bindCopy(btn, () => btn.getAttribute('data-copy-text') || '', btn.textContent);
  });

  document.querySelectorAll('.code-wrap').forEach((wrap) => {
    if (wrap.querySelector('.code-copy-btn')) return;
    const code = wrap.querySelector('pre code, pre');
    if (!code) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy-btn';
    btn.textContent = 'Copy';
    wrap.appendChild(btn);
    bindCopy(
      btn,
      () =>
        code.textContent
          .split('\n')
          .map((line) => line.replace(/^\$\s+/, ''))
          .join('\n')
          .trim(),
      'Copy'
    );
  });

  // ── 3. Generic Tab Groups (Hero Terminal, Compiler Output, etc.) ──
  document.querySelectorAll('[data-tabs]').forEach((group) => {
    const buttons = group.querySelectorAll('[data-tab-target]');
    const panels = group.querySelectorAll('[data-tab-panel]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab-target');
        buttons.forEach((b) => b.classList.toggle('is-active', b === btn));
        panels.forEach((p) => p.classList.toggle('is-active', p.getAttribute('data-tab-panel') === target));
      });
    });
  });

  // ── 4. Interactive Tool Mapping Explorer (Landing Page) ──
  const TOOL_MAPS = {
    claude: {
      name: 'Claude Code',
      badge: 'Core · Default',
      nativeDir: '.claude/',
      globalNote: 'Global (--global): ~/.ai/AI.md → ~/.claude/CLAUDE.md, commands, skills',
      gitignore: '.claude/, CLAUDE.md, .mcp.json',
      links: [
        ['.ai/AI.md', 'CLAUDE.md', 'Primary project instructions'],
        ['.ai/settings/claude.json', '.claude/settings.json', 'Permissions & tool settings'],
        ['.ai/settings/claude-mcp.json', '.mcp.json', 'Project MCP servers (mcpServers)'],
        ['.ai/commands/', '.claude/commands/', 'Canonical Markdown slash commands'],
        ['.ai/rules/', '.claude/rules/', 'Coding rules with frontmatter'],
        ['.ai/skills/', '.claude/skills/', 'Reusable skill packages'],
        ['.ai/knowledge/', '.claude/knowledge/', 'Persistent codebase knowledge base'],
      ],
    },
    gemini: {
      name: 'Gemini CLI',
      badge: 'Core · Default',
      nativeDir: '.gemini/',
      globalNote: 'Global (--global): ~/.ai/AI.md → ~/.gemini/GEMINI.md, commands-gemini, skills',
      gitignore: '.gemini/, GEMINI.md, .geminiignore',
      links: [
        ['.ai/AI.md', 'GEMINI.md', 'Shared safely with Antigravity via LinkPlanner'],
        ['.ai/settings/gemini.json', '.gemini/settings.json', 'MCP servers & Gemini settings'],
        ['.ai/commands-gemini/', '.gemini/commands/', 'Compiled .toml commands (via dotai build)'],
        ['.ai/rules/', '.gemini/rules/', 'Coding rules directory'],
        ['.ai/skills/', '.gemini/skills/', 'Skill packages'],
        ['.ai/ignore/.aiignore', '.geminiignore', 'Ignore patterns'],
        ['.ai/knowledge/', '.gemini/knowledge/', 'Persistent codebase knowledge base'],
      ],
    },
    copilot: {
      name: 'GitHub Copilot',
      badge: 'Core · Default',
      nativeDir: '.github/',
      globalNote: 'Project-scoped (supports Copilot Chat, VS Code MCP, and path-specific applyTo rules)',
      gitignore: '.github/copilot-instructions.md, .github/instructions, .github/prompts, .github/skills, .github/knowledge, .vscode/mcp.json',
      links: [
        ['.ai/AI.md', '.github/copilot-instructions.md', 'Repository-wide Copilot instructions'],
        ['.ai/settings/copilot-mcp.json', '.vscode/mcp.json', 'VS Code / Copilot MCP config (servers)'],
        ['.ai/prompts/', '.github/prompts/', 'Compiled .prompt.md commands (via dotai build)'],
        ['.ai/instructions/', '.github/instructions/', 'Compiled applyTo path rules (via dotai build)'],
        ['.ai/skills/', '.github/skills/', 'Skill packages'],
        ['.ai/knowledge/', '.github/knowledge/', 'Persistent codebase knowledge base'],
      ],
    },
    antigravity: {
      name: 'Antigravity',
      badge: 'Core · Default',
      nativeDir: '.agents/ & .gemini/',
      globalNote: 'Global (--global): ~/.ai/AI.md → ~/.gemini/GEMINI.md, skills → ~/.agents/skills',
      gitignore: '.agents/, AGENTS.md, .gemini/, GEMINI.md',
      links: [
        ['.ai/AI.md', 'GEMINI.md & AGENTS.md', 'Dual-standard agent instructions'],
        ['.ai/settings/gemini.json', '.gemini/settings.json', 'Shared ref-counted MCP config'],
        ['.ai/rules/', '.agents/rules/', 'Agent coding rules'],
        ['.ai/workflows/', '.agents/workflows/', 'Compiled workflows (via dotai build)'],
        ['.ai/skills/', '.agents/skills/', 'Skill packages'],
        ['.ai/knowledge/', '.gemini/knowledge/', 'Persistent codebase knowledge base'],
      ],
    },
    cursor: {
      name: 'Cursor',
      badge: 'Optional · dotai add cursor',
      nativeDir: '.cursor/',
      globalNote: 'dotai build compiles .ai/rules/*.md into Cursor .mdc files automatically',
      gitignore: '.cursor/rules, .cursor/mcp.json, .cursorignore, AGENTS.md',
      links: [
        ['.ai/AI.md', 'AGENTS.md', 'Cross-tool project instructions'],
        ['.ai/rules-cursor/', '.cursor/rules/', 'Compiled .mdc rules (via dotai build)'],
        ['.ai/settings/cursor-mcp.json', '.cursor/mcp.json', 'Cursor MCP servers'],
        ['.ai/ignore/.aiignore', '.cursorignore', 'Ignore patterns'],
      ],
    },
    codex: {
      name: 'OpenAI Codex CLI',
      badge: 'Optional · dotai add codex',
      nativeDir: '.codex/',
      globalNote: 'Global (--global): ~/.ai/AI.md → ~/.codex/AGENTS.md',
      gitignore: 'AGENTS.md, .codex/',
      links: [
        ['.ai/AI.md', 'AGENTS.md', 'Codex CLI instructions'],
        ['.ai/skills/', '.codex/skills/', 'Reusable skill packages'],
      ],
    },
    windsurf: {
      name: 'Windsurf',
      badge: 'Optional · dotai add windsurf',
      nativeDir: '.windsurf/',
      globalNote: 'Also supported by dotai import for migrating existing .windsurfrules files',
      gitignore: '.windsurfrules, .windsurf/rules, .windsurf/workflows',
      links: [
        ['.ai/AI.md', '.windsurfrules', 'Windsurf project rules'],
        ['.ai/rules/', '.windsurf/rules/', 'Coding rules directory'],
        ['.ai/workflows/', '.windsurf/workflows/', 'Workflow definitions'],
      ],
    },
    more: {
      name: 'Kiro, OpenCode, Zed, Cline & Custom',
      badge: 'Pluggable Registry',
      nativeDir: 'customTools in .dotai.json',
      globalNote: 'Add any community tool with `dotai add <id>` or define your own in `.dotai.json`',
      gitignore: 'Auto-managed per tool definition',
      links: [
        ['.ai/AI.md', '.kiro/steering/ai.md & .kiro/settings/mcp.json', 'Kiro (`dotai add kiro`)'],
        ['.ai/AI.md & commands/', 'AGENTS.md & .opencode/command', 'OpenCode (`dotai add opencode`)'],
        ['.ai/AI.md', '.rules', 'Zed (`dotai add zed`)'],
        ['.ai/AI.md & rules/', '.clinerules/AI.md & .clinerules/rules', 'Cline / Roo Code (`dotai add cline`)'],
        ['customTools[]', 'Any source → target mapping', 'Define internal tools directly in .dotai.json'],
      ],
    },
  };

  const mapperEl = document.querySelector('[data-tool-mapper]');
  if (mapperEl) {
    const buttons = mapperEl.querySelectorAll('[data-tool-id]');
    const titleEl = mapperEl.querySelector('[data-mapper-title]');
    const badgeEl = mapperEl.querySelector('[data-mapper-badge]');
    const rowsEl = mapperEl.querySelector('[data-mapper-rows]');
    const globalEl = mapperEl.querySelector('[data-mapper-global]');
    const ignoreEl = mapperEl.querySelector('[data-mapper-ignore]');

    function renderTool(id) {
      const t = TOOL_MAPS[id] || TOOL_MAPS.claude;
      titleEl.textContent = t.name;
      badgeEl.textContent = t.badge;
      rowsEl.innerHTML = t.links
        .map(
          ([src, dst, note]) =>
            `<div class="mapping-row"><span class="src">${src}</span><span class="arrow">→</span><span class="dst">${dst}</span><span class="note">${note}</span></div>`
        )
        .join('');
      globalEl.textContent = t.globalNote;
      ignoreEl.textContent = 'gitignored: ' + t.gitignore;
      buttons.forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-tool-id') === id));
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => renderTool(btn.getAttribute('data-tool-id')));
    });
    renderTool('claude');
  }

  // ── 5. Interactive SDD v2 Track Switcher ──
  const SDD_TRACKS = {
    quick: {
      skipped: ['plan', 'review'],
      cmd: 'dotai sdd new fix-login-redirect --track quick',
      note: 'Quick track: 3 phases (Specify → Build → Close) with 1 enforced gate (`spec`). Tasks are written directly during Specify.',
      state: `{
  "version": 2,
  "feature": "fix-login-redirect",
  "track": "quick",
  "phase": "specify",
  "approvals": {
    "spec": { "approved": false }
  }
}`,
    },
    standard: {
      skipped: [],
      cmd: 'dotai sdd new user-auth --track standard --branch',
      note: 'Standard track (default): all 5 phases with 3 enforced human gates (`spec`, `plan`, `review`) and deterministic `dotai sdd validate`.',
      state: `{
  "version": 2,
  "feature": "user-auth",
  "track": "standard",
  "branch": "sdd/user-auth",
  "phase": "plan",
  "approvals": {
    "spec": { "approved": true, "by": "dev" },
    "plan": { "approved": false },
    "review": { "approved": false }
  }
}`,
    },
    strict: {
      skipped: [],
      cmd: 'dotai sdd new billing-ledger --track strict --branch',
      note: 'Strict track: all 5 phases, 3 enforced human gates, independent review checklist, and strict REQ-### / test coverage enforcement.',
      state: `{
  "version": 2,
  "feature": "billing-ledger",
  "track": "strict",
  "branch": "sdd/billing-ledger",
  "phase": "review",
  "approvals": {
    "spec": { "approved": true, "by": "lead" },
    "plan": { "approved": true, "by": "lead" },
    "review": { "approved": false }
  }
}`,
    },
  };

  const sddEl = document.querySelector('[data-sdd-board]');
  if (sddEl) {
    const trackBtns = document.querySelectorAll('[data-sdd-track]');
    const stepCards = sddEl.querySelectorAll('[data-sdd-step]');
    const noteEl = sddEl.querySelector('[data-sdd-note]');
    const cmdEl = sddEl.querySelector('[data-sdd-cmd]');
    const stateEl = sddEl.querySelector('[data-sdd-state]');

    function renderTrack(track) {
      const cfg = SDD_TRACKS[track] || SDD_TRACKS.standard;
      trackBtns.forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-sdd-track') === track));
      stepCards.forEach((card) => {
        const phase = card.getAttribute('data-sdd-step');
        card.classList.toggle('is-skipped', cfg.skipped.includes(phase));
      });
      noteEl.textContent = cfg.note;
      cmdEl.textContent = '$ ' + cfg.cmd;
      stateEl.textContent = cfg.state;
    }

    trackBtns.forEach((btn) => {
      btn.addEventListener('click', () => renderTrack(btn.getAttribute('data-sdd-track')));
    });
    renderTrack('standard');
  }

  // ── 6. Docs Portal: Mobile Sidebar, Scroll-Spy, Right-side TOC & Cmd+K Search ──
  const docsSidebar = document.getElementById('docsSidebar');
  const mobileOverlay = document.getElementById('mobileOverlay');
  const menuBtn = document.getElementById('menuBtn');

  if (docsSidebar && menuBtn && mobileOverlay) {
    const closeDrawer = () => {
      docsSidebar.classList.remove('is-open');
      mobileOverlay.classList.remove('is-open');
    };
    menuBtn.addEventListener('click', () => {
      docsSidebar.classList.toggle('is-open');
      mobileOverlay.classList.toggle('is-open');
    });
    mobileOverlay.addEventListener('click', closeDrawer);
    docsSidebar.querySelectorAll('.side-link').forEach((link) => {
      link.addEventListener('click', closeDrawer);
    });
  }

  const docSections = Array.from(document.querySelectorAll('.doc-section'));
  const sideLinks = Array.from(document.querySelectorAll('.side-link'));
  const tocList = document.getElementById('tocList');

  if (docSections.length > 0 && sideLinks.length > 0) {
    function buildTocForSection(section) {
      if (!tocList || !section) return;
      const headings = Array.from(section.querySelectorAll('h2, h3'));
      if (headings.length === 0) {
        const title = section.querySelector('h1');
        tocList.innerHTML = title
          ? `<a href="#${section.id}" class="is-active">${title.textContent}</a>`
          : '';
        return;
      }
      tocList.innerHTML = headings
        .map((h, idx) => {
          if (!h.id) {
            h.id = `${section.id}-${idx}`;
          }
          const pad = h.tagName === 'H3' ? ' style="padding-left: 10px;"' : '';
          return `<a href="#${h.id}"${pad}>${h.textContent}</a>`;
        })
        .join('');
    }

    let activeId = null;
    function setActiveSection(id) {
      if (!id || id === activeId) return;
      activeId = id;
      sideLinks.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === '#' + id));
      const sec = document.getElementById(id);
      buildTocForSection(sec);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveSection(visible[0].target.id);
        }
      },
      { rootMargin: '-70px 0px -65% 0px', threshold: 0 }
    );
    docSections.forEach((s) => observer.observe(s));

    const initialHash = location.hash ? location.hash.slice(1) : docSections[0].id;
    const initialSec = document.getElementById(initialHash) || docSections[0];
    setActiveSection(initialSec.id);
  }

  // Command Palette (Cmd+K / Ctrl+K)
  const cmdkBackdrop = document.getElementById('cmdkBackdrop');
  const cmdkInput = document.getElementById('cmdkInput');
  const cmdkResults = document.getElementById('cmdkResults');

  if (cmdkBackdrop && cmdkInput && cmdkResults && docSections.length > 0) {
    // Build search index from live DOM sections
    const searchIndex = docSections.map((sec) => {
      const h1 = sec.querySelector('h1');
      const lead = sec.querySelector('.doc-lead');
      const eyebrow = sec.querySelector('.doc-eyebrow');
      return {
        id: sec.id,
        title: h1 ? h1.textContent.trim() : sec.id,
        group: eyebrow ? eyebrow.textContent.trim() : 'Docs',
        lead: lead ? lead.textContent.trim() : '',
        haystack: sec.textContent.toLowerCase(),
      };
    });

    let selectedIdx = 0;
    let currentMatches = [];

    function renderResults(query) {
      const q = query.trim().toLowerCase();
      currentMatches = !q
        ? searchIndex.slice(0, 10)
        : searchIndex
            .filter((item) => item.title.toLowerCase().includes(q) || item.haystack.includes(q))
            .sort((a, b) => {
              const aTitle = a.title.toLowerCase().includes(q) ? 0 : 1;
              const bTitle = b.title.toLowerCase().includes(q) ? 0 : 1;
              return aTitle - bTitle;
            })
            .slice(0, 12);

      selectedIdx = 0;
      if (currentMatches.length === 0) {
        cmdkResults.innerHTML = `<div class="cmdk-empty">No results for "${query.replace(/</g, '&lt;')}"</div>`;
        return;
      }

      cmdkResults.innerHTML = currentMatches
        .map(
          (item, i) => `
          <a class="cmdk-item${i === 0 ? ' is-selected' : ''}" href="#${item.id}" data-cmdk-idx="${i}">
            <span class="cmdk-item-title">
              <span>${item.title}</span>
              <span class="cmdk-item-group">${item.group}</span>
            </span>
            <span class="cmdk-item-snippet">${item.lead}</span>
          </a>`
        )
        .join('');

      cmdkResults.querySelectorAll('.cmdk-item').forEach((el) => {
        el.addEventListener('click', () => closeCmdk());
      });
    }

    function openCmdk() {
      cmdkBackdrop.classList.add('is-open');
      cmdkInput.value = '';
      renderResults('');
      setTimeout(() => cmdkInput.focus(), 10);
    }

    function closeCmdk() {
      cmdkBackdrop.classList.remove('is-open');
    }

    document.querySelectorAll('[data-open-search]').forEach((btn) => {
      btn.addEventListener('click', openCmdk);
    });

    cmdkBackdrop.addEventListener('click', (e) => {
      if (e.target === cmdkBackdrop) closeCmdk();
    });

    cmdkInput.addEventListener('input', () => renderResults(cmdkInput.value));

    cmdkInput.addEventListener('keydown', (e) => {
      const items = cmdkResults.querySelectorAll('.cmdk-item');
      if (e.key === 'Escape') {
        closeCmdk();
      } else if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault();
        selectedIdx = (selectedIdx + 1) % items.length;
        items.forEach((el, i) => el.classList.toggle('is-selected', i === selectedIdx));
        items[selectedIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault();
        selectedIdx = (selectedIdx - 1 + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle('is-selected', i === selectedIdx));
        items[selectedIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && items[selectedIdx]) {
        e.preventDefault();
        items[selectedIdx].click();
      }
    });

    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (cmdkBackdrop.classList.contains('is-open')) closeCmdk();
        else openCmdk();
      }
    });
  }
})();
