// docks_and_tools.js - Notepad++ Docks (Workspace, Document Map, Function List, Char Panel, NppExec), ComparePlus & Modals
window.LTextDocks = (() => {
  const expandedDirs = new Set();

  function renderTreeNodes(nodes, depth = 0, activePath = '') {
    if (!nodes || !nodes.length) return '';
    return nodes.map(n => {
      const pad = 8 + depth * 13;
      if (n.kind === 'dir') {
        const isOpen = depth === 0 || expandedDirs.has(n.path);
        return `
          <div>
            <div class="lt-tree-row" style="padding-left:${pad}px;font-weight:600" onclick="LTextDocks.toggleDir('${LTextSyntax.escHtml(n.path.replace(/\\/g, '/'))}')">
              <span style="color:var(--accent);width:10px">${isOpen ? '&#9662;' : '&#9656;'}</span>
              <span>${LTextSyntax.escHtml(n.name)}</span>
            </div>
            ${isOpen ? renderTreeNodes(n.children || [], depth + 1, activePath) : ''}
          </div>
        `;
      }
      const isAct = activePath && activePath === n.path;
      return `
        <div class="lt-tree-row ${isAct ? 'active' : ''}" style="padding-left:${pad + 6}px" onclick="LTextApp.execCommand('file.openPath', {path:'${LTextSyntax.escHtml(n.path.replace(/\\/g, '/'))}'})">
          <span style="color:var(--fg-muted);font-size:10px">&bull;</span>
          <span>${LTextSyntax.escHtml(n.name)}</span>
        </div>
      `;
    }).join('');
  }

  function renderLeftDock(S) {
    const mode = S.session.leftDock;
    if (!mode) return '';
    const cur = LTextApp.activeTab();

    if (mode === 'workspace') {
      const dirName = (S.session.workspaceDir || '').split('/').filter(Boolean).pop() || 'Workspace';
      return `
        <div class="lt-side-dock">
          <div class="lt-dock-hdr">
            <span>FOLDER AS WORKSPACE &bull; ${LTextSyntax.escHtml(dirName)}</span>
            <div style="display:flex;gap:4px">
              <button class="lt-btn" style="padding:1px 6px;font-size:10px" data-cmd="file.openWorkspace">Open</button>
              <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.leftDock='';LTextApp.render()">&times;</button>
            </div>
          </div>
          <div class="lt-dock-body" data-dock-scroll="left:workspace">
            ${renderTreeNodes(S.workspaceTree || [], 0, cur ? cur.filePath : '')}
          </div>
        </div>
      `;
    }

    if (mode === 'docList') {
      return `
        <div class="lt-side-dock">
          <div class="lt-dock-hdr">
            <span>DOCUMENT LIST (${(S.session.tabs || []).length})</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.leftDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="left:docList">
            ${(S.session.tabs || []).map(t => `
              <div class="lt-tree-row ${cur && cur.id === t.id ? 'active' : ''}" data-tab-id="${t.id}" style="justify-content:space-between">
                <span style="display:flex;align-items:center;gap:6px;overflow:hidden">
                  ${t.dirty ? LTextIcons.diskDirty : LTextIcons.diskClean}
                  <span>${LTextSyntax.escHtml(t.title)}</span>
                </span>
                <span class="lt-fn-badge">${LTextSyntax.escHtml(t.language)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }
    return '';
  }

  function renderRightDock(S) {
    const mode = S.session.rightDock;
    if (!mode) return '';
    const tab = LTextApp.activeTab();
    const cache = LTextApp.getTabCache(tab);

    if (mode === 'documentMap') {
      return `
        <div class="lt-side-dock right docmap-narrow">
          <div class="lt-dock-hdr">
            <span>DOCUMENT MAP</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.rightDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-docmap-wrap" id="lt-docmap-wrap" onclick="LTextDocks.onMinimapClick(event)">
            <canvas id="lt-docmap-canvas" class="lt-docmap-canvas"></canvas>
            <div id="lt-docmap-lens" class="lt-docmap-lens" style="top:2px;height:44px"></div>
          </div>
        </div>
      `;
    }

    if (mode === 'functionList') {
      const syms = tab ? LTextSyntax.extractFunctionList(cache.lines, tab.language) : [];
      return `
        <div class="lt-side-dock right">
          <div class="lt-dock-hdr">
            <span>FUNCTION LIST (${syms.length})</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.rightDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="right:functionList">
            ${syms.length ? syms.map(s => `
              <div class="lt-tree-row" onclick="LTextDocks.jumpToLine(${s.line})">
                <span class="lt-fn-badge">${LTextSyntax.escHtml(s.kind)}</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis">${LTextSyntax.escHtml(s.name)}</span>
                <span style="color:var(--fg-muted);font-size:10.5px">:${s.line}</span>
              </div>
            `).join('') : `<div style="padding:10px;color:var(--fg-muted)">No symbols detected in ${tab ? tab.language : 'buffer'}.</div>`}
          </div>
        </div>
      `;
    }

    if (mode === 'clipboard') {
      const items = S.session.clipboardHistory || [];
      return `
        <div class="lt-side-dock right">
          <div class="lt-dock-hdr">
            <span>CLIPBOARD HISTORY (${items.length})</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.rightDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="right:clipboard">
            ${items.map((txt, idx) => `
              <div class="lt-tree-row" onclick="LTextDocks.insertClipboardIdx(${idx})" title="Click to insert into editor">
                <span class="lt-fn-badge">#${idx + 1}</span>
                <span style="font-family:var(--ed-font);font-size:11px;overflow:hidden;text-overflow:ellipsis">${LTextSyntax.escHtml(txt.replace(/\n/g, ' ↵ '))}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (mode === 'charPanel') {
      const rows = [];
      const ctrlNames = ['NUL','SOH','STX','ETX','EOT','ENQ','ACK','BEL','BS','TAB','LF','VT','FF','CR','SO','SI','DLE','DC1','DC2','DC3','DC4','NAK','SYN','ETB','CAN','EM','SUB','ESC','FS','GS','RS','US','SPACE'];
      for (let c = 0; c < 128; c++) {
        const hex = c.toString(16).toUpperCase().padStart(2, '0');
        const label = c <= 32 ? ctrlNames[c] : (c === 127 ? 'DEL' : String.fromCharCode(c));
        rows.push(`<tr style="cursor:pointer" onclick="LTextDocks.insertAscii(${c})"><td>${c}</td><td class="mono-acc">0x${hex}</td><td class="mono-hi">${LTextSyntax.escHtml(label)}</td></tr>`);
      }
      return `
        <div class="lt-side-dock right">
          <div class="lt-dock-hdr">
            <span>CHARACTER PANEL (ASCII)</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.rightDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="right:charPanel">
            <table class="npp-ptable">
              <thead><tr><th>Dec</th><th>Hex</th><th>Char</th></tr></thead>
              <tbody>${rows.join('')}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (mode === 'pluginDock') {
      return `
        <div class="lt-side-dock right" style="width:320px">
          <div class="lt-dock-hdr">
            <span>${LTextSyntax.escHtml(S.pluginDockTitle || 'PLUGIN INSPECTOR')}</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.rightDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="right:pluginDock">${S.pluginDockHtml || ''}</div>
        </div>
      `;
    }
    return '';
  }

  function renderBottomDock(S) {
    const mode = S.session.bottomDock;
    if (!mode) return '';

    if (mode === 'searchResults') {
      return `
        <div class="lt-bottom-dock">
          <div class="lt-dock-hdr">
            <span>SEARCH RESULTS</span>
            <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.bottomDock='';LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dock-body" data-dock-scroll="bottom:searchResults">
            ${window.LTextSearch ? LTextSearch.renderResultsBody(S) : ''}
          </div>
        </div>
      `;
    }

    if (mode === 'nppExec') {
      return `
        <div class="lt-bottom-dock">
          <div class="lt-dock-hdr">
            <span>NPPEXEC CONSOLE &bull; C99 SUBPROCESS RUNNER</span>
            <div style="display:flex;gap:6px">
              <button class="lt-btn" style="padding:1px 7px;font-size:10.5px" onclick="LTextDocks.runNppExecPreset('/Volumes/1tb_External/dev/lube/lube --check src/main.lube && echo LUBE_SYNTAX_OK')">lube --check</button>
              <button class="lt-btn" style="padding:1px 7px;font-size:10.5px" onclick="LTextDocks.runNppExecPreset('cc --version | head -n 1 && ls -lh plugins_npp/*.dylib')">cc &amp; dylibs</button>
              <button class="lt-btn" style="padding:1px 6px;font-size:10px" onclick="LTextApp.S.session.bottomDock='';LTextApp.render()">&times;</button>
            </div>
          </div>
          <div class="lt-dock-body" data-dock-scroll="bottom:nppExec" style="display:flex;flex-direction:column;gap:6px">
            <div style="display:flex;gap:6px">
              <input id="lt-nppexec-inp" class="lt-input" type="text" value="${LTextSyntax.escHtml(S.nppExecCmd)}" onkeydown="if(event.key==='Enter')LTextDocks.runNppExec()" placeholder="Shell / compiler command (supports $(FULL_CURRENT_PATH), $(CURRENT_DIRECTORY))..." />
              <button class="lt-btn primary" onclick="LTextDocks.runNppExec()">Execute</button>
            </div>
            <pre data-dock-scroll="bottom:nppExec:out" style="flex:1;padding:8px;border-radius:5px;background:var(--bg-editor);border:1px solid var(--border-color);font-family:var(--ed-font);font-size:11.5px;overflow:auto;color:var(--fg-text);white-space:pre-wrap">${LTextSyntax.escHtml(S.nppExecOut || 'Ready. Press Execute or F6 to run commands in active workspace directory.')}</pre>
          </div>
        </div>
      `;
    }
    return '';
  }

  function renderCompareView(S) {
    const d = S.compareDiff;
    if (!d) return '';
    const st = d.stats || {};
    return `
      <div class="lt-diff-view">
        <div class="lt-diff-hdr">
          <div>
            <strong style="color:var(--accent)">ComparePlus Side-by-Side Myers/LCS Diff</strong>
            &nbsp;&bull;&nbsp; <span>${LTextSyntax.escHtml(d.leftTitle)}</span> &harr; <span>${LTextSyntax.escHtml(d.rightTitle)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;font-size:11.5px">
            <span style="color:#86efac">+${st.added || 0} added</span>
            <span style="color:#fca5a5">-${st.removed || 0} removed</span>
            <span style="color:#fcd34d">~${st.changed || 0} changed</span>
            <span style="color:var(--fg-muted)">=${st.unchanged || 0} equal (${(st.elapsedMs || 0).toFixed(2)} ms)</span>
            <button class="lt-btn" style="padding:2px 8px" onclick="LTextApp.S.compareDiff=null;LTextApp.render()">Close Diff</button>
          </div>
        </div>
        ${(d.rows || []).map(r => `
          <div class="lt-diff-row ${r.kind}">
            <span class="lt-diff-no">${r.leftNo || ''}</span>
            <span class="lt-diff-cell lt-diff-l">${LTextSyntax.escHtml(r.left || '')}</span>
            <span class="lt-diff-no">${r.rightNo || ''}</span>
            <span class="lt-diff-cell lt-diff-r">${LTextSyntax.escHtml(r.right || '')}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  // HiDPI Canvas Document Map Minimap Renderer
  function updateMinimap(S) {
    if (S.session.rightDock !== 'documentMap') return;
    const canvas = document.getElementById('lt-docmap-canvas');
    const wrap = document.getElementById('lt-docmap-wrap');
    if (!canvas || !wrap) return;
    const tab = LTextApp.activeTab();
    if (!tab) return;
    const cache = LTextApp.getTabCache(tab);

    const w = wrap.clientWidth || 160;
    const h = wrap.clientHeight || 600;
    const dpr = window.devicePixelRatio || 2;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const cs = getComputedStyle(document.documentElement);
    const cKw = cs.getPropertyValue('--tok-kw').trim() || '#569cd6';
    const cStr = cs.getPropertyValue('--tok-str').trim() || '#ce9178';
    const cCmt = cs.getPropertyValue('--tok-cmt').trim() || '#6a9955';
    const cTxt = cs.getPropertyValue('--fg-muted').trim() || '#7f8c9a';

    const lines = cache.lines;
    const total = lines.length;
    const maxRows = Math.floor((h - 8) / 3);
    const step = total > maxRows ? (total / maxRows) : 1;
    const drawCount = Math.min(total, maxRows);

    for (let r = 0; r < drawCount; r++) {
      const ln = lines[Math.floor(r * step)] || '';
      if (!ln) continue;
      const y = 4 + r * 3;
      const trimmed = ln.trimStart();
      const indent = Math.min(36, (ln.length - trimmed.length) * 1.4);
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*')) ctx.fillStyle = cCmt;
      else if (trimmed.includes('"') || trimmed.includes("'")) ctx.fillStyle = cStr;
      else if (/^(fn|imut|mut|static|int|void|return|if|for|while|def|class|const|let)\b/.test(trimmed)) ctx.fillStyle = cKw;
      else ctx.fillStyle = cTxt;

      const barW = Math.min(w - 12 - indent, Math.max(4, trimmed.length * 1.25));
      ctx.globalAlpha = 0.78;
      ctx.fillRect(6 + indent, y, barW, 1.8);
    }

    const scrollEl = document.querySelector('.lt-scintilla-scroll[data-pane="1"]');
    if (scrollEl) updateMinimapLensOnly(S, scrollEl);
  }

  function updateMinimapLensOnly(S, scrollEl) {
    const lens = document.getElementById('lt-docmap-lens');
    const wrap = document.getElementById('lt-docmap-wrap');
    if (!lens || !wrap || !scrollEl) return;
    const tab = LTextApp.activeTab(1);
    const cache = LTextApp.getTabCache(tab);
    const h = wrap.clientHeight || 600;
    const usedH = Math.min(h - 8, cache.lines.length * 3);
    const maxScroll = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
    const frac = Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll));
    const visFrac = Math.min(1, scrollEl.clientHeight / Math.max(1, scrollEl.scrollHeight));
    const lensH = Math.max(24, Math.round(usedH * visFrac));
    const topPx = Math.round(4 + frac * Math.max(0, usedH - lensH));
    lens.style.top = topPx + 'px';
    lens.style.height = lensH + 'px';
  }

  function onMinimapClick(ev) {
    const wrap = document.getElementById('lt-docmap-wrap');
    const scrollEl = document.querySelector('.lt-scintilla-scroll[data-pane="1"]');
    if (!wrap || !scrollEl) return;
    const rect = wrap.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    scrollEl.scrollTop = frac * Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
  }

  // Modal Dialogs: Column Editor, Plugins Admin, Style Configurator, UDL, Hash Generator, Macro Multi, Summary, Benchmark, Run, Goto, About
  function renderDialog(S) {
    const dlg = S.activeDialog;
    if (!dlg) return '';
    const d = S.dialogData || {};
    const tab = LTextApp.activeTab();
    const cache = LTextApp.getTabCache(tab);

    let title = '';
    let body = '';

    if (dlg === 'columnEditor') {
      title = 'Column / Multi-Line Editor (Alt+C)';
      body = `
        <div style="display:flex;gap:14px">
          <label class="lt-chk"><input type="radio" name="ce-m" ${d.mode === 'text' ? 'checked' : ''} onchange="LTextApp.S.dialogData.mode='text';LTextApp.render()" /> Text to Insert</label>
          <label class="lt-chk"><input type="radio" name="ce-m" ${d.mode !== 'text' ? 'checked' : ''} onchange="LTextApp.S.dialogData.mode='number';LTextApp.render()" /> Number Sequence to Insert</label>
        </div>
        ${d.mode === 'text' ? `
          <div class="lt-field-row">
            <label>Text :</label>
            <input id="lt-ce-txt" class="lt-input" type="text" value="${LTextSyntax.escHtml(d.text || '')}" placeholder="Prefix or column string..." onkeydown="if(event.key==='Enter'){event.preventDefault();LTextDocks.applyColumnEditor();}" />
          </div>
        ` : `
          <div class="lt-field-row"><label>Initial number :</label><input id="lt-ce-init" class="lt-input" type="number" value="${d.initNum ?? 1}" onkeydown="if(event.key==='Enter'){event.preventDefault();LTextDocks.applyColumnEditor();}" /></div>
          <div class="lt-field-row"><label>Increase by :</label><input id="lt-ce-step" class="lt-input" type="number" value="${d.stepNum ?? 1}" /></div>
          <div class="lt-field-row"><label>Repeat each :</label><input id="lt-ce-rep" class="lt-input" type="number" value="${d.repeatNum ?? 1}" /></div>
          <div class="lt-field-row">
            <label>Radix Format :</label>
            <select id="lt-ce-fmt" class="lt-select">
              <option value="dec" ${d.format==='dec'?'selected':''}>Decimal (10)</option>
              <option value="hex" ${d.format==='hex'?'selected':''}>Hexadecimal (16)</option>
              <option value="oct" ${d.format==='oct'?'selected':''}>Octal (8)</option>
              <option value="bin" ${d.format==='bin'?'selected':''}>Binary (2)</option>
            </select>
          </div>
          <label class="lt-chk"><input id="lt-ce-zero" type="checkbox" ${d.leadingZeros ? 'checked' : ''} /> Leading zeros (fixed width)</label>
        `}
        <div class="lt-btn-row">
          <button class="lt-btn" onclick="LTextApp.S.activeDialog=null;LTextApp.render()">Cancel</button>
          <button class="lt-btn primary" onclick="LTextDocks.applyColumnEditor()">Insert Across Lines</button>
        </div>
      `;
    } else if (dlg === 'pluginsAdmin') {
      const ptab = d.tab || 'installed';
      const inst = S.plugins.installed || [];
      const avail = S.plugins.available || [];
      title = `Plugins Admin — Native C99 dlopen (.dylib) & JavaScriptCore Engine`;
      body = `
        <div class="lt-dlg-tabs" style="margin:-14px -14px 8px">
          <div class="lt-dlg-tab ${ptab==='installed'?'active':''}" onclick="LTextApp.S.dialogData.tab='installed';LTextApp.render()">Installed (${inst.length})</div>
          <div class="lt-dlg-tab ${ptab==='available'?'active':''}" onclick="LTextApp.S.dialogData.tab='available';LTextApp.render()">Available Marketplace (${avail.length})</div>
          <div class="lt-dlg-tab ${ptab==='author'?'active':''}" onclick="LTextApp.S.dialogData.tab='author';LTextApp.render()">Author Custom JS Plugin</div>
        </div>
        ${ptab === 'installed' ? `
          <table class="npp-ptable">
            <thead><tr><th>On</th><th>Plugin</th><th>Ver</th><th>Runtime</th><th>Commands</th></tr></thead>
            <tbody>
              ${inst.map(p => `
                <tr>
                  <td><input type="checkbox" ${p.enabled ? 'checked' : ''} onchange="LTextDocks.togglePlugin('${p.id}', this.checked)" /></td>
                  <td><strong>${LTextSyntax.escHtml(p.name)}</strong><div style="color:var(--fg-muted);font-size:10.5px">${LTextSyntax.escHtml(p.description)}</div></td>
                  <td>${LTextSyntax.escHtml(p.version)}</td>
                  <td><span class="lt-fn-badge">${LTextSyntax.escHtml(p.runtime)}</span></td>
                  <td>
                    ${(p.commands || []).slice(0, 2).map(c =>
                      p.id.startsWith('builtin_')
                        ? `<span style="font-size:10.5px;color:var(--fg-muted)">${LTextSyntax.escHtml(c.label)}</span>`
                        : `<button class="lt-btn" style="padding:2px 6px;font-size:10.5px;margin:1px" onclick="LTextApp.S.activeDialog=null;LTextApp.execCommand('plugin.exec.${p.id}.${c.id}')">${LTextSyntax.escHtml(c.label)}</button>`
                    ).join(' ')}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        ` : ptab === 'available' ? `
          ${avail.length ? `
            <table class="npp-ptable">
              <thead><tr><th>Plugin</th><th>Ver</th><th>Runtime</th><th>Action</th></tr></thead>
              <tbody>
                ${avail.map((p, idx) => `
                  <tr>
                    <td><strong>${LTextSyntax.escHtml(p.name)}</strong><div style="color:var(--fg-muted);font-size:10.5px">${LTextSyntax.escHtml(p.description)}</div></td>
                    <td>${LTextSyntax.escHtml(p.version)}</td>
                    <td><span class="lt-fn-badge">${LTextSyntax.escHtml(p.runtime)}</span></td>
                    <td><button class="lt-btn primary" style="padding:3px 9px;font-size:11px" onclick="LTextDocks.installAvailPlugin(${idx})">Install</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<div style="padding:14px;color:var(--accent)">All marketplace plugins are installed! Switch to Installed or Author Custom JS Plugin.</div>'}
        ` : `
          <div class="lt-field-row"><label>Filename :</label><input id="lt-cp-file" class="lt-input" value="my_transform.js" /></div>
          <textarea id="lt-cp-code" class="lt-textarea" rows="8">// @plugin-id: js_my_transform
// @plugin-name: My Custom Transform
// @plugin-version: 1.0.0
// @plugin-desc: Custom editor.* / npp.* JavaScriptCore plugin
// @commands: stamp=Insert ISO Timestamp Header|
editor.setText("// Generated " + new Date().toISOString() + "\\n" + editor.getText());</textarea>
          <div class="lt-btn-row">
            <button class="lt-btn primary" onclick="LTextDocks.installCustomPlugin()">Save &amp; Load into ~/.ltext/plugins</button>
          </div>
        `}
      `;
    } else if (dlg === 'styleConfig') {
      title = 'Style Configurator — 12 Classic Notepad++ Themes';
      body = `
        <div style="display:grid;grid-template-columns:repeat(3, 1fr);gap:8px">
          ${LTextThemes.list.map(th => {
            const tObj = LTextThemes.THEMES[th];
            const act = S.prefs.theme === th;
            return `
              <div onclick="LTextDocks.pickTheme('${th}')" style="padding:10px;border-radius:7px;cursor:pointer;background:${tObj.bgEditor};color:${tObj.fgText};border:2px solid ${act ? tObj.accent : tObj.border}">
                <div style="font-weight:700;margin-bottom:4px;display:flex;justify-content:space-between">
                  <span>${th}</span>
                  ${act ? `<span style="color:${tObj.accent}">&#10003;</span>` : ''}
                </div>
                <div style="font-family:var(--ed-font);font-size:11px">
                  <span style="color:${tObj.kw}">fn</span> <span style="color:${tObj.fn}">parse</span>() <span style="color:${tObj.str}">"ok"</span> <span style="color:${tObj.num}">42</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
        <div class="lt-field-row" style="margin-top:6px">
          <label>Font Size (px) :</label>
          <input type="number" class="lt-input" min="10" max="26" value="${S.prefs.fontSize || 13}" onchange="LTextApp.S.prefs.fontSize=Number(this.value)||13;LTextApp.rpc('prefs.update',{fontSize:LTextApp.S.prefs.fontSize});LTextApp.render()" />
        </div>
        <div class="lt-field-row">
          <label>Tab Width :</label>
          <input type="number" class="lt-input" min="2" max="8" value="${S.prefs.tabSize || 4}" onchange="LTextApp.S.prefs.tabSize=Number(this.value)||4;LTextApp.rpc('prefs.update',{tabSize:LTextApp.S.prefs.tabSize});LTextApp.render()" />
        </div>
      `;
    } else if (dlg === 'udl') {
      const u = (S.session.udls && S.session.udls[0]) || { name: 'NginxConfig', extensions: 'conf,nginx', lineComment: '#', keywords1: 'server location upstream listen proxy_pass', keywords2: 'on off ssl http2' };
      title = 'User Defined Language (UDL) — Custom Syntax Highlighter';
      body = `
        <div class="lt-field-row"><label>Language Name :</label><input id="lt-udl-name" class="lt-input" value="${LTextSyntax.escHtml(u.name)}" /></div>
        <div class="lt-field-row"><label>Extensions :</label><input id="lt-udl-ext" class="lt-input" value="${LTextSyntax.escHtml(u.extensions)}" /></div>
        <div class="lt-field-row"><label>Line Comment :</label><input id="lt-udl-cmt" class="lt-input" value="${LTextSyntax.escHtml(u.lineComment)}" /></div>
        <div class="lt-field-row"><label>Keywords 1 :</label><input id="lt-udl-kw1" class="lt-input" value="${LTextSyntax.escHtml(u.keywords1)}" /></div>
        <div class="lt-field-row"><label>Keywords 2 :</label><input id="lt-udl-kw2" class="lt-input" value="${LTextSyntax.escHtml(u.keywords2)}" /></div>
        <div class="lt-btn-row">
          <button class="lt-btn primary" onclick="LTextDocks.saveAndApplyUdl()">Save UDL &amp; Apply to Current Buffer</button>
        </div>
      `;
    } else if (dlg === 'hash') {
      const h = d.hashes || {};
      title = 'MD5 / SHA-1 / SHA-256 / SHA-512 Digest Generator (CommonCrypto C99)';
      body = `
        <textarea id="lt-hash-inp" class="lt-textarea" rows="3" placeholder="Type or paste text to hash in real time..." oninput="LTextDocks.recomputeHash(this.value)">${LTextSyntax.escHtml(d.input || '')}</textarea>
        <div style="display:flex;justify-content:space-between;align-items:center">
          <button class="lt-btn" onclick="LTextDocks.hashFromFile()">Generate from Disk File...</button>
          <span style="color:var(--fg-muted);font-size:11px">${d.filePath ? LTextSyntax.escHtml(d.filePath) : 'Live UTF-8 Buffer'}</span>
        </div>
        ${[['MD5', h.md5], ['SHA-1', h.sha1], ['SHA-256', h.sha256], ['SHA-512', h.sha512]].map(([lbl, val]) => `
          <div class="lt-field-row">
            <label>${lbl} :</label>
            <input class="lt-input" readonly value="${val || ''}" onclick="this.select()" />
          </div>
        `).join('')}
      `;
    } else if (dlg === 'macroMulti') {
      title = 'Run a Macro Multiple Times';
      body = `
        <div class="lt-field-row">
          <label>Macro to Run :</label>
          <select id="lt-mm-id" class="lt-select">
            <option value="recorded">Current Recorded Macro (${S.recordedSteps.length} steps)</option>
            ${(S.session.macros || []).map(m => `<option value="${m.id}">${LTextSyntax.escHtml(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="lt-field-row"><label>Run times :</label><input id="lt-mm-cnt" class="lt-input" type="number" min="1" max="5000" value="${d.count || 5}" /></div>
        <label class="lt-chk"><input id="lt-mm-eof" type="checkbox" /> Run until the end of file</label>
        <div class="lt-btn-row">
          <button class="lt-btn primary" onclick="LTextDocks.execMacroMultiple()">Run Macro</button>
        </div>
      `;
    } else if (dlg === 'gotoLine') {
      title = 'Go to Line';
      body = `
        <div class="lt-field-row">
          <label>Destination (1..${cache.lines.length}) :</label>
          <input id="lt-goto-inp" class="lt-input" type="number" min="1" max="${cache.lines.length}" value="${d.targetLine || 1}" onkeydown="if(event.key==='Enter')LTextDocks.applyGoto()" />
        </div>
        <div class="lt-btn-row">
          <button class="lt-btn primary" onclick="LTextDocks.applyGoto()">Go</button>
        </div>
      `;
    } else if (dlg === 'summary') {
      const txt = tab ? (tab.content || '') : '';
      const words = (txt.trim().match(/\S+/g) || []).length;
      const bytes = new TextEncoder().encode(txt).length;
      title = `Summary — ${tab ? tab.title : 'Buffer'}`;
      body = `
        <div class="npp-stat-grid">
          <div><span>Document Title</span><strong>${tab ? LTextSyntax.escHtml(tab.title) : '-'}</strong></div>
          <div><span>Path</span><strong>${tab && tab.filePath ? LTextSyntax.escHtml(tab.filePath) : '(Zero-Save Persisted Buffer)'}</strong></div>
          <div><span>Characters / UTF-8 Bytes</span><strong>${txt.length.toLocaleString()} / ${bytes.toLocaleString()} B</strong></div>
          <div><span>Total Lines / Words</span><strong>${cache.lines.length.toLocaleString()} / ${words.toLocaleString()}</strong></div>
          <div><span>Encoding &amp; Line Endings</span><strong>${tab ? tab.encoding : 'UTF-8'} &bull; ${tab ? tab.eol : 'Unix (LF)'}</strong></div>
          <div><span>Bookmarks / Modified Lines</span><strong>${tab ? (tab.bookmarks||[]).length : 0} / ${cache.modLines.size}</strong></div>
        </div>
      `;
    } else if (dlg === 'benchmark') {
      const b = d.bench || {};
      title = 'Lube Text (ltext) C99 + Virtualized Scintilla Speed Benchmark';
      body = `
        <div class="npp-stat-grid">
          <div><span>100,000-Line (${((b.benchBytes||0)/1048576).toFixed(2)} MB) C99 Read + EOL Detect</span><strong style="color:var(--accent);font-size:15px">${(b.read100kMs||0).toFixed(2)} ms</strong></div>
          <div><span>Multi-Threaded C99 Find in Files (${b.fifFiles||0} files, ${b.fifHits||0} hits)</span><strong style="color:var(--accent);font-size:15px">${(b.fifMs||0).toFixed(2)} ms</strong></div>
          <div><span>Native C99 dlopen Plugin (MIME Tools Base64 ~86 KB)</span><strong style="color:var(--accent);font-size:15px">${(b.pluginB64Ms||0).toFixed(3)} ms</strong></div>
          <div><span>Zero-Copy 16-Byte Hex-Editor Slice (${(b.hexTotalRows||0).toLocaleString()} rows)</span><strong style="color:var(--accent);font-size:15px">${(b.hexSliceMs||0).toFixed(3)} ms</strong></div>
        </div>
        <div style="padding:8px 10px;border-radius:6px;background:var(--bg-editor);border:1px solid var(--border-color);font-family:var(--ed-font);font-size:11px;color:var(--fg-muted)">
          SHA-256 Verified: ${b.sha256 || ''}
        </div>
        <div class="lt-btn-row">
          <button class="lt-btn primary" onclick="LTextApp.execCommand('tools.load100kBuffer')">Open Live 100,000-Line Buffer in Viewport @ 60 FPS</button>
        </div>
      `;
    } else if (dlg === 'run') {
      title = 'Run Command (Notepad++ Environment Variable Expansion)';
      body = `
        <div style="display:flex;flex-direction:column;gap:6px">
          ${(S.session.runCommands || []).map(rc => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 10px;border-radius:6px;background:var(--bg-editor);border:1px solid var(--border-color)">
              <div>
                <strong>${LTextSyntax.escHtml(rc.name)}</strong>
                <div style="font-family:var(--ed-font);font-size:11px;color:var(--fg-muted)">${LTextSyntax.escHtml(rc.cmd)}</div>
              </div>
              <button class="lt-btn primary" onclick="LTextDocks.runSavedCmd('${LTextSyntax.escHtml(rc.cmd.replace(/'/g, "\\'"))}')">Run</button>
            </div>
          `).join('')}
        </div>
      `;
    } else if (dlg === 'preferences') {
      title = 'Preferences';
      body = `
        <div class="lt-chk-grid">
          <label class="lt-chk"><input type="checkbox" ${S.prefs.showLineNumbers?'checked':''} onchange="LTextApp.S.prefs.showLineNumbers=this.checked;LTextApp.render()" /> Display line numbers</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.showBookmarkMargin?'checked':''} onchange="LTextApp.S.prefs.showBookmarkMargin=this.checked;LTextApp.render()" /> Display bookmark margin</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.showFoldMargin?'checked':''} onchange="LTextApp.S.prefs.showFoldMargin=this.checked;LTextApp.render()" /> Display code folding margin</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.showChangeHistory?'checked':''} onchange="LTextApp.S.prefs.showChangeHistory=this.checked;LTextApp.render()" /> Display Scintilla Change History</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.smartHighlight?'checked':''} onchange="LTextApp.S.prefs.smartHighlight=this.checked;LTextApp.render()" /> Enable Smart Highlighting</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.braceHighlight?'checked':''} onchange="LTextApp.S.prefs.braceHighlight=this.checked;LTextApp.render()" /> Highlight matching braces</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.autoClosePairs?'checked':''} onchange="LTextApp.S.prefs.autoClosePairs=this.checked;LTextApp.render()" /> Auto-insert matched () [] {} ""</label>
          <label class="lt-chk"><input type="checkbox" ${S.prefs.replaceTabsBySpaces?'checked':''} onchange="LTextApp.S.prefs.replaceTabsBySpaces=this.checked;LTextApp.render()" /> Replace Tab by Spaces</label>
        </div>
      `;
    } else if (dlg === 'shortcutMapper') {
      const filt = (d.filter || '').toLowerCase();
      const rows = (LTextApp.getMenuCatalog ? LTextApp.getMenuCatalog() : [])
        .flatMap(m => (m.items || []).filter(i => !i.sep && i.cmd).map(i => ({ menu: m.label, label: i.label, key: i.key || '', cmd: i.cmd })))
        .filter(r => !filt || r.label.toLowerCase().includes(filt) || r.menu.toLowerCase().includes(filt) || r.key.toLowerCase().includes(filt) || r.cmd.toLowerCase().includes(filt));
      title = 'Shortcut Mapper & Command Palette';
      body = `
        <div class="lt-field-row">
          <label>Filter :</label>
          <input id="lt-sm-filter" class="lt-input" type="text" placeholder="Filter by command, menu, or shortcut..." value="${LTextSyntax.escHtml(d.filter || '')}" oninput="LTextDocks.filterShortcuts(this.value)" />
        </div>
        <div style="max-height:360px;overflow:auto;border:1px solid var(--border-color);border-radius:6px">
          <table class="npp-ptable">
            <thead><tr><th>Category</th><th>Command</th><th>Shortcut</th><th>Run</th></tr></thead>
            <tbody>
              ${rows.map(r => `
                <tr>
                  <td><span class="lt-fn-badge">${LTextSyntax.escHtml(r.menu)}</span></td>
                  <td>${LTextSyntax.escHtml(r.label)}</td>
                  <td><code>${LTextSyntax.escHtml(r.key || '-')}</code></td>
                  <td><button class="lt-btn" style="padding:2px 8px;font-size:11px" onclick="LTextApp.S.activeDialog=null;LTextApp.execCommand('${LTextSyntax.escHtml(r.cmd)}')">Run</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (dlg === 'tabManager') {
      const tabs = S.session.tabs || [];
      const cur = LTextApp.activeTab();
      title = `Windows / Tab Manager (${tabs.length} open buffers)`;
      body = `
        <div style="max-height:360px;overflow:auto;border:1px solid var(--border-color);border-radius:6px">
          <table class="npp-ptable">
            <thead><tr><th>Name</th><th>Path / Status</th><th>Lang</th><th>Actions</th></tr></thead>
            <tbody>
              ${tabs.map(t => `
                <tr>
                  <td><strong>${t.pinned ? '&#9733; ' : ''}${LTextSyntax.escHtml(t.title)}</strong>${t.dirty ? ' <span style="color:var(--accent)">*</span>' : ''}</td>
                  <td style="font-size:11px;color:var(--fg-muted)">${LTextSyntax.escHtml(t.filePath || '(Unsaved Buffer)')}</td>
                  <td><span class="lt-fn-badge">${LTextSyntax.escHtml(t.language)}</span></td>
                  <td style="white-space:nowrap">
                    <button class="lt-btn ${cur && cur.id === t.id ? 'primary' : ''}" style="padding:2px 7px;font-size:11px" onclick="LTextApp.S.session.activeTabId='${t.id}';LTextApp.S.activeDialog=null;LTextApp.render()">Activate</button>
                    <button class="lt-btn" style="padding:2px 7px;font-size:11px" onclick="LTextApp.execCommand('file.closeTabById',{id:'${t.id}'})">Close</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (dlg === 'prompt') {
      title = LTextSyntax.escHtml(d.title || 'Input');
      body = `
        <div class="lt-field-row">
          <label>${LTextSyntax.escHtml(d.label || 'Value :')}</label>
          <input id="lt-prompt-inp" class="lt-input" type="text" placeholder="${LTextSyntax.escHtml(d.placeholder || '')}" value="${LTextSyntax.escHtml(d.value || '')}" onkeydown="if(event.key==='Enter'){event.preventDefault();LTextDocks.submitPrompt();}" />
        </div>
        <div class="lt-btn-row">
          <button class="lt-btn" onclick="LTextApp.S.activeDialog=null;LTextApp.render()">Cancel</button>
          <button class="lt-btn primary" onclick="LTextDocks.submitPrompt()">${LTextSyntax.escHtml(d.submitLabel || 'OK')}</button>
        </div>
      `;
    } else if (dlg === 'about') {
      title = 'About Lube Text (ltext)';
      body = `
        <div style="display:flex;align-items:center;gap:14px">
          ${LTextIcons.chameleon}
          <div>
            <div style="font-size:16px;font-weight:700">Lube Text (ltext) v${S.version}</div>
            <div style="color:var(--fg-muted)">Ultra-Fast 100% Notepad++ Feature-Parity Port built in Lube + -O3 C99</div>
          </div>
        </div>
        <div style="line-height:1.6;color:var(--fg-text)">
          &bull; Virtualized O(visible) Scintilla viewport (100,000+ lines @ locked 60 FPS)<br/>
          &bull; Dual Native C99 <code>dlopen()</code> Plugin ABI (<code>ltext_plugin_sdk.h</code>) + <code>JavaScriptCore</code> Plugin Sandbox<br/>
          &bull; 6-Thread Parallel C99 <code>Find in Files</code>, Multi-Encoding/EOL Engine, Hex-Editor &amp; ComparePlus Diff
        </div>
      `;
    }

    return `
      <div class="lt-modal-backdrop" onclick="LTextApp.S.activeDialog=null;LTextApp.render()">
        <div class="lt-dialog" onclick="event.stopPropagation()">
          <div class="lt-dlg-hdr">
            <span>${title}</span>
            <button class="lt-btn" style="padding:2px 8px" onclick="LTextApp.S.activeDialog=null;LTextApp.render()">&times;</button>
          </div>
          <div class="lt-dlg-body">${body}</div>
        </div>
      </div>
    `;
  }

  // Interactive handlers for docks & dialogs
  function applyColumnEditor() {
    const S = LTextApp.S;
    const tab = LTextApp.activeTab();
    if (!tab || tab.readOnly) return;
    const cache = LTextApp.getTabCache(tab);
    LTextEditor.recordUndoSnapshot(tab, cache);

    let r1 = 0, r2 = cache.lines.length - 1, col = Math.max(0, (tab.cursorCol || 1) - 1);
    if (cache.colSel) {
      r1 = Math.min(cache.colSel.r1, cache.colSel.r2);
      r2 = Math.max(cache.colSel.r1, cache.colSel.r2);
      col = Math.min(cache.colSel.c1, cache.colSel.c2);
    } else if (cache.sel) {
      r1 = Math.min(cache.sel.r1, cache.sel.r2);
      r2 = Math.max(cache.sel.r1, cache.sel.r2);
    }

    if (S.dialogData.mode === 'text') {
      const txt = (document.getElementById('lt-ce-txt') || {}).value || '';
      for (let r = r1; r <= r2; r++) {
        let ln = cache.lines[r] || '';
        if (ln.length < col) ln = ln.padEnd(col, ' ');
        cache.lines[r] = ln.slice(0, col) + txt + ln.slice(col);
        cache.modLines.add(r);
      }
    } else {
      const initN = Number((document.getElementById('lt-ce-init') || {}).value ?? 1);
      const stepN = Number((document.getElementById('lt-ce-step') || {}).value ?? 1);
      const repN = Math.max(1, Number((document.getElementById('lt-ce-rep') || {}).value ?? 1));
      const fmt = (document.getElementById('lt-ce-fmt') || {}).value || 'dec';
      const padZero = !!((document.getElementById('lt-ce-zero') || {}).checked);
      const radix = fmt === 'hex' ? 16 : (fmt === 'oct' ? 8 : (fmt === 'bin' ? 2 : 10));
      const maxVal = initN + Math.floor((r2 - r1) / repN) * stepN;
      const width = Math.max(2, Math.abs(maxVal).toString(radix).length);

      let idx = 0;
      for (let r = r1; r <= r2; r++, idx++) {
        const val = initN + Math.floor(idx / repN) * stepN;
        let s = val.toString(radix).toUpperCase();
        if (padZero) s = s.padStart(width, '0');
        if (fmt === 'hex') s = '0x' + s;
        let ln = cache.lines[r] || '';
        if (ln.length < col) ln = ln.padEnd(col, ' ');
        cache.lines[r] = ln.slice(0, col) + s + ' ' + ln.slice(col);
        cache.modLines.add(r);
      }
    }
    S.activeDialog = null;
    LTextEditor.commitLinesToTab(S, tab, cache);
    LTextApp.toast(`Column Editor updated ${r2 - r1 + 1} lines`);
  }

  async function runNppExec(overrideCmd) {
    const S = LTextApp.S;
    const tab = LTextApp.activeTab();
    const inp = document.getElementById('lt-nppexec-inp');
    const rawCmd = overrideCmd || (inp ? inp.value : S.nppExecCmd);
    S.nppExecCmd = rawCmd;
    const fullPath = (tab && tab.filePath) ? tab.filePath : (S.session.workspaceDir + '/src/main.lube');
    const curDir = fullPath.split('/').slice(0, -1).join('/') || S.session.workspaceDir;
    const fileName = fullPath.split('/').pop() || '';
    const expanded = rawCmd
      .replace(/\$\(FULL_CURRENT_PATH\)/g, fullPath)
      .replace(/\$\(CURRENT_DIRECTORY\)/g, curDir)
      .replace(/\$\(FILE_NAME\)/g, fileName);

    S.nppExecOut = `>>> ${expanded}\nRunning...`;
    LTextApp.render();
    const res = await LTextApp.rpc('run.exec', { cmd: expanded, cwd: S.session.workspaceDir });
    S.nppExecOut = `>>> ${expanded}\n${res.output || ''}\n================ READY (exit=${res.exitCode ?? 0}, ${(res.elapsedMs || 0).toFixed(2)} ms) ================`;
    LTextApp.render();
  }

  return {
    renderLeftDock,
    renderRightDock,
    renderBottomDock,
    renderCompareView,
    renderDialog,
    updateMinimap,
    updateMinimapLensOnly,
    onMinimapClick,
    applyColumnEditor,
    runNppExec,
    runNppExecPreset: (c) => runNppExec(c),
    runSavedCmd: (c) => { LTextApp.S.activeDialog = null; LTextApp.S.session.bottomDock = 'nppExec'; runNppExec(c); },
    toggleDir: (p) => { if (expandedDirs.has(p)) expandedDirs.delete(p); else expandedDirs.add(p); LTextApp.render(); },
    jumpToLine: (ln) => {
      const t = LTextApp.activeTab();
      if (t) { t.cursorLine = ln; t.cursorCol = 1; LTextApp.render(); LTextEditor.scrollCaretIntoView(LTextApp.S); }
    },
    insertClipboardIdx: (idx) => {
      const txt = LTextApp.S.session.clipboardHistory[idx];
      if (txt) LTextEditor.insertTextAtCursor(LTextApp.S, txt);
    },
    insertAscii: (code) => {
      const ch = code === 9 ? '\t' : (code === 10 ? '\n' : String.fromCharCode(code));
      LTextEditor.insertTextAtCursor(LTextApp.S, ch);
    },
    togglePlugin: async (pid, en) => {
      LTextApp.S.plugins = await LTextApp.rpc('plugins.setEnabled', { pluginId: pid, enabled: en });
      LTextApp.render();
    },
    installAvailPlugin: async (idx) => {
      const item = (LTextApp.S.plugins.available || [])[idx];
      if (!item) return;
      const res = await LTextApp.rpc('plugins.install', { filename: item.filename, script: item.script });
      if (res && res.ok) {
        LTextApp.S.plugins = res.catalog;
        LTextApp.S.dialogData.tab = 'installed';
        LTextApp.toast(`Installed ${item.name} into ~/.ltext/plugins!`);
      }
    },
    installCustomPlugin: async () => {
      const fn = (document.getElementById('lt-cp-file') || {}).value || 'custom.js';
      const sc = (document.getElementById('lt-cp-code') || {}).value || '';
      const res = await LTextApp.rpc('plugins.install', { filename: fn, script: sc });
      if (res && res.ok) {
        LTextApp.S.plugins = res.catalog;
        LTextApp.S.dialogData.tab = 'installed';
        LTextApp.toast(`Saved & activated custom JS plugin (${fn})`);
      }
    },
    pickTheme: async (th) => {
      LTextApp.S.prefs.theme = th;
      await LTextApp.rpc('prefs.update', { theme: th });
      LTextApp.render();
    },
    saveAndApplyUdl: () => {
      const u = {
        id: 'udl_' + Date.now(),
        name: (document.getElementById('lt-udl-name') || {}).value || 'CustomUDL',
        extensions: (document.getElementById('lt-udl-ext') || {}).value || 'conf',
        lineComment: (document.getElementById('lt-udl-cmt') || {}).value || '#',
        keywords1: (document.getElementById('lt-udl-kw1') || {}).value || '',
        keywords2: (document.getElementById('lt-udl-kw2') || {}).value || ''
      };
      LTextApp.S.session.udls = [u];
      const t = LTextApp.activeTab();
      if (t) { t.language = u.name; LTextApp.getTabCache(t); }
      LTextApp.S.activeDialog = null;
      LTextApp.scheduleSessionSync();
      LTextApp.toast(`Applied User Defined Language "${u.name}"`);
    },
    recomputeHash: async (val) => {
      LTextApp.S.dialogData.input = val;
      LTextApp.S.dialogData.filePath = '';
      const h = await LTextApp.rpc('tools.hashText', { text: val });
      LTextApp.S.dialogData.hashes = h;
      const inputs = document.querySelectorAll('.lt-dialog input[readonly]');
      if (inputs.length === 4 && h) {
        inputs[0].value = h.md5 || '';
        inputs[1].value = h.sha1 || '';
        inputs[2].value = h.sha256 || '';
        inputs[3].value = h.sha512 || '';
      }
    },
    hashFromFile: async () => {
      const r = await LTextApp.rpc('tools.hashFile', { path: '' });
      if (r && r.ok) {
        LTextApp.S.dialogData.filePath = r.path;
        LTextApp.S.dialogData.hashes = r;
        LTextApp.render();
      }
    },
    execMacroMultiple: async () => {
      const S = LTextApp.S;
      const id = (document.getElementById('lt-mm-id') || {}).value || 'recorded';
      const cnt = Math.min(5000, Math.max(1, Number((document.getElementById('lt-mm-cnt') || {}).value || 1)));
      const eof = !!((document.getElementById('lt-mm-eof') || {}).checked);
      const tab = LTextApp.activeTab();
      const cache = LTextApp.getTabCache(tab);
      const saved = (S.session.macros || []).find(m => m.id === id);
      const steps = saved ? saved.steps : S.recordedSteps;
      S.activeDialog = null;
      const runs = eof && tab ? Math.max(1, cache.lines.length - (tab.cursorLine || 1) + 1) : cnt;
      for (let i = 0; i < runs; i++) {
        for (const st of steps) {
          if (st.op === 'cmd') await LTextCommands.handle(st.command);
          else if (st.op === 'insertText' && tab && !tab.readOnly) {
            S._replayingMacro = true;
            try { LTextEditor.insertTextAtCursor(S, st.text || ''); }
            finally { S._replayingMacro = false; }
          } else if (st.op === 'linePrefix' && tab && !tab.readOnly) {
            const r = Math.max(0, Math.min((tab.cursorLine || 1) - 1, cache.lines.length - 1));
            cache.lines[r] = (st.text || '') + (cache.lines[r] || '');
            tab.cursorLine = Math.min(cache.lines.length, r + 2);
          }
        }
      }
      if (tab) LTextEditor.commitLinesToTab(S, tab, cache);
      LTextApp.toast(`Executed macro ${runs} times`);
    },
    filterShortcuts: (val) => {
      LTextApp.S.dialogData.filter = val;
      const inp = document.getElementById('lt-sm-filter');
      const pos = inp ? inp.selectionStart : val.length;
      LTextApp.render();
      const after = document.getElementById('lt-sm-filter');
      if (after) { after.focus(); after.setSelectionRange(pos, pos); }
    },
    openPrompt: ({ title, label, placeholder, value, submitLabel, onSubmit }) => {
      LTextApp.S.activeDialog = 'prompt';
      LTextApp.S.dialogData = { title, label, placeholder, value: value || '', submitLabel: submitLabel || 'OK', onSubmit };
      if (LTextApp.resetModalFocus) LTextApp.resetModalFocus();
      LTextApp.render();
    },
    submitPrompt: async () => {
      const inp = document.getElementById('lt-prompt-inp');
      const val = inp ? inp.value : '';
      const fn = LTextApp.S.dialogData && LTextApp.S.dialogData.onSubmit;
      LTextApp.S.activeDialog = null;
      LTextApp.render();
      if (fn) await fn(val);
    },
    applyGoto: () => {
      const ln = Number((document.getElementById('lt-goto-inp') || {}).value || 1);
      LTextApp.S.activeDialog = null;
      const t = LTextApp.activeTab();
      if (t) {
        const c = LTextApp.getTabCache(t);
        t.cursorLine = Math.max(1, Math.min(ln, c.lines.length));
        t.cursorCol = 1;
        LTextApp.render();
        LTextEditor.scrollCaretIntoView(LTextApp.S);
      }
    }
  };
})();
