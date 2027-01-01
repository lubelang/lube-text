// editor_view.js - Super-Fast Virtualized O(visible) Scintilla Viewport, Pixel-Exact Caret/Selection, Clipboard, Column Mode, Hex View & Dual Split
window.LTextEditor = (() => {
  const CHAR_W_FACTOR = 0.602;
  let dragState = null;
  let syncingScroll = false;
  let measureCtx = null;
  const widthCache = new Map();

  function getFontSpec(S) {
    const zoomScale = (S.prefs.zoomPct || 100) / 100;
    const fsz = Math.max(9, Math.round((S.prefs.fontSize || 13) * zoomScale));
    const el = document.querySelector('.lt-scintilla-scroll');
    const cs = el ? getComputedStyle(el) : null;
    const fam = (cs && cs.fontFamily) || '"JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, monospace';
    return `${fsz}px ${fam}`;
  }

  function expandTabs(str, tabSize = 4) {
    if (!str || !str.includes('\t')) return str || '';
    let col = 0, out = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '\t') {
        const n = tabSize - (col % tabSize);
        out += ' '.repeat(n);
        col += n;
      } else {
        out += ch;
        const cp = ch.codePointAt(0);
        if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < str.length) {
          out += str[++i];
        }
        col++;
      }
    }
    return out;
  }

  function measureSlicePx(str, col0, S, fontSpec) {
    if (!str || col0 <= 0) return 0;
    const sub = expandTabs(str.slice(0, col0), S.prefs.tabSize || 4);
    if (!sub) return 0;
    if (!measureCtx) {
      const cvs = document.createElement('canvas');
      measureCtx = cvs.getContext('2d');
    }
    const spec = fontSpec || getFontSpec(S);
    if (measureCtx) {
      measureCtx.font = spec;
      const cacheKey = spec + '\0' + sub;
      let w = widthCache.get(cacheKey);
      if (w == null) {
        w = measureCtx.measureText(sub).width;
        if (widthCache.size > 4000) widthCache.clear();
        widthCache.set(cacheKey, w);
      }
      return w;
    }
    const zoomScale = (S.prefs.zoomPct || 100) / 100;
    const fsz = Math.max(9, Math.round((S.prefs.fontSize || 13) * zoomScale));
    return sub.length * fsz * CHAR_W_FACTOR;
  }

  function stepColLeft(line, col0) {
    if (col0 <= 0) return 0;
    let c = Math.min(col0, line.length) - 1;
    if (c > 0) {
      const lo = line.charCodeAt(c);
      const hi = line.charCodeAt(c - 1);
      if (lo >= 0xDC00 && lo <= 0xDFFF && hi >= 0xD800 && hi <= 0xDBFF) c--;
    }
    return Math.max(0, c);
  }

  function stepColRight(line, col0) {
    if (col0 >= line.length) return line.length;
    let c = col0 + 1;
    if (c < line.length) {
      const hi = line.charCodeAt(col0);
      const lo = line.charCodeAt(col0 + 1);
      if (hi >= 0xD800 && hi <= 0xDBFF && lo >= 0xDC00 && lo <= 0xDFFF) c++;
    }
    return Math.min(line.length, c);
  }

  function prevWordCol(line, col0) {
    let i = Math.max(0, Math.min(col0, line.length));
    while (i > 0 && /\s/.test(line[i - 1])) i--;
    if (i > 0 && /\w/.test(line[i - 1])) while (i > 0 && /\w/.test(line[i - 1])) i--;
    else if (i > 0) while (i > 0 && !/\w|\s/.test(line[i - 1])) i--;
    return i;
  }

  function nextWordCol(line, col0) {
    let i = Math.max(0, Math.min(col0, line.length));
    if (i < line.length && /\w/.test(line[i])) while (i < line.length && /\w/.test(line[i])) i++;
    else if (i < line.length && !/\s/.test(line[i])) while (i < line.length && !/\w|\s/.test(line[i])) i++;
    while (i < line.length && /\s/.test(line[i])) i++;
    return i;
  }

  function xToCol(line, localX, S, fontSpec) {
    if (!line || localX <= 0) return 0;
    let lo = 0, hi = line.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measureSlicePx(line, mid, S, fontSpec) <= localX) lo = mid;
      else hi = mid - 1;
    }
    const leftPx = measureSlicePx(line, lo, S, fontSpec);
    const nextCol = stepColRight(line, lo);
    if (nextCol > lo) {
      const rightPx = measureSlicePx(line, nextCol, S, fontSpec);
      if (Math.abs(localX - rightPx) < Math.abs(localX - leftPx)) lo = nextCol;
    }
    if (lo > 0 && lo < line.length) {
      const code = line.charCodeAt(lo);
      const prev = line.charCodeAt(lo - 1);
      if (code >= 0xDC00 && code <= 0xDFFF && prev >= 0xD800 && prev <= 0xDBFF) lo--;
    }
    return lo;
  }

  function charWidthPx(S) {
    return measureSlicePx('M', 1, S, getFontSpec(S)) || (Math.max(9, Math.round((S.prefs.fontSize || 13) * ((S.prefs.zoomPct || 100) / 100))) * CHAR_W_FACTOR);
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

  function visibleIndexOfLine(tab, cache, lineIdx) {
    const visMap = buildVisibleLineMap(tab, cache);
    if (!visMap) return lineIdx;
    const exact = visMap.indexOf(lineIdx);
    if (exact >= 0) return exact;
    for (let k = visMap.length - 1; k >= 0; k--) {
      if (visMap[k] <= lineIdx) return k;
    }
    return 0;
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
    const fontSpec = getFontSpec(S);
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
          const leftPx = 10 + (cMin <= rawLine.length ? measureSlicePx(rawLine, cMin, S, fontSpec) : (measureSlicePx(rawLine, rawLine.length, S, fontSpec) + (cMin - rawLine.length) * cw));
          const rightPx = 10 + (cMax <= rawLine.length ? measureSlicePx(rawLine, cMax, S, fontSpec) : (measureSlicePx(rawLine, rawLine.length, S, fontSpec) + (cMax - rawLine.length) * cw));
          const widthPx = Math.max(2, rightPx - leftPx);
          overlays += `<span class="lt-col-sel-span" style="left:${leftPx.toFixed(1)}px;width:${widthPx.toFixed(1)}px"></span>`;
        }
      } else if (cache.sel) {
        let { r1, c1, r2, c2 } = cache.sel;
        if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
        if (lineIdx >= r1 && lineIdx <= r2 && (r1 !== r2 || c1 !== c2)) {
          const sc = (lineIdx === r1) ? Math.min(c1, rawLine.length) : 0;
          const ec = (lineIdx === r2) ? Math.min(c2, rawLine.length) : rawLine.length;
          const leftPx = 10 + measureSlicePx(rawLine, sc, S, fontSpec);
          const rightPx = 10 + measureSlicePx(rawLine, ec, S, fontSpec);
          const widthPx = Math.max(4, (ec > sc ? (rightPx - leftPx) : 6));
          overlays += `<span class="lt-sel-span" style="left:${leftPx.toFixed(1)}px;width:${widthPx.toFixed(1)}px"></span>`;
        }
      }

      if (braceMatch) {
        if (braceMatch.from.line === lineIdx) {
          const bx = 10 + measureSlicePx(rawLine, braceMatch.from.col, S, fontSpec);
          const bw = Math.max(4, measureSlicePx(rawLine, braceMatch.from.col + 1, S, fontSpec) - measureSlicePx(rawLine, braceMatch.from.col, S, fontSpec));
          overlays += `<span class="lt-brace-hl" style="position:absolute;left:${bx.toFixed(1)}px;width:${bw.toFixed(1)}px;height:100%;top:0;pointer-events:none"></span>`;
        }
        if (braceMatch.to.line === lineIdx) {
          const bx = 10 + measureSlicePx(rawLine, braceMatch.to.col, S, fontSpec);
          const bw = Math.max(4, measureSlicePx(rawLine, braceMatch.to.col + 1, S, fontSpec) - measureSlicePx(rawLine, braceMatch.to.col, S, fontSpec));
          overlays += `<span class="lt-brace-hl" style="position:absolute;left:${bx.toFixed(1)}px;width:${bw.toFixed(1)}px;height:100%;top:0;pointer-events:none"></span>`;
        }
      }

      if (isCaretRow) {
        const clampedCol = Math.min(curCol0, rawLine.length);
        const caretLeft = 10 + measureSlicePx(rawLine, clampedCol, S, fontSpec) + Math.max(0, curCol0 - rawLine.length) * cw;
        overlays += `<span class="lt-caret" style="left:${caretLeft.toFixed(1)}px"></span>`;
      }
      if (isFocusedPane && cache.extraCarets && cache.extraCarets.length) {
        for (const ec of cache.extraCarets) {
          if (ec.line === lineIdx) {
            const exLeft = 10 + measureSlicePx(rawLine, Math.min(ec.col, rawLine.length), S, fontSpec);
            overlays += `<span class="lt-caret extra" style="left:${exLeft.toFixed(1)}px"></span>`;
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
            <div class="lt-scintilla-layer ${S.prefs.wordWrap ? 'wrap-layer' : ''}" style="transform:translateY(${vp.offsetY}px)">${vp.html}</div>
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

  function syncHiddenInputPosition(S) {
    const inp = document.getElementById('lt-key-capture');
    const scrollEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${S.session.activePane || 1}"]`);
    const tab = LTextApp.activeTab();
    if (!inp || !scrollEl || !tab) return;
    const cache = LTextApp.getTabCache(tab);
    const rect = scrollEl.getBoundingClientRect();
    const rowH = rowHeightPx(S);
    const lineIdx = Math.max(0, (tab.cursorLine || 1) - 1);
    const visIdx = visibleIndexOfLine(tab, cache, lineIdx);
    const col0 = Math.max(0, (tab.cursorCol || 1) - 1);
    const rawLine = cache.lines[lineIdx] || '';
    const gutterEl = scrollEl.querySelector('.lt-gutter');
    const gutterW = gutterEl ? gutterEl.getBoundingClientRect().width : 76;
    const topPx = Math.max(rect.top, Math.min(rect.bottom - rowH, rect.top + visIdx * rowH - scrollEl.scrollTop));
    const leftPx = Math.max(rect.left + gutterW, Math.min(rect.right - 8, rect.left + gutterW + 10 + measureSlicePx(rawLine, Math.min(col0, rawLine.length), S, getFontSpec(S)) - scrollEl.scrollLeft));
    inp.style.left = Math.round(leftPx) + 'px';
    inp.style.top = Math.round(topPx) + 'px';
  }

  function coordsToLineCol(S, scrollEl, tab, cache, clientX, clientY) {
    const rect = scrollEl.getBoundingClientRect();
    const rowH = rowHeightPx(S);
    const cw = charWidthPx(S);
    const fontSpec = getFontSpec(S);
    const y = clientY - rect.top + scrollEl.scrollTop;
    const visIdx = Math.max(0, Math.floor(y / rowH));
    const visMap = buildVisibleLineMap(tab, cache);
    const lineIdx = visMap
      ? visMap[Math.min(visIdx, Math.max(0, visMap.length - 1))]
      : Math.min(visIdx, Math.max(0, cache.lines.length - 1));

    const gutterEl = scrollEl.querySelector('.lt-gutter');
    const gutterW = gutterEl ? gutterEl.getBoundingClientRect().width : 76;
    const rowEl = scrollEl.querySelector(`.lt-row[data-line="${lineIdx}"] .lt-code-cell`);
    let xInCode = 0;
    if (clientX > rect.left + gutterW) {
      if (rowEl) {
        xInCode = Math.max(0, clientX - rowEl.getBoundingClientRect().left - 10);
      } else {
        xInCode = Math.max(0, clientX - rect.left - gutterW - 10 + scrollEl.scrollLeft);
      }
    }
    const line = cache.lines[lineIdx] || '';
    const colIdx = xToCol(line, xInCode, S, fontSpec);
    const endX = measureSlicePx(line, line.length, S, fontSpec);
    const rawCol = xInCode > endX ? line.length + Math.round((xInCode - endX) / cw) : colIdx;
    return { lineIdx, colIdx, rawCol: Math.max(0, rawCol) };
  }

  function recordUndoSnapshot(tab, cache) {
    cache.undoStack.push({
      content: tab.content,
      cursorLine: tab.cursorLine,
      cursorCol: tab.cursorCol,
      sel: cache.sel ? Object.assign({}, cache.sel) : null
    });
    if (cache.undoStack.length > 200) cache.undoStack.shift();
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
    if (inp) {
      if (window.LTextApp && window.LTextApp.S) syncHiddenInputPosition(window.LTextApp.S);
      inp.focus({ preventScroll: true });
    }
  }

  function deleteActiveSelection(S, tab, cache) {
    if (cache.colSel) {
      const r1 = Math.min(cache.colSel.r1, cache.colSel.r2);
      const r2 = Math.max(cache.colSel.r1, cache.colSel.r2);
      const c1 = Math.min(cache.colSel.c1, cache.colSel.c2);
      const c2 = Math.max(cache.colSel.c1, cache.colSel.c2);
      for (let r = r1; r <= r2; r++) {
        const ln = cache.lines[r] || '';
        cache.lines[r] = ln.slice(0, c1) + ln.slice(c2);
        cache.modLines.add(r);
      }
      cache.colSel = null;
      tab.cursorLine = r1 + 1;
      tab.cursorCol = c1 + 1;
      return;
    }
    deleteSelection(S, tab, cache);
  }

  function scrollCaretIntoView(S, paneIdx = S.session.activePane) {
    const scrollEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${paneIdx}"]`);
    const tab = LTextApp.activeTab(paneIdx);
    if (!scrollEl || !tab) return;
    const cache = LTextApp.getTabCache(tab);
    const rowH = rowHeightPx(S);
    const lineIdx = Math.max(0, (tab.cursorLine || 1) - 1);
    const visIdx = visibleIndexOfLine(tab, cache, lineIdx);
    const targetY = visIdx * rowH;
    if (targetY < scrollEl.scrollTop + rowH) {
      scrollEl.scrollTop = Math.max(0, targetY - rowH * 2);
    } else if (targetY > scrollEl.scrollTop + scrollEl.clientHeight - rowH * 2) {
      scrollEl.scrollTop = targetY - scrollEl.clientHeight + rowH * 3;
    }
    const rawLine = cache.lines[lineIdx] || '';
    const col0 = Math.max(0, Math.min((tab.cursorCol || 1) - 1, rawLine.length));
    const caretX = measureSlicePx(rawLine, col0, S, getFontSpec(S));
    const gutterEl = scrollEl.querySelector('.lt-gutter');
    const codeW = Math.max(80, (scrollEl.clientWidth || 600) - (gutterEl ? gutterEl.getBoundingClientRect().width : 76) - 24);
    if (caretX < scrollEl.scrollLeft + 12) {
      scrollEl.scrollLeft = Math.max(0, caretX - 24);
    } else if (caretX > scrollEl.scrollLeft + codeW - 16) {
      scrollEl.scrollLeft = Math.max(0, caretX - codeW + 32);
    }
    tab.scrollTop = scrollEl.scrollTop;
    tab.scrollLeft = scrollEl.scrollLeft;
    refreshPaneViewport(S, scrollEl);
    syncHiddenInputPosition(S);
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

    const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
    if (S.macroRecording && !S._replayingMacro) {
      S.recordedSteps.push({ op: 'insertText', text });
    }

    // Wrap active selection cleanly when typing an opening delimiter with autoClosePairs enabled
    if (S.prefs.autoClosePairs && text.length === 1 && pairs[text] && !cache.extraCarets.length && cache.sel) {
      let { r1, c1, r2, c2 } = cache.sel;
      if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
      if (r1 !== r2 || c1 !== c2) {
        const close = pairs[text];
        const firstLn = cache.lines[r1] || '';
        cache.lines[r1] = firstLn.slice(0, c1) + text + firstLn.slice(c1);
        const endCol = (r1 === r2) ? (c2 + 1) : c2;
        const lastLn = cache.lines[r2] || '';
        cache.lines[r2] = lastLn.slice(0, endCol) + close + lastLn.slice(endCol);
        cache.sel = { r1, c1: c1 + 1, r2, c2: endCol, len: Math.abs(endCol - (c1 + 1)) };
        tab.cursorLine = r2 + 1;
        tab.cursorCol = endCol + 1;
        commitLinesToTab(S, tab, cache, r1);
        if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
        else LTextApp.render();
        scrollCaretIntoView(S);
        focusKeyInput();
        return;
      }
    }

    // Replace active selection if present
    if (cache.sel) {
      deleteSelection(S, tab, cache);
    }

    const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
    const ln = cache.lines[r] || '';
    const c = Math.max(0, Math.min((tab.cursorCol || 1) - 1, ln.length));

    // Overtype closing delimiter if caret is already before matching closer
    if (S.prefs.autoClosePairs && text.length === 1 && !cache.extraCarets.length && ln[c] === text &&
        (text === ')' || text === ']' || text === '}' || ((text === '"' || text === "'") && c > 0))) {
      tab.cursorCol = c + 2;
      if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
      else LTextApp.render();
      scrollCaretIntoView(S);
      focusKeyInput();
      return;
    }

    // Auto-close pairs on empty insertion
    if (S.prefs.autoClosePairs && text.length === 1 && pairs[text] && !cache.extraCarets.length) {
      const nextCh = ln[c] || '';
      const prevCh = c > 0 ? ln[c - 1] : '';
      const isQuote = text === '"' || text === "'";
      if (!/[A-Za-z0-9_]/.test(nextCh) && (!isQuote || !/[A-Za-z0-9_'"]/.test(prevCh))) {
        const close = pairs[text];
        cache.lines[r] = ln.slice(0, c) + text + close + ln.slice(c);
        tab.cursorCol = c + 2;
        commitLinesToTab(S, tab, cache, r);
        if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
        else LTextApp.render();
        scrollCaretIntoView(S);
        focusKeyInput();
        return;
      }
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
    if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
    else LTextApp.render();
    scrollCaretIntoView(S);
    focusKeyInput();
  }

  function indentLines(S, tab, cache, outdent = false) {
    if (!tab || tab.readOnly || tab.hexMode) return;
    LTextEditor.recordUndoSnapshot(tab, cache);
    const sz = S.prefs.tabSize || 4;
    const pad = S.prefs.replaceTabsBySpaces ? ' '.repeat(sz) : '\t';
    let r1 = (tab.cursorLine || 1) - 1;
    let r2 = r1;
    if (cache.sel) {
      r1 = Math.min(cache.sel.r1, cache.sel.r2);
      r2 = Math.max(cache.sel.r1, cache.sel.r2);
      const endC = (cache.sel.r1 > cache.sel.r2 || (cache.sel.r1 === cache.sel.r2 && cache.sel.c1 > cache.sel.c2)) ? cache.sel.c1 : cache.sel.c2;
      if (r2 > r1 && endC === 0) r2--;
    }
    for (let r = r1; r <= r2; r++) {
      const ln = cache.lines[r] || '';
      if (outdent) {
        if (ln.startsWith('\t')) cache.lines[r] = ln.slice(1);
        else {
          const m = ln.match(new RegExp(`^ {1,${sz}}`));
          if (m) cache.lines[r] = ln.slice(m[0].length);
        }
      } else {
        cache.lines[r] = pad + ln;
      }
      cache.modLines.add(r);
    }
    commitLinesToTab(S, tab, cache, r1);
    if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
    else LTextApp.render();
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
        tabScrollUpdate(S, scrollEl, paneIdx);
      }, { passive: true });

      scrollEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        S.session.activePane = paneIdx;
        const tab = LTextApp.activeTab(paneIdx);
        const cache = tab ? LTextApp.getTabCache(tab) : null;
        if (tab && cache && !cache.sel && !cache.colSel) {
          const pos = coordsToLineCol(S, scrollEl, tab, cache, e.clientX, e.clientY);
          tab.cursorLine = pos.lineIdx + 1;
          tab.cursorCol = pos.colIdx + 1;
          refreshPaneViewport(S, scrollEl);
        }
        if (window.LTextApp && LTextApp.showContextMenu) {
          LTextApp.showContextMenu(e.clientX, e.clientY, [
            { label: 'Undo', key: 'Cmd+Z', cmd: 'edit.undo' },
            { label: 'Redo', key: 'Cmd+Shift+Z', cmd: 'edit.redo' },
            { sep: true },
            { label: 'Cut', key: 'Cmd+X', cmd: 'edit.cut' },
            { label: 'Copy', key: 'Cmd+C', cmd: 'edit.copy' },
            { label: 'Paste', key: 'Cmd+V', cmd: 'edit.paste' },
            { label: 'Select All', key: 'Cmd+A', cmd: 'edit.selectAll' },
            { sep: true },
            { label: 'Duplicate Line', key: 'Cmd+D', cmd: 'edit.duplicateLine' },
            { label: 'Toggle Line Comment', key: 'Cmd+/', cmd: 'edit.toggleComment' },
            { label: 'Toggle Bookmark', key: 'Ctrl+F2', cmd: 'bookmark.toggle' },
            { sep: true },
            { label: 'UPPERCASE', key: 'Cmd+Shift+U', cmd: 'edit.upperCase' },
            { label: 'lowercase', key: 'Cmd+U', cmd: 'edit.lowerCase' }
          ]);
        }
      });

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

        if (e.button !== 0) return;
        S.session.activePane = paneIdx;
        const tab = LTextApp.activeTab(paneIdx);
        if (!tab) return;
        const cache = LTextApp.getTabCache(tab);
        const pos = coordsToLineCol(S, scrollEl, tab, cache, e.clientX, e.clientY);

        if (e.detail >= 4) {
          LTextApp.execCommand('edit.selectAll');
          return;
        }
        if (e.detail === 3) {
          const len = (cache.lines[pos.lineIdx] || '').length;
          cache.sel = { r1: pos.lineIdx, c1: 0, r2: pos.lineIdx, c2: len, len };
          cache.colSel = null;
          tab.cursorLine = pos.lineIdx + 1;
          tab.cursorCol = len + 1;
          refreshPaneViewport(S, scrollEl);
          if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
          focusKeyInput();
          return;
        }
        if (e.detail === 2) {
          const ln = cache.lines[pos.lineIdx] || '';
          let s = pos.colIdx, en = pos.colIdx;
          while (s > 0 && /\w/.test(ln[s - 1])) s--;
          while (en < ln.length && /\w/.test(ln[en])) en++;
          if (en > s) {
            cache.sel = { r1: pos.lineIdx, c1: s, r2: pos.lineIdx, c2: en, len: en - s };
            cache.colSel = null;
            tab.cursorLine = pos.lineIdx + 1;
            tab.cursorCol = en + 1;
            refreshPaneViewport(S, scrollEl);
            if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
            focusKeyInput();
            return;
          }
        }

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
        if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
        focusKeyInput();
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
        if (window.LTextApp && LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome();
        else LTextApp.render();
        focusKeyInput();
      }
    };

    const keyInp = document.getElementById('lt-key-capture');
    if (keyInp) {
      let isComposing = false;
      keyInp.addEventListener('compositionstart', () => { isComposing = true; });
      keyInp.addEventListener('compositionend', (e) => {
        isComposing = false;
        const val = (e && e.data != null && !keyInp.value) ? e.data : keyInp.value;
        keyInp.value = '';
        if (val) insertTextAtCursor(S, val.replace(/\r\n?/g, '\n'));
      });

      keyInp.oninput = (e) => {
        if (isComposing || (e && e.isComposing)) return;
        const val = keyInp.value;
        keyInp.value = '';
        if (val) insertTextAtCursor(S, val.replace(/\r\n?/g, '\n'));
      };

      keyInp.oncopy = (e) => {
        e.preventDefault();
        const tab = LTextApp.activeTab();
        if (!tab || !window.LTextCommands) return;
        const cache = LTextApp.getTabCache(tab);
        let txt = LTextCommands.getSelectedText(tab, cache);
        if (!txt && !cache.sel && !cache.colSel) {
          const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
          txt = (cache.lines[r] || '') + '\n';
        }
        if (txt) {
          if (e.clipboardData) e.clipboardData.setData('text/plain', txt);
          LTextCommands.pushClipHistory(S, txt);
          LTextCommands.setClipboardMirror(txt);
        }
      };

      keyInp.oncut = (e) => {
        e.preventDefault();
        const tab = LTextApp.activeTab();
        if (!tab || !window.LTextCommands) return;
        const cache = LTextApp.getTabCache(tab);
        const hasSel = Boolean(cache.sel || cache.colSel);
        let txt = LTextCommands.getSelectedText(tab, cache);
        if (!txt && !hasSel) {
          const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
          txt = (cache.lines[r] || '') + '\n';
        }
        if (txt) {
          if (e.clipboardData) e.clipboardData.setData('text/plain', txt);
          LTextCommands.pushClipHistory(S, txt);
          LTextCommands.setClipboardMirror(txt);
        }
        if (!tab.readOnly && !tab.hexMode && txt) {
          recordUndoSnapshot(tab, cache);
          if (hasSel) deleteActiveSelection(S, tab, cache);
          else {
            const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
            if (cache.lines.length > 1) { cache.lines.splice(r, 1); if (r >= cache.lines.length) tab.cursorLine = cache.lines.length; }
            else cache.lines[0] = '';
            tab.cursorCol = 1;
          }
          commitLinesToTab(S, tab, cache, Math.max(0, (tab.cursorLine || 1) - 1));
          if (LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome(); else LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        }
      };

      keyInp.onpaste = (e) => {
        e.preventDefault();
        const txt = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
        if (txt) {
          if (window.LTextCommands) LTextCommands.pushClipHistory(S, txt);
          insertTextAtCursor(S, txt.replace(/\r\n?/g, '\n'));
        } else {
          LTextApp.execCommand('edit.paste');
        }
      };

      keyInp.onkeydown = (e) => {
        if (isComposing || e.isComposing || e.keyCode === 229) return;
        const tab = LTextApp.activeTab();
        if (!tab || tab.hexMode) return;
        const cache = LTextApp.getTabCache(tab);
        const isMac = /Mac|iPhone|iPad/i.test((navigator && navigator.platform) || '');
        const meta = isMac ? (e.metaKey && !e.ctrlKey) : (e.metaKey || e.ctrlKey);
        const wordMod = isMac ? e.altKey : e.ctrlKey;
        if (meta && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', 'Delete'].includes(e.key)) return;
        if (e.ctrlKey && !isMac && !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', 'Delete', 'Home', 'End'].includes(e.key)) return;

        let r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
        let c = Math.max(0, Math.min((tab.cursorCol || 1) - 1, (cache.lines[r] || '').length));

        if (e.key === 'Enter' && !meta) {
          e.preventDefault();
          const curLn = cache.lines[r] || '';
          const indent = S.prefs.autoIndent !== false ? ((curLn.slice(0, c).match(/^\s+/) || [''])[0]) : '';
          insertTextAtCursor(S, '\n' + indent);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          if (e.shiftKey) indentLines(S, tab, cache, true);
          else if (cache.sel && cache.sel.r1 !== cache.sel.r2) indentLines(S, tab, cache, false);
          else {
            const pad = S.prefs.replaceTabsBySpaces ? ' '.repeat(S.prefs.tabSize || 4) : '\t';
            insertTextAtCursor(S, pad);
          }
        } else if (e.key === 'Backspace' && !tab.readOnly) {
          e.preventDefault();
          recordUndoSnapshot(tab, cache);
          if (cache.colSel || cache.sel) {
            deleteActiveSelection(S, tab, cache);
            commitLinesToTab(S, tab, cache, tab.cursorLine - 1);
          } else if (meta && c > 0) {
            const ln = cache.lines[r] || '';
            const lead = (ln.match(/^\s*/) || [''])[0].length;
            const cutCol = (c > lead && lead > 0) ? lead : 0;
            cache.lines[r] = ln.slice(0, cutCol) + ln.slice(c);
            tab.cursorCol = cutCol + 1;
            commitLinesToTab(S, tab, cache, r);
          } else if (wordMod && (c > 0 || r > 0)) {
            if (c > 0) {
              const ln = cache.lines[r] || '';
              const wc = prevWordCol(ln, c);
              cache.lines[r] = ln.slice(0, wc) + ln.slice(c);
              tab.cursorCol = wc + 1;
              commitLinesToTab(S, tab, cache, r);
            } else {
              const prevLen = (cache.lines[r - 1] || '').length;
              cache.lines[r - 1] = (cache.lines[r - 1] || '') + (cache.lines[r] || '');
              cache.lines.splice(r, 1);
              tab.cursorLine = r; tab.cursorCol = prevLen + 1;
              commitLinesToTab(S, tab, cache, r - 1);
            }
          } else if (c > 0) {
            const ln = cache.lines[r] || '';
            const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
            if (S.prefs.autoClosePairs && pairs[ln[c - 1]] === ln[c]) {
              cache.lines[r] = ln.slice(0, c - 1) + ln.slice(c + 1);
              tab.cursorCol = c;
              commitLinesToTab(S, tab, cache, r);
            } else {
              const nc = stepColLeft(ln, c);
              cache.lines[r] = ln.slice(0, nc) + ln.slice(c);
              tab.cursorCol = nc + 1;
              commitLinesToTab(S, tab, cache, r);
            }
          } else if (r > 0) {
            const prevLen = (cache.lines[r - 1] || '').length;
            cache.lines[r - 1] = (cache.lines[r - 1] || '') + (cache.lines[r] || '');
            cache.lines.splice(r, 1);
            tab.cursorLine = r;
            tab.cursorCol = prevLen + 1;
            commitLinesToTab(S, tab, cache, r - 1);
          }
          if (LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome(); else LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        } else if (e.key === 'Delete' && !tab.readOnly) {
          e.preventDefault();
          recordUndoSnapshot(tab, cache);
          const ln = cache.lines[r] || '';
          if (cache.colSel || cache.sel) {
            deleteActiveSelection(S, tab, cache);
            commitLinesToTab(S, tab, cache, tab.cursorLine - 1);
          } else if (meta) {
            cache.lines[r] = ln.slice(0, c);
            commitLinesToTab(S, tab, cache, r);
          } else if (wordMod && (c < ln.length || r + 1 < cache.lines.length)) {
            if (c < ln.length) {
              const wc = nextWordCol(ln, c);
              cache.lines[r] = ln.slice(0, c) + ln.slice(wc);
              commitLinesToTab(S, tab, cache, r);
            } else {
              cache.lines[r] = ln + (cache.lines[r + 1] || '');
              cache.lines.splice(r + 1, 1);
              commitLinesToTab(S, tab, cache, r);
            }
          } else if (c < ln.length) {
            const nc = stepColRight(ln, c);
            cache.lines[r] = ln.slice(0, c) + ln.slice(nc);
            commitLinesToTab(S, tab, cache, r);
          } else if (r + 1 < cache.lines.length) {
            cache.lines[r] = ln + (cache.lines[r + 1] || '');
            cache.lines.splice(r + 1, 1);
            commitLinesToTab(S, tab, cache, r);
          }
          if (LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome(); else LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
          e.preventDefault();
          const sel = cache.sel;
          const origR = sel ? sel.r1 : r;
          const origC = sel ? sel.c1 : c;
          const ln = cache.lines[r] || '';
          const scrollEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${S.session.activePane || 1}"]`);
          const pageRows = Math.max(5, Math.floor(((scrollEl && scrollEl.clientHeight) || 400) / rowHeightPx(S)) - 2);

          if (!e.shiftKey && sel && !meta && !wordMod && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            let { r1, c1, r2, c2 } = sel;
            if (r1 > r2 || (r1 === r2 && c1 > c2)) { [r1, r2] = [r2, r1]; [c1, c2] = [c2, c1]; }
            r = e.key === 'ArrowLeft' ? r1 : r2;
            c = e.key === 'ArrowLeft' ? c1 : c2;
          } else if (e.key === 'ArrowUp') {
            if (meta && isMac) { r = 0; c = 0; }
            else r = Math.max(0, r - 1);
          } else if (e.key === 'ArrowDown') {
            if (meta && isMac) { r = cache.lines.length - 1; c = (cache.lines[r] || '').length; }
            else r = Math.min(cache.lines.length - 1, r + 1);
          } else if (e.key === 'PageUp') {
            r = Math.max(0, r - pageRows);
          } else if (e.key === 'PageDown') {
            r = Math.min(cache.lines.length - 1, r + pageRows);
          } else if (e.key === 'ArrowLeft') {
            if (meta) { c = 0; }
            else if (wordMod) { if (c > 0) c = prevWordCol(ln, c); else if (r > 0) { r--; c = (cache.lines[r] || '').length; } }
            else if (c > 0) c = stepColLeft(ln, c);
            else if (r > 0) { r--; c = (cache.lines[r] || '').length; }
          } else if (e.key === 'ArrowRight') {
            if (meta) { c = ln.length; }
            else if (wordMod) { if (c < ln.length) c = nextWordCol(ln, c); else if (r + 1 < cache.lines.length) { r++; c = 0; } }
            else if (c < ln.length) c = stepColRight(ln, c);
            else if (r + 1 < cache.lines.length) { r++; c = 0; }
          } else if (e.key === 'Home') {
            if (e.ctrlKey && !isMac) { r = 0; c = 0; }
            else {
              const lead = (ln.match(/^\s*/) || [''])[0].length;
              c = (c === lead || lead === ln.length) ? 0 : lead;
            }
          } else if (e.key === 'End') {
            if (e.ctrlKey && !isMac) { r = cache.lines.length - 1; c = (cache.lines[r] || '').length; }
            else c = ln.length;
          }

          if (!e.altKey || !e.shiftKey) c = Math.min(c, (cache.lines[r] || '').length);

          if (e.altKey && e.shiftKey) {
            if (!cache.colSel) cache.colSel = { r1: r, c1: c, r2: r, c2: c };
            else { cache.colSel.r2 = r; cache.colSel.c2 = c; }
            cache.sel = null;
          } else if (e.shiftKey) {
            cache.sel = { r1: origR, c1: origC, r2: r, c2: c, len: Math.abs(c - origC) };
            cache.colSel = null;
          } else {
            cache.sel = null;
            cache.colSel = null;
          }
          tab.cursorLine = r + 1;
          tab.cursorCol = c + 1;
          if (LTextApp.refreshEditorChrome) LTextApp.refreshEditorChrome(); else LTextApp.render();
          scrollCaretIntoView(S);
          focusKeyInput();
        }
      };
    }
  }

  function tabScrollUpdate(S, scrollEl, paneIdx) {
    const tab = LTextApp.activeTab(paneIdx);
    if (tab) { tab.scrollTop = scrollEl.scrollTop; tab.scrollLeft = scrollEl.scrollLeft; }
    refreshPaneViewport(S, scrollEl);
    syncHiddenInputPosition(S);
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
  }

  return {
    renderPane,
    bindEvents,
    refreshVisible,
    scrollCaretIntoView,
    insertTextAtCursor,
    deleteActiveSelection,
    indentLines,
    recordUndoSnapshot,
    commitLinesToTab,
    focusKeyInput
  };
})();
