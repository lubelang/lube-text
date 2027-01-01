// search_modal.js - Authentic Notepad++ 4-Tab Search Dialog (Find / Replace / Find in Files / Mark) & Results Dock
window.LTextSearch = (() => {
  function decodeExtended(s) {
    return s
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\0/g, '\0')
      .replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }

  function buildRegex(opts, globalFlag = true) {
    let q = opts.query || '';
    if (!q) return null;
    if (opts.mode === 'extended') q = decodeExtended(q);
    let src = (opts.mode === 'regex') ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (opts.wholeWord && opts.mode !== 'regex') src = `\\b${src}\\b`;
    const flags = (globalFlag ? 'g' : '') + (opts.matchCase ? '' : 'i');
    try {
      return new RegExp(src, flags);
    } catch (e) {
      LTextApp.toast('Invalid Regex: ' + e.message);
      return null;
    }
  }

  function syncInputsFromDom(S) {
    const qEl = document.getElementById('lt-srch-q');
    const rEl = document.getElementById('lt-srch-rep');
    const fEl = document.getElementById('lt-srch-flt');
    const dEl = document.getElementById('lt-srch-dir');
    if (qEl) S.searchOpts.query = qEl.value;
    if (rEl) S.searchOpts.replace = rEl.value;
    if (fEl) S.searchOpts.filters = fEl.value;
    if (dEl) S.searchOpts.dir = dEl.value;
  }

  function findNextInActive(S, backwards = false) {
    syncInputsFromDom(S);
    const tab = LTextApp.activeTab();
    if (!tab) return;
    const cache = LTextApp.getTabCache(tab);
    const rx = buildRegex(S.searchOpts, true);
    if (!rx) return;

    const full = tab.content || '';
    const matches = [];
    let m;
    while ((m = rx.exec(full)) !== null) {
      matches.push({ idx: m.index, len: m[0].length });
      if (m[0].length === 0) rx.lastIndex++;
      if (matches.length > 50000) break;
    }
    if (!matches.length) {
      LTextApp.toast(`Can't find the text "${S.searchOpts.query}"`);
      return;
    }

    // Current char offset (taking single-line selection into account so (1,1) doesn't skip index 0)
    const offsetAt = (r0, c0) => {
      let off = 0;
      for (let i = 0; i < r0 && i < cache.lines.length; i++) off += cache.lines[i].length + 1;
      return off + Math.max(0, c0);
    };
    const curOff = offsetAt(Math.max(0, (tab.cursorLine || 1) - 1), Math.max(0, (tab.cursorCol || 1) - 1));
    let selMinOff = curOff;
    if (cache.sel) {
      let { r1, c1, r2, c2 } = cache.sel;
      if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
      selMinOff = offsetAt(r1, c1);
    }

    let pick = null;
    if (!backwards) {
      const minStart = cache.sel ? Math.max(curOff, selMinOff + 1) : curOff;
      pick = matches.find(x => x.idx >= minStart) || (S.searchOpts.wrapAround ? matches[0] : null);
    } else {
      const maxEnd = cache.sel ? Math.min(curOff, selMinOff) : curOff;
      pick = [...matches].reverse().find(x => x.idx + x.len <= maxEnd) || (S.searchOpts.wrapAround ? matches[matches.length - 1] : null);
    }
    if (!pick) {
      LTextApp.toast('Reached end of document');
      return;
    }

    // Convert offset to line/col
    let acc = 0;
    for (let r = 0; r < cache.lines.length; r++) {
      const llen = cache.lines[r].length;
      if (acc + llen >= pick.idx) {
        const c1 = pick.idx - acc;
        const c2 = Math.min(llen, c1 + pick.len);
        cache.sel = { r1: r, c1, r2: r, c2, len: pick.len };
        cache.colSel = null;
        tab.cursorLine = r + 1;
        tab.cursorCol = c2 + 1;
        break;
      }
      acc += llen + 1;
    }
    LTextApp.render();
    LTextEditor.scrollCaretIntoView(S);
  }

  function countMatches(S) {
    syncInputsFromDom(S);
    const tab = LTextApp.activeTab();
    if (!tab) return;
    const rx = buildRegex(S.searchOpts, true);
    if (!rx) return;
    const matches = (tab.content || '').match(rx) || [];
    LTextApp.toast(`Count: ${matches.length.toLocaleString()} matches in "${tab.title}"`);
  }

  function findAllInTabs(S, allTabs = false) {
    syncInputsFromDom(S);
    const rx = buildRegex(S.searchOpts, false);
    if (!rx) return;
    const targets = allTabs ? (S.session.tabs || []) : [LTextApp.activeTab()].filter(Boolean);
    const groups = [];
    let totalHits = 0;

    for (const t of targets) {
      const cache = LTextApp.getTabCache(t);
      const hits = [];
      for (let i = 0; i < cache.lines.length; i++) {
        const m = cache.lines[i].match(rx);
        if (m) {
          hits.push({
            tabId: t.id,
            filePath: t.filePath || '',
            line: i + 1,
            col: (m.index || 0) + 1,
            preview: cache.lines[i].slice(0, 220)
          });
          totalHits++;
          if (totalHits >= 2000) break;
        }
      }
      if (hits.length) {
        groups.push({ header: `${t.filePath || t.title} (${hits.length} hits)`, hits });
      }
    }

    S.searchResults = groups;
    S.searchSummary = `Search "${S.searchOpts.query}" (${totalHits} hits in ${groups.length} opened document${groups.length === 1 ? '' : 's'})`;
    S.session.bottomDock = 'searchResults';
    LTextApp.render();
  }

  function replaceInTabs(S, allOccurrences = true, allTabs = false) {
    syncInputsFromDom(S);
    const rx = buildRegex(S.searchOpts, allOccurrences);
    if (!rx) return;
    const repRaw = S.searchOpts.mode === 'extended' ? decodeExtended(S.searchOpts.replace || '') : (S.searchOpts.replace || '');
    const targets = allTabs ? (S.session.tabs || []) : [LTextApp.activeTab()].filter(Boolean);
    let changedDocs = 0;
    let totalCount = 0;

    for (const t of targets) {
      if (t.readOnly) continue;
      const cache = LTextApp.getTabCache(t);
      const countRx = buildRegex(S.searchOpts, true);
      const cnt = ((t.content || '').match(countRx) || []).length;
      if (cnt > 0) {
        LTextEditor.recordUndoSnapshot(t, cache);
        t.content = (t.content || '').replace(rx, repRaw);
        LTextApp.getTabCache(t);
        t.dirty = true;
        changedDocs++;
        totalCount += allOccurrences ? cnt : 1;
      }
    }
    LTextApp.scheduleSessionSync();
    LTextApp.toast(`Replaced ${totalCount} occurrence${totalCount === 1 ? '' : 's'} across ${changedDocs} tab${changedDocs === 1 ? '' : 's'}`);
  }

  async function runC99FindInFiles(S, doReplace = false) {
    syncInputsFromDom(S);
    const res = await LTextApp.rpc('search.findInFiles', {
      dir: S.searchOpts.dir || S.session.workspaceDir || '',
      query: S.searchOpts.query,
      replacement: S.searchOpts.replace || '',
      filters: S.searchOpts.filters || '*',
      doReplace,
      matchCase: S.searchOpts.matchCase,
      wholeWord: S.searchOpts.wholeWord,
      useRegex: S.searchOpts.mode === 'regex',
      recursive: true
    });
    if (!res || !res.ok) {
      LTextApp.toast((res && res.error) ? res.error : 'Find in Files failed');
      return;
    }

    const byFile = new Map();
    for (const h of (res.hits || [])) {
      if (!byFile.has(h.file)) byFile.set(h.file, []);
      byFile.get(h.file).push({
        tabId: '',
        filePath: h.file,
        line: h.line,
        col: h.col,
        preview: h.preview
      });
    }
    const groups = [];
    for (const [file, hits] of byFile.entries()) {
      groups.push({ header: `${file} (${hits.length} hits)`, hits });
    }
    S.searchResults = groups;
    const verb = doReplace ? `Replaced ${res.replacements} hits` : `Search "${S.searchOpts.query}"`;
    S.searchSummary = `${verb} (${res.hitCount} hits in ${res.filesMatched}/${res.filesScanned} files • C99 multi-thread ${res.elapsedMs.toFixed(2)} ms)`;
    S.session.bottomDock = 'searchResults';
    LTextApp.render();
  }

  function applyMarkAll(S) {
    syncInputsFromDom(S);
    const q = S.searchOpts.query;
    if (!q) return;
    S.marks = S.marks.filter(m => m.query !== q);
    S.marks.push({ query: q, style: S.searchOpts.markStyle || 1, matchCase: S.searchOpts.matchCase });

    const tab = LTextApp.activeTab();
    if (tab && S.searchOpts.bookmarkLine) {
      const cache = LTextApp.getTabCache(tab);
      const rx = buildRegex(S.searchOpts, false);
      if (rx) {
        const bms = new Set(tab.bookmarks || []);
        for (let i = 0; i < cache.lines.length; i++) {
          if (rx.test(cache.lines[i])) bms.add(i + 1);
        }
        tab.bookmarks = [...bms].sort((a, b) => a - b);
      }
    }
    LTextApp.toast(`Marked "${q}" with Style #${S.searchOpts.markStyle || 1}`);
  }

  function renderModal(S) {
    if (!S.searchModalTab) return '';
    const tab = S.searchModalTab;
    const o = S.searchOpts;

    return `
      <div class="lt-floating-modal" onclick="event.stopPropagation()">
        <div class="lt-dlg-hdr">
          <span>Search &amp; Replace</span>
          <button class="lt-btn" style="padding:2px 7px" onclick="LTextApp.S.searchModalTab='';LTextApp.render()">&times;</button>
        </div>
        <div class="lt-dlg-tabs">
          ${[
            ['find', 'Find'],
            ['replace', 'Replace'],
            ['fif', 'Find in Files'],
            ['mark', 'Mark']
          ].map(([k, lbl]) => `
            <div class="lt-dlg-tab ${tab === k ? 'active' : ''}" onclick="LTextApp.S.searchModalTab='${k}';LTextApp.render()">${lbl}</div>
          `).join('')}
        </div>
        <div class="lt-dlg-body">
          <div class="lt-field-row">
            <label>Find what :</label>
            <input id="lt-srch-q" class="lt-input" type="text" value="${LTextSyntax.escHtml(o.query || '')}" placeholder="Search token or POSIX regex..." oninput="LTextApp.S.searchOpts.query=this.value" onkeydown="if(event.key==='Enter'){event.preventDefault();event.shiftKey?LTextSearch.findPrev():LTextSearch.findNext();}" />
          </div>
          ${(tab === 'replace' || tab === 'fif') ? `
            <div class="lt-field-row">
              <label>Replace with :</label>
              <input id="lt-srch-rep" class="lt-input" type="text" value="${LTextSyntax.escHtml(o.replace || '')}" placeholder="Replacement text..." oninput="LTextApp.S.searchOpts.replace=this.value" onkeydown="if(event.key==='Enter'){event.preventDefault();event.altKey?LTextSearch.replaceAllCurrent():LTextSearch.replaceOne();}" />
            </div>
          ` : ''}
          ${tab === 'fif' ? `
            <div class="lt-field-row">
              <label>Filters :</label>
              <input id="lt-srch-flt" class="lt-input" type="text" value="${LTextSyntax.escHtml(o.filters || '*')}" placeholder="*.c;*.h;*.lube;*.js" oninput="LTextApp.S.searchOpts.filters=this.value" />
            </div>
            <div class="lt-field-row">
              <label>Directory :</label>
              <input id="lt-srch-dir" class="lt-input" type="text" value="${LTextSyntax.escHtml(o.dir || S.session.workspaceDir || '')}" oninput="LTextApp.S.searchOpts.dir=this.value" />
            </div>
          ` : ''}
          ${tab === 'mark' ? `
            <div class="lt-field-row">
              <label>Style Token :</label>
              <div style="display:flex;gap:6px;align-items:center">
                ${[1,2,3,4,5].map(n => `
                  <button class="lt-btn lt-mark-${n}" style="border-width:${o.markStyle===n?'2px':'1px'};border-color:${o.markStyle===n?'#fff':'var(--border-color)'}" onclick="LTextApp.S.searchOpts.markStyle=${n};LTextSearch.syncAndRender()">Style ${n}</button>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="lt-chk-grid">
            <label class="lt-chk"><input type="checkbox" ${o.matchCase ? 'checked' : ''} onchange="LTextApp.S.searchOpts.matchCase=this.checked" /> Match case</label>
            <label class="lt-chk"><input type="checkbox" ${o.wholeWord ? 'checked' : ''} onchange="LTextApp.S.searchOpts.wholeWord=this.checked" /> Match whole word only</label>
            <label class="lt-chk"><input type="checkbox" ${o.wrapAround ? 'checked' : ''} onchange="LTextApp.S.searchOpts.wrapAround=this.checked" /> Wrap around</label>
            ${tab === 'mark'
              ? `<label class="lt-chk"><input type="checkbox" ${o.bookmarkLine ? 'checked' : ''} onchange="LTextApp.S.searchOpts.bookmarkLine=this.checked" /> Bookmark matching line</label>`
              : `<label class="lt-chk"><input type="checkbox" checked disabled /> In sub-folders (C99 6-Thread)</label>`}
          </div>

          <div style="display:flex;gap:14px;padding:4px 2px;font-size:11.5px;color:var(--fg-muted)">
            <strong style="color:var(--fg-text)">Search Mode:</strong>
            ${[
              ['normal', 'Normal'],
              ['extended', 'Extended (\\n, \\r, \\t, \\x..)'],
              ['regex', 'Regular expression']
            ].map(([m, lbl]) => `
              <label style="display:flex;align-items:center;gap:4px;cursor:pointer">
                <input type="radio" name="lt-smode" ${o.mode === m ? 'checked' : ''} onchange="LTextApp.S.searchOpts.mode='${m}'" />
                ${lbl}
              </label>
            `).join('')}
          </div>

          <div class="lt-btn-row">
            ${tab === 'find' ? `
              <button class="lt-btn" onclick="LTextSearch.count()">Count</button>
              <button class="lt-btn" onclick="LTextSearch.findAllOpen()">Find All in All Opened</button>
              <button class="lt-btn" onclick="LTextSearch.findAllCurrent()">Find All in Current</button>
              <button class="lt-btn" onclick="LTextSearch.findPrev()">Find Prev</button>
              <button class="lt-btn primary" onclick="LTextSearch.findNext()">Find Next</button>
            ` : ''}
            ${tab === 'replace' ? `
              <button class="lt-btn" onclick="LTextSearch.findNext()">Find Next</button>
              <button class="lt-btn" onclick="LTextSearch.replaceOne()">Replace</button>
              <button class="lt-btn" onclick="LTextSearch.replaceAllOpen()">Replace All in Opened</button>
              <button class="lt-btn primary" onclick="LTextSearch.replaceAllCurrent()">Replace All</button>
            ` : ''}
            ${tab === 'fif' ? `
              <button class="lt-btn" onclick="LTextSearch.replaceInFiles()">Replace in Files</button>
              <button class="lt-btn primary" onclick="LTextSearch.findInFiles()">Find All (C99 Parallel)</button>
            ` : ''}
            ${tab === 'mark' ? `
              <button class="lt-btn" onclick="LTextApp.execCommand('search.clearMarks')">Clear all marks</button>
              <button class="lt-btn primary" onclick="LTextSearch.markAll()">Mark All</button>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  async function jumpToHit(tabId, filePath, line, col) {
    const S = LTextApp.S;
    let targetTab = S.session.tabs.find(t => (tabId && t.id === tabId) || (filePath && t.filePath === filePath));
    if (!targetTab && filePath) {
      await LTextApp.execCommand('file.openPath', { path: filePath });
      targetTab = LTextApp.activeTab();
    }
    if (targetTab) {
      S.session.activeTabId = targetTab.id;
      targetTab.cursorLine = Number(line) || 1;
      targetTab.cursorCol = Number(col) || 1;
      LTextApp.render();
      LTextEditor.scrollCaretIntoView(S);
    }
  }

  function renderResultsBody(S) {
    if (!S.searchResults || !S.searchResults.length) {
      return `<div style="padding:12px;color:var(--fg-muted)">No search results yet. Run <strong>Find All</strong> or <strong>Find in Files (Cmd+Shift+F)</strong>.</div>`;
    }
    return `
      <div class="lt-sr-summary">${LTextSyntax.escHtml(S.searchSummary)}</div>
      ${S.searchResults.map(g => `
        <div class="lt-sr-file">&#9662; ${LTextSyntax.escHtml(g.header)}</div>
        ${g.hits.map(h => `
          <div class="lt-sr-hit" onclick="LTextSearch.jumpToHit('${LTextSyntax.escHtml(h.tabId)}', '${LTextSyntax.escHtml(h.filePath.replace(/\\/g, '/'))}', ${h.line}, ${h.col})">
            <span class="lt-sr-ln">Line ${h.line}:</span>${LTextSyntax.escHtml(h.preview)}
          </div>
        `).join('')}
      `).join('')}
    `;
  }

  return {
    renderModal,
    renderResultsBody,
    jumpToHit,
    syncAndRender: () => { syncInputsFromDom(LTextApp.S); LTextApp.render(); },
    findNext: () => findNextInActive(LTextApp.S, false),
    findPrev: () => findNextInActive(LTextApp.S, true),
    count: () => countMatches(LTextApp.S),
    findAllCurrent: () => findAllInTabs(LTextApp.S, false),
    findAllOpen: () => findAllInTabs(LTextApp.S, true),
    replaceOne: () => replaceInTabs(LTextApp.S, false, false),
    replaceAllCurrent: () => replaceInTabs(LTextApp.S, true, false),
    replaceAllOpen: () => replaceInTabs(LTextApp.S, true, true),
    findInFiles: () => runC99FindInFiles(LTextApp.S, false),
    replaceInFiles: () => runC99FindInFiles(LTextApp.S, true),
    markAll: () => applyMarkAll(LTextApp.S)
  };
})();
