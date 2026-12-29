// editor_view.js - Super-Fast Virtualized O(visible) Scintilla Viewport, Column Mode, Hex View & Dual Split
window.LTextEditor = (() => {
  const CHAR_W_FACTOR = 0.602; // monospace ch width ratio
  let dragState = null;
  let syncingScroll = false;

  function charWidthPx(S) {
    const zoomScale = (S.prefs.zoomPct || 100) / 100;
    const fsz = Math.max(9, Math.round((S.prefs.fontSize || 13) * zoomScale));
    return fsz * CHAR_W_FACTOR;
  }

  function rowHeightPx(S) {
    const zoomScale = (S.prefs.zoomPct || 100) / 100;
    return Math.max(15, Math.round((S.prefs.lineHeight || 20) * zoomScale));
  }

  function buildVisibleLineMap(tab, cache) {
    const folded = tab.foldedLines || [];
    if (!folded.length) return null; // null = direct 1:1 O(1) mapping!
    const foldSet = new Set(folded);
    const vis = [];
    let i = 0;
    const n = cache.lines.length;
    while (i < n) {
      vis.push(i);
      if (foldSet.has(i) && cache.foldMap.has(i)) {
        i = cache.foldMap.get(i) + 1;
      } else {
        i++;
      }
    }
    return vis;
  }

  function eolBadgeText(eol) {
    if (!eol) return 'LF';
    if (eol.includes('CR LF')) return 'CRLF';
    if (eol.includes('Macintosh')) return 'CR';
    return 'LF';
  }

  function decorateMarksAndSmartHl(html, rawLine, S, smartWord) {
    if ((!S.marks || !S.marks.length) && !smartWord && !S.incQuery) return html;
    // Apply lightweight token highlight outside HTML tags
    const rules = [];
    if (S.marks && S.marks.length) {
      for (const m of S.marks) {
        if (m.query) rules.push({ q: m.query, cls: `lt-mark-${m.style || 1}`, cs: !!m.matchCase });
      }
    }
    if (smartWord && smartWord.length >= 2 && smartWord.length <= 40) {
      rules.push({ q: smartWord, cls: 'lt-smart-hl', cs: true });
    }
    if (S.incSearchOpen && S.incQuery) {
      rules.push({ q: S.incQuery, cls: 'lt-search-cur', cs: false });
    }
    if (!rules.length) return html;

    let out = html;
    for (const r of rules) {
      const escQ = r.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (!escQ) continue;
      try {
        const rx = new RegExp(`(<[^>]+>)|(${escQ})`, r.cs ? 'g' : 'gi');
        out = out.replace(rx, (full, tag, hit) => tag ? tag : `<span class="${r.cls}">${hit}</span>`);
      } catch (_) {}
    }
    return out;
  }

  function getSelectedWord(cache) {
    if (!cache.sel || cache.sel.r1 !== cache.sel.r2) return '';
    const r = cache.sel.r1;
    const c1 = Math.min(cache.sel.c1, cache.sel.c2);
    const c2 = Math.max(cache.sel.c1, cache.sel.c2);
    if (c2 <= c1 || c2 - c1 > 48) return '';
    const w = (cache.lines[r] || '').slice(c1, c2);
    return /^[A-Za-z0-9_$-]+$/.test(w) ? w : '';
  }

  function renderVisibleRowsHtml(S, tab, paneIdx, cache, scrollTop, viewportH) {
    const rowH = rowHeightPx(S);
    const cw = charWidthPx(S);
    const visMap = buildVisibleLineMap(tab, cache);
    const totalVis = visMap ? visMap.length : cache.lines.length;
    const firstVis = Math.max(0, Math.floor(scrollTop / rowH) - 8);
    const visCount = Math.ceil((viewportH || 700) / rowH) + 18;
    const lastVis = Math.min(totalVis, firstVis + visCount);

    const bmSet = new Set(tab.bookmarks || []);
    const foldSet = new Set(tab.foldedLines || []);
    const curLine0 = Math.max(0, (tab.cursorLine || 1) - 1);
    const curCol0 = Math.max(0, (tab.cursorCol || 1) - 1);
    const isFocusedPane = (S.session.activePane === paneIdx);
    const smartWord = S.prefs.smartHighlight ? getSelectedWord(cache) : '';
    const eolTxt = eolBadgeText(tab.eol);

    let braceMatch = null;
    if (S.prefs.braceHighlight && isFocusedPane && cache.lines.length <= 50000) {
      braceMatch = LTextSyntax.findMatchingBrace(cache.lines, curLine0, curCol0);
    }

    const rowsHtml = [];
    for (let v = firstVis; v < lastVis; v++) {
      const lineIdx = visMap ? visMap[v] : v;
      const lineNo = lineIdx + 1;
      const rawLine = cache.lines[lineIdx] || '';
      const isCaretRow = isFocusedPane && (lineIdx === curLine0);
      const isBm = bmSet.has(lineNo);
      const hasFold = cache.foldMap.has(lineIdx);
      const isFolded = foldSet.has(lineIdx);
      const isMod = cache.modLines && cache.modLines.has(lineIdx);
      const isSaved = !isMod && cache.savedLines && cache.savedLines.has(lineIdx);

      let codeHtml = LTextSyntax.tokenizeLineHtml(rawLine, tab.language, S.session.udls, {
        showAllChars: S.prefs.showAllChars
      });
      codeHtml = decorateMarksAndSmartHl(codeHtml, rawLine, S, smartWord);

      if (S.prefs.showAllChars) {
        codeHtml += `<span class="lt-eol-badge">${eolTxt}</span>`;
      }
      if (isFolded && hasFold) {
        const hiddenCnt = cache.foldMap.get(lineIdx) - lineIdx;
        codeHtml += `<span class="lt-fold-pill" data-fold-line="${lineIdx}">&hellip; ${hiddenCnt} folded lines</span>`;
      }

      // Overlays: normal selection, rectangular column selection, brace match, primary & multi carets
      let overlays = '';
      if (cache.colSel) {
        const rMin = Math.min(cache.colSel.r1, cache.colSel.r2);
        const rMax = Math.max(cache.colSel.r1, cache.colSel.r2);
        if (lineIdx >= rMin && lineIdx <= rMax) {
          const cMin = Math.min(cache.colSel.c1, cache.colSel.c2);
          const cMax = Math.max(cache.colSel.c1, cache.colSel.c2);
          const leftPx = 10 + cMin * cw;
          const widthPx = Math.max(2, (cMax - cMin) * cw);
          overlays += `<span class="lt-col-sel-span" style="left:${leftPx.toFixed(1)}px;width:${widthPx.toFixed(1)}px"></span>`;
        }
      } else if (cache.sel) {
        let { r1, c1, r2, c2 } = cache.sel;
        if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
        if (lineIdx >= r1 && lineIdx <= r2 && (r1 !== r2 || c1 !== c2)) {
          const sc = (lineIdx === r1) ? c1 : 0;
          const ec = (lineIdx === r2) ? c2 : Math.max(rawLine.length, 1);
          const leftPx = 10 + sc * cw;
          const widthPx = Math.max(4, (ec - sc) * cw);
          overlays += `<span class="lt-sel-span" style="left:${leftPx.toFixed(1)}px;width:${widthPx.toFixed(1)}px"></span>`;
        }
      }

      if (braceMatch) {
        if (braceMatch.from.line === lineIdx) {
          overlays += `<span class="lt-brace-hl" style="position:absolute;left:${(10 + braceMatch.from.col * cw).toFixed(1)}px;width:${cw.toFixed(1)}px;height:100%;top:0;pointer-events:none"></span>`;
        }
        if (braceMatch.to.line === lineIdx) {
          overlays += `<span class="lt-brace-hl" style="position:absolute;left:${(10 + braceMatch.to.col * cw).toFixed(1)}px;width:${cw.toFixed(1)}px;height:100%;top:0;pointer-events:none"></span>`;
        }
      }

      if (isCaretRow) {
        const caretLeft = 10 + Math.min(curCol0, rawLine.length + 12) * cw;
        overlays += `<span class="lt-caret" style="left:${caretLeft.toFixed(1)}px"></span>`;
      }
      if (isFocusedPane && cache.extraCarets && cache.extraCarets.length) {
        for (const ec of cache.extraCarets) {
          if (ec.line === lineIdx) {
            overlays += `<span class="lt-caret extra" style="left:${(10 + ec.col * cw).toFixed(1)}px"></span>`;
          }
        }
      }

      rowsHtml.push(`
        <div class="lt-row ${isCaretRow ? 'caret-row' : ''} ${isBm ? 'bm-row' : ''}" data-line="${lineIdx}">
          <div class="lt-gutter">
            ${S.prefs.showBookmarkMargin ? `<span class="lt-bm-slot" data-bm-line="${lineNo}" title="Toggle Bookmark">${isBm ? '<span class="lt-bm-sphere"></span>' : ''}</span>` : ''}
            ${S.prefs.showLineNumbers ? `<span class="lt-lineno">${lineNo}</span>` : ''}
            ${S.prefs.showChangeHistory ? `<span class="lt-chg-bar ${isMod ? 'mod' : (isSaved ? 'saved' : '')}"></span>` : ''}
            ${S.prefs.showFoldMargin ? `<span class="lt-fold-slot" ${hasFold ? `data-fold-line="${lineIdx}"` : ''}>${hasFold ? `<span class="lt-fold-box">${isFolded ? '+' : '&minus;'}</span>` : ''}</span>` : ''}
          </div>
          <div class="lt-code-cell ${S.prefs.wordWrap ? 'wrap' : ''} ${S.prefs.showIndentGuides ? 'indent-guides' : ''}">${overlays}${codeHtml}</div>
        </div>
      `);
    }

    return {
      totalHeight: Math.max(totalVis * rowH + 40, viewportH || 400),
      offsetY: firstVis * rowH,
      html: rowsHtml.join('')
    };
  }

  function renderHexPane(tab) {
    const raw = tab.content || '';
    const bytes = new TextEncoder().encode(raw);
    const maxBytes = Math.min(bytes.length, 4096);
    const rows = [];
    const hx = '0123456789ABCDEF';
    for (let base = 0; base < maxBytes; base += 16) {
      const off = base.toString(16).toUpperCase().padStart(8, '0');
      let hexStr = '';
      let ascStr = '';
      for (let k = 0; k < 16; k++) {
        if (k === 8) hexStr += ' ';
        if (base + k < bytes.length) {
          const b = bytes[base + k];
          hexStr += hx[(b >> 4) & 0xF] + hx[b & 0xF] + ' ';
          const ch = (b >= 32 && b < 127) ? String.fromCharCode(b) : '.';
          ascStr += (ch === '<' ? '&lt;' : (ch === '>' ? '&gt;' : (ch === '&' ? '&amp;' : ch)));
        } else {
          hexStr += '   ';
          ascStr += ' ';
        }
      }
      rows.push(`
        <div class="lt-hex-row">
          <span class="lt-hex-off">${off}</span>
          <span class="lt-hex-bytes">${hexStr}</span>
          <span class="lt-hex-asc">${ascStr}</span>
        </div>
      `);
    }
    return `
      <div class="lt-hex-view">
        <div class="lt-hex-hdr">
          <span>OFFSET</span>
          <span>00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
          <span style="padding-left:10px">ASCII (${bytes.length.toLocaleString()} B)</span>
        </div>
        ${rows.join('')}
      </div>
    `;
  }

  function renderPane(S, tab, paneIdx, cache) {
    if (!tab) {
      return `<div class="lt-editor-pane"><div style="padding:24px;color:var(--fg-muted)">No open tab</div></div>`;
    }
    const subHdr = S.session.splitMode !== 'single' ? `
      <div class="lt-pane-subhdr ${S.session.activePane === paneIdx ? 'focused' : ''}" data-focus-pane="${paneIdx}">
        <span><strong>View ${paneIdx}</strong> &bull; ${LTextSyntax.escHtml(tab.title)} (${tab.language})</span>
        <span>Ln ${tab.cursorLine || 1}, Col ${tab.cursorCol || 1}</span>
      </div>
    ` : '';

    if (tab.hexMode) {
      return `<div class="lt-editor-pane" data-pane-box="${paneIdx}">${subHdr}${renderHexPane(tab)}</div>`;
    }

    const initScroll = tab.scrollTop || 0;
    const vp = renderVisibleRowsHtml(S, tab, paneIdx, cache, initScroll, 760);

    return `
      <div class="lt-editor-pane" data-pane-box="${paneIdx}">
        ${subHdr}
        <div class="lt-scintilla-scroll" data-pane="${paneIdx}">
          <div class="lt-scintilla-phantom" style="height:${vp.totalHeight}px">
            <div class="lt-scintilla-layer" style="transform:translateY(${vp.offsetY}px)">${vp.html}</div>
          </div>
        </div>
        ${paneIdx === 1 ? '<textarea id="lt-key-capture" class="lt-hidden-input" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>' : ''}
      </div>
    `;
  }

  function refreshPaneViewport(S, scrollEl) {
    const paneIdx = Number(scrollEl.dataset.pane || 1);
    const tab = LTextApp.activeTab(paneIdx);
    if (!tab || tab.hexMode) return;
    const cache = LTextApp.getTabCache(tab);
    tab.scrollTop = scrollEl.scrollTop;
    const vp = renderVisibleRowsHtml(S, tab, paneIdx, cache, scrollEl.scrollTop, scrollEl.clientHeight);
    const phantom = scrollEl.querySelector('.lt-scintilla-phantom');
    const layer = scrollEl.querySelector('.lt-scintilla-layer');
    if (phantom) phantom.style.height = vp.totalHeight + 'px';
    if (layer) {
      layer.style.transform = `translateY(${vp.offsetY}px)`;
      layer.innerHTML = vp.html;
    }
    if (paneIdx === 1 && window.LTextDocks && LTextDocks.updateMinimapLensOnly) {
      LTextDocks.updateMinimapLensOnly(S, scrollEl);
    }
  }

  function refreshVisible(S) {
    document.querySelectorAll('.lt-scintilla-scroll').forEach(el => refreshPaneViewport(S, el));
    if (window.LTextDocks && LTextDocks.updateMinimap) LTextDocks.updateMinimap(S);
  }

  function coordsToLineCol(S, scrollEl, tab, cache, clientX, clientY) {
    const rect = scrollEl.getBoundingClientRect();
    const rowH = rowHeightPx(S);
    const cw = charWidthPx(S);
    const y = clientY - rect.top + scrollEl.scrollTop;
    const visIdx = Math.max(0, Math.floor(y / rowH));
    const visMap = buildVisibleLineMap(tab, cache);
    const lineIdx = visMap
      ? visMap[Math.min(visIdx, visMap.length - 1)]
      : Math.min(visIdx, cache.lines.length - 1);

    const gutterEl = scrollEl.querySelector('.lt-gutter');
    const gutterW = gutterEl ? gutterEl.getBoundingClientRect().width : 76;
    const xInCode = Math.max(0, clientX - rect.left - gutterW - 10 + scrollEl.scrollLeft);
    const rawCol = Math.round(xInCode / cw);
    const maxCol = (cache.lines[lineIdx] || '').length;
    return { lineIdx, colIdx: Math.max(0, Math.min(rawCol, maxCol)), rawCol: Math.max(0, rawCol) };
  }

  function recordUndoSnapshot(tab, cache) {
    cache.undoStack.push({
      content: tab.content,
      cursorLine: tab.cursorLine,
      cursorCol: tab.cursorCol
    });
    if (cache.undoStack.length > 100) cache.undoStack.shift();
    cache.redoStack = [];
  }

  function commitLinesToTab(S, tab, cache, editedLineIdx = -1) {
    tab.content = cache.lines.join('\n');
    cache.rawRef = tab.content;
    cache.foldMap = LTextSyntax.computeFoldMap(cache.lines, tab.language);
    tab.dirty = true;
    if (editedLineIdx >= 0) cache.modLines.add(editedLineIdx);
    LTextApp.scheduleSessionSync();
  }

  function focusKeyInput() {
    const inp = document.getElementById('lt-key-capture');
    if (inp) inp.focus({ preventScroll: true });
  }

  function scrollCaretIntoView(S, paneIdx = S.session.activePane) {
    const scrollEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${paneIdx}"]`);
    const tab = LTextApp.activeTab(paneIdx);
    if (!scrollEl || !tab) return;
    const rowH = rowHeightPx(S);
    const targetY = Math.max(0, ((tab.cursorLine || 1) - 1) * rowH);
    if (targetY < scrollEl.scrollTop + rowH) {
      scrollEl.scrollTop = Math.max(0, targetY - rowH * 2);
    } else if (targetY > scrollEl.scrollTop + scrollEl.clientHeight - rowH * 2) {
      scrollEl.scrollTop = targetY - scrollEl.clientHeight + rowH * 3;
    }
    refreshPaneViewport(S, scrollEl);
  }

  function insertTextAtCursor(S, text) {
    const tab = LTextApp.activeTab();
    if (!tab || tab.readOnly || tab.hexMode) return;
    const cache = LTextApp.getTabCache(tab);
    recordUndoSnapshot(tab, cache);

    // Rectangular Column Mode Block Typing!
    if (cache.colSel) {
      const r1 = Math.min(cache.colSel.r1, cache.colSel.r2);
      const r2 = Math.max(cache.colSel.r1, cache.colSel.r2);
      const c1 = Math.min(cache.colSel.c1, cache.colSel.c2);
      const c2 = Math.max(cache.colSel.c1, cache.colSel.c2);
      for (let r = r1; r <= r2; r++) {
        let ln = cache.lines[r] || '';
        if (ln.length < c1) ln = ln.padEnd(c1, ' ');
        cache.lines[r] = ln.slice(0, c1) + text + ln.slice(c2);
        cache.modLines.add(r);
      }
      const nc = c1 + text.length;
      cache.colSel = { r1, r2, c1: nc, c2: nc };
      tab.cursorLine = r2 + 1;
      tab.cursorCol = nc + 1;
      commitLinesToTab(S, tab, cache);
      LTextApp.render();
      focusKeyInput();
      return;
    }

    // Replace active selection if present
    if (cache.sel) {
      deleteSelection(S, tab, cache);
    }

    const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
    const ln = cache.lines[r] || '';
    const c = Math.max(0, Math.min((tab.cursorCol || 1) - 1, ln.length));

    // Auto-close pairs
    const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
    if (S.prefs.autoClosePairs && text.length === 1 && pairs[text] && !cache.extraCarets.length) {
      const close = pairs[text];
      cache.lines[r] = ln.slice(0, c) + text + close + ln.slice(c);
      tab.cursorCol = c + 2;
      commitLinesToTab(S, tab, cache, r);
      LTextApp.render();
      focusKeyInput();
      return;
    }

    const parts = text.split('\n');
    if (parts.length === 1) {
      cache.lines[r] = ln.slice(0, c) + text + ln.slice(c);
      tab.cursorCol = c + text.length + 1;
      // Multi-caret simultaneous typing
      if (cache.extraCarets && cache.extraCarets.length) {
        for (const ec of cache.extraCarets) {
          if (ec.line !== r && cache.lines[ec.line] !== undefined) {
            const eln = cache.lines[ec.line];
            cache.lines[ec.line] = eln.slice(0, ec.col) + text + eln.slice(ec.col);
            ec.col += text.length;
            cache.modLines.add(ec.line);
          }
        }
      }
      commitLinesToTab(S, tab, cache, r);
    } else {
      const before = ln.slice(0, c);
      const after = ln.slice(c);
      const inserted = [before + parts[0], ...parts.slice(1, -1), parts[parts.length - 1] + after];
      cache.lines.splice(r, 1, ...inserted);
      tab.cursorLine = r + parts.length;
      tab.cursorCol = parts[parts.length - 1].length + 1;
      commitLinesToTab(S, tab, cache, r);
    }
    LTextApp.render();
    scrollCaretIntoView(S);
    focusKeyInput();
  }

  function deleteSelection(S, tab, cache) {
    if (!cache.sel) return;
    let { r1, c1, r2, c2 } = cache.sel;
    if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
    const head = (cache.lines[r1] || '').slice(0, c1);
    const tail = (cache.lines[r2] || '').slice(c2);
    cache.lines.splice(r1, r2 - r1 + 1, head + tail);
    cache.sel = null;
    tab.cursorLine = r1 + 1;
    tab.cursorCol = c1 + 1;
    cache.modLines.add(r1);
  }

  function bindEvents(S) {
    document.querySelectorAll('.lt-scintilla-scroll').forEach(scrollEl => {
      const paneIdx = Number(scrollEl.dataset.pane || 1);

      scrollEl.addEventListener('scroll', () => {
        refreshPaneViewport(S, scrollEl);
        if (!syncingScroll && S.session.splitMode !== 'single' && (S.prefs.syncScrollV || S.prefs.syncScrollH)) {
          const otherIdx = paneIdx === 1 ? 2 : 1;
          const otherEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${otherIdx}"]`);
          if (otherEl) {
            syncingScroll = true;
            if (S.prefs.syncScrollV) otherEl.scrollTop = scrollEl.scrollTop;
            if (S.prefs.syncScrollH) otherEl.scrollLeft = scrollEl.scrollLeft;
            refreshPaneViewport(S, otherEl);
            syncingScroll = false;
          }
        }
      }, { passive: true });

      scrollEl.addEventListener('mousedown', (e) => {
        const bmSlot = e.target.closest('[data-bm-line]');
        if (bmSlot) {
          e.preventDefault();
          const lineNo = Number(bmSlot.dataset.bmLine);
          const tab = LTextApp.activeTab(paneIdx);
          if (tab) {
            const bms = new Set(tab.bookmarks || []);
            if (bms.has(lineNo)) bms.delete(lineNo); else bms.add(lineNo);
            tab.bookmarks = [...bms].sort((a, b) => a - b);
            LTextApp.scheduleSessionSync();
            refreshPaneViewport(S, scrollEl);
          }
          return;
        }

        const foldEl = e.target.closest('[data-fold-line]');
        if (foldEl) {
          e.preventDefault();
          const fLine = Number(foldEl.dataset.foldLine);
          const tab = LTextApp.activeTab(paneIdx);
          if (tab) {
            const fs = new Set(tab.foldedLines || []);
            if (fs.has(fLine)) fs.delete(fLine); else fs.add(fLine);
            tab.foldedLines = [...fs].sort((a, b) => a - b);
            refreshPaneViewport(S, scrollEl);
          }
          return;
        }

        S.session.activePane = paneIdx;
        const tab = LTextApp.activeTab(paneIdx);
        if (!tab) return;
        const cache = LTextApp.getTabCache(tab);
        const pos = coordsToLineCol(S, scrollEl, tab, cache, e.clientX, e.clientY);

        if (e.altKey && e.shiftKey) {
          // Rectangular Column Mode!
          const rStart = (tab.cursorLine || 1) - 1;
          const cStart = (tab.cursorCol || 1) - 1;
          cache.colSel = { r1: rStart, c1: cStart, r2: pos.lineIdx, c2: pos.rawCol };
          cache.sel = null;
          dragState = { paneIdx, scrollEl, tab, cache, rectMode: true, r1: pos.lineIdx, c1: pos.rawCol };
          cache.colSel = { r1: pos.lineIdx, c1: pos.rawCol, r2: pos.lineIdx, c2: pos.rawCol };
        } else if ((e.metaKey || e.altKey) && !e.shiftKey) {
          // Multi-Caret Add!
          cache.extraCarets.push({ line: pos.lineIdx, col: pos.colIdx });
        } else if (e.shiftKey) {
          const r1 = (tab.cursorLine || 1) - 1;
          const c1 = (tab.cursorCol || 1) - 1;
          cache.sel = { r1, c1, r2: pos.lineIdx, c2: pos.colIdx, len: Math.abs(pos.colIdx - c1) };
          cache.colSel = null;
        } else {
          cache.sel = null;
          cache.colSel = null;
          cache.extraCarets = [];
          dragState = { paneIdx, scrollEl, tab, cache, rectMode: false, r1: pos.lineIdx, c1: pos.colIdx };
        }

        tab.cursorLine = pos.lineIdx + 1;
        tab.cursorCol = pos.colIdx + 1;
        refreshPaneViewport(S, scrollEl);
        focusKeyInput();
      });

      scrollEl.addEventListener('dblclick', (e) => {
        const tab = LTextApp.activeTab(paneIdx);
        if (!tab) return;
        const cache = LTextApp.getTabCache(tab);
        const pos = coordsToLineCol(S, scrollEl, tab, cache, e.clientX, e.clientY);
        const ln = cache.lines[pos.lineIdx] || '';
        let s = pos.colIdx, en = pos.colIdx;
        while (s > 0 && /\w/.test(ln[s - 1])) s--;
        while (en < ln.length && /\w/.test(ln[en])) en++;
        if (en > s) {
          cache.sel = { r1: pos.lineIdx, c1: s, r2: pos.lineIdx, c2: en, len: en - s };
          tab.cursorLine = pos.lineIdx + 1;
          tab.cursorCol = en + 1;
          LTextApp.render();
          focusKeyInput();
        }
      });
    });

    window.onmousemove = (e) => {
      if (!dragState) return;
      const { scrollEl, tab, cache, rectMode, r1, c1 } = dragState;
      const pos = coordsToLineCol(S, scrollEl, tab, cache, e.clientX, e.clientY);
      if (rectMode) {
        cache.colSel = { r1, c1, r2: pos.lineIdx, c2: pos.rawCol };
      } else if (pos.lineIdx !== r1 || pos.colIdx !== c1) {
        cache.sel = { r1, c1, r2: pos.lineIdx, c2: pos.colIdx, len: Math.abs(pos.colIdx - c1) };
      }
      tab.cursorLine = pos.lineIdx + 1;
      tab.cursorCol = (rectMode ? pos.rawCol : pos.colIdx) + 1;
      refreshPaneViewport(S, scrollEl);
    };

    window.onmouseup = () => {
      if (dragState) {
        dragState = null;
        LTextApp.render();
        focusKeyInput();
      }
    };

    const keyInp = document.getElementById('lt-key-capture');
    if (keyInp) {
      keyInp.oninput = () => {
        const val = keyInp.value;
        keyInp.value = '';
        if (val) insertTextAtCursor(S, val);
      };

      keyInp.onpaste = (e) => {
        e.preventDefault();
        const txt = (e.clipboardData || window.clipboardData).getData('text');
        if (txt) {
          if (!S.session.clipboardHistory.includes(txt)) {
            S.session.clipboardHistory.unshift(txt.slice(0, 2000));
            if (S.session.clipboardHistory.length > 25) S.session.clipboardHistory.pop();
          }
          insertTextAtCursor(S, txt.replace(/\r\n/g, '\n'));
        }
      };

      keyInp.onkeydown = (e) => {
        if (e.metaKey || e.ctrlKey) return;
        const tab = LTextApp.activeTab();
        if (!tab || tab.hexMode) return;
        const cache = LTextApp.getTabCache(tab);
        let r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
        let c = Math.max(0, (tab.cursorCol || 1) - 1);

        if (e.key === 'Enter') {
          e.preventDefault();
          const curLn = cache.lines[r] || '';
          const indent = S.prefs.autoIndent !== false ? ((curLn.match(/^\s+/) || [''])[0]) : '';
          insertTextAtCursor(S, '\n' + indent);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          const pad = S.prefs.replaceTabsBySpaces ? ' '.repeat(S.prefs.tabSize || 4) : '\t';
          insertTextAtCursor(S, pad);
        } else if (e.key === 'Backspace' && !tab.readOnly) {
          e.preventDefault();
          recordUndoSnapshot(tab, cache);
          if (cache.colSel) {
            insertTextAtCursor(S, '');
            return;
          }
          if (cache.sel) {
            deleteSelection(S, tab, cache);
            commitLinesToTab(S, tab, cache, tab.cursorLine - 1);
          } else if (c > 0) {
            const ln = cache.lines[r] || '';
            cache.lines[r] = ln.slice(0, c - 1) + ln.slice(c);
            tab.cursorCol = c;
            commitLinesToTab(S, tab, cache, r);
          } else if (r > 0) {
            const prevLen = (cache.lines[r - 1] || '').length;
            cache.lines[r - 1] = (cache.lines[r - 1] || '') + (cache.lines[r] || '');
            cache.lines.splice(r, 1);
            tab.cursorLine = r;
            tab.cursorCol = prevLen + 1;
            commitLinesToTab(S, tab, cache, r - 1);
          }
          LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          const origR = r, origC = c;
          if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
          else if (e.key === 'ArrowDown') r = Math.min(cache.lines.length - 1, r + 1);
          else if (e.key === 'ArrowLeft') {
            if (c > 0) c--;
            else if (r > 0) { r--; c = (cache.lines[r] || '').length; }
          } else if (e.key === 'ArrowRight') {
            const maxC = (cache.lines[r] || '').length;
            if (c < maxC) c++;
            else if (r + 1 < cache.lines.length) { r++; c = 0; }
          } else if (e.key === 'Home') c = 0;
          else if (e.key === 'End') c = (cache.lines[r] || '').length;

          if (!e.altKey) c = Math.min(c, (cache.lines[r] || '').length);

          if (e.altKey && e.shiftKey) {
            if (!cache.colSel) cache.colSel = { r1: origR, c1: origC, r2: r, c2: c };
            else { cache.colSel.r2 = r; cache.colSel.c2 = c; }
            cache.sel = null;
          } else if (e.shiftKey) {
            if (!cache.sel) cache.sel = { r1: origR, c1: origC, r2: r, c2: c, len: Math.abs(c - origC) };
            else { cache.sel.r2 = r; cache.sel.c2 = c; }
            cache.colSel = null;
          } else {
            cache.sel = null;
            cache.colSel = null;
          }
          tab.cursorLine = r + 1;
          tab.cursorCol = c + 1;
          LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        }
      };
    }
  }

  return {
    renderPane,
    bindEvents,
    refreshVisible,
    scrollCaretIntoView,
    insertTextAtCursor,
    recordUndoSnapshot,
    commitLinesToTab,
    focusKeyInput
  };
})();
