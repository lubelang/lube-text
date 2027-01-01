// app.js - Lube Text (ltext) Master Notepad++ Workbench Controller & WebSocket/RPC Client
window.LTextApp = (() => {
  const S = {
    ready: false,
    stageMode: 'full', // can toggle 'shell_only' -> 'tabs_shell' -> 'full' for progressive timelapse
    version: '0.1.0',
    hotCount: 0,
    prefs: {
      theme: 'DarkModeDefault', fontSize: 13, lineHeight: 20, tabSize: 4,
      replaceTabsBySpaces: true, wordWrap: false, showAllChars: false,
      showIndentGuides: true, showLineNumbers: true, showFoldMargin: true,
      showBookmarkMargin: true, showChangeHistory: true, smartHighlight: true,
      braceHighlight: true, autoClosePairs: true, toolbarMode: 'fluent',
      showMenuBar: true, showStatusBar: true, syncScrollV: false, syncScrollH: false,
      zoomPct: 100
    },
    session: {
      activeTabId: '', secondaryTabId: '', splitMode: 'single', activePane: 1,
      nextUntitledNum: 2, workspaceDir: '', leftDock: '', rightDock: '', bottomDock: '',
      tabs: [], recentFiles: [], clipboardHistory: [], macros: [], runCommands: [], udls: []
    },
    closedTabsStack: [],
    workspaceTree: [],
    plugins: { installed: [], available: [] },
    openMenu: null,
    ctxMenu: null,
    incSearchOpen: false,
    incQuery: '',
    searchModalTab: '', // '', 'find', 'replace', 'fif', 'mark'
    searchOpts: {
      query: '', replace: '', filters: '*.c;*.h;*.lube;*.js', dir: '',
      mode: 'normal', matchCase: false, wholeWord: false, wrapAround: true,
      markStyle: 1, bookmarkLine: true
    },
    searchResults: [],
    searchSummary: '',
    marks: [], // [{text, regex, style, matchCase}]
    activeDialog: null, // 'columnEditor', 'pluginsAdmin', 'styleConfig', 'udl', 'hash', 'macroMulti', 'gotoLine', 'summary', 'benchmark', 'about', 'run', 'preferences'
    dialogData: {},
    pluginDockTitle: '',
    pluginDockHtml: '',
    nppExecCmd: '/Volumes/1tb_External/dev/lube/lube --version && uname -a',
    nppExecOut: '',
    compareDiff: null,
    hexCache: {},
    macroRecording: false,
    recordedSteps: [],
    toastMsg: '',
    toastTimer: null,
    ws: null,
    rpcSeq: 1,
    rpcPending: new Map()
  };

  // Runtime per-tab line cache for instant O(1) virtualized access
  const TabCache = new Map();
  // Persist dock scroll offsets across full DOM renders and dock toggles; cleared per workspace change
  const dockScrolls = {};
  let lastDockWorkspaceDir = '';

  function captureScrollPositions(selector, dataKey, target) {
    document.querySelectorAll(selector).forEach(el => {
      const key = el.dataset[dataKey];
      if (key) target[key] = { top: el.scrollTop, left: el.scrollLeft };
    });
  }

  function restoreScrollPositions(selector, dataKey, source) {
    document.querySelectorAll(selector).forEach(el => {
      const sv = source[el.dataset[dataKey]];
      if (sv) {
        el.scrollTop = sv.top;
        el.scrollLeft = sv.left;
      }
    });
  }

  function getTabCache(tab) {
    if (!tab) return { lines: [''], foldMap: new Map(), modLines: new Set(), savedLines: new Set(), undoStack: [], redoStack: [], sel: null, colSel: null, extraCarets: [] };
    let c = TabCache.get(tab.id);
    if (!c || c.rawRef !== tab.content || c.langRef !== tab.language) {
      const lines = (tab.content || '').split('\n');
      const foldMap = window.LTextSyntax ? LTextSyntax.computeFoldMap(lines, tab.language) : new Map();
      c = Object.assign(c || {
        modLines: new Set(), savedLines: new Set(), undoStack: [], redoStack: [],
        sel: null, colSel: null, extraCarets: []
      }, {
        rawRef: tab.content,
        langRef: tab.language,
        lines,
        foldMap
      });
      TabCache.set(tab.id, c);
    }
    return c;
  }

  function activeTab(pane = S.session.activePane) {
    const tabs = S.session.tabs || [];
    const targetId = (pane === 2 && S.session.splitMode !== 'single')
      ? S.session.secondaryTabId
      : S.session.activeTabId;
    return tabs.find(t => t.id === targetId) || tabs[0] || null;
  }

  function rpc(method, params = {}) {
    if (S.ws && S.ws.readyState === WebSocket.OPEN) {
      return new Promise((resolve) => {
        const id = S.rpcSeq++;
        S.rpcPending.set(id, resolve);
        S.ws.send(JSON.stringify({ id, method, params }));
      });
    }
    return fetch('/__ltext/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, params })
    }).then(r => r.json());
  }

  let syncTimer = null;
  function scheduleSessionSync() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      rpc('session.sync', { session: S.session, prefs: S.prefs });
    }, 320);
  }

  function toast(msg) {
    S.toastMsg = msg;
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(() => { S.toastMsg = ''; render(); }, 3000);
    render();
  }

  function syncNativeTitlebarHitRects() {
    try {
      if (!window.webkit || !window.webkit.messageHandlers || !window.webkit.messageHandlers.ltext) return;
      const bar = document.querySelector('.lt-title-menubar');
      if (!bar) return;
      const rects = [];
      bar.querySelectorAll('.lt-menu-item, .lt-speed-pill').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0) rects.push(`${Math.round(r.left)},${Math.round(r.right)}`);
      });
      const blocked = (S.openMenu || S.ctxMenu || S.activeDialog || S.searchModalTab) ? 1 : 0;
      window.webkit.messageHandlers.ltext.postMessage(`__ltext_tb:1|${blocked}|32|${rects.join(';')}`);
    } catch (_) {}
  }

  const MENUS = [
    { label: 'File', items: [
      { label: 'New', key: 'Cmd+N', cmd: 'file.new' },
      { label: 'Open...', key: 'Cmd+O', cmd: 'file.open' },
      { label: 'Open Folder as Workspace...', key: 'Cmd+Shift+O', cmd: 'file.openWorkspace' },
      { label: 'Reload from Disk', key: 'Cmd+Shift+R', cmd: 'file.reloadFromDisk' },
      { sep: true },
      { label: 'Save', key: 'Cmd+S', cmd: 'file.save' },
      { label: 'Save As...', key: 'Cmd+Shift+S', cmd: 'file.saveAs' },
      { label: 'Save a Copy As...', key: '', cmd: 'file.saveCopy' },
      { label: 'Save All', key: 'Cmd+Alt+S', cmd: 'file.saveAll' },
      { sep: true },
      { label: 'Rename...', key: '', cmd: 'file.rename' },
      { label: 'Close Tab', key: 'Cmd+W', cmd: 'file.closeTab' },
      { label: 'Close All', key: '', cmd: 'file.closeAll' },
      { label: 'Close All Others', key: '', cmd: 'file.closeOthers' },
      { label: 'Close All Unchanged', key: '', cmd: 'file.closeUnchanged' },
      { label: 'Restore Recent Closed Tab', key: 'Cmd+Alt+T', cmd: 'file.restoreClosed' },
      { sep: true },
      { label: 'Export to Vector PDF...', key: 'Cmd+P', cmd: 'file.exportPdf' }
    ]},
    { label: 'Edit', items: [
      { label: 'Undo', key: 'Cmd+Z', cmd: 'edit.undo' },
      { label: 'Redo', key: 'Cmd+Shift+Z', cmd: 'edit.redo' },
      { sep: true },
      { label: 'Cut', key: 'Cmd+X', cmd: 'edit.cut' },
      { label: 'Copy', key: 'Cmd+C', cmd: 'edit.copy' },
      { label: 'Paste', key: 'Cmd+V', cmd: 'edit.paste' },
      { label: 'Select All', key: 'Cmd+A', cmd: 'edit.selectAll' },
      { sep: true },
      { label: 'Column Mode / Column Editor...', key: 'Alt+C', cmd: 'edit.columnEditor' },
      { label: 'Duplicate Current Line', key: 'Cmd+D', cmd: 'edit.duplicateLine' },
      { label: 'Join Lines', key: 'Cmd+J', cmd: 'edit.joinLines' },
      { label: 'Move Line Up', key: 'Alt+Up', cmd: 'edit.moveLineUp' },
      { label: 'Move Line Down', key: 'Alt+Down', cmd: 'edit.moveLineDown' },
      { label: 'Remove Empty Lines', key: '', cmd: 'edit.removeEmptyLines' },
      { label: 'Remove Duplicate Lines', key: '', cmd: 'edit.removeDupLines' },
      { label: 'Reverse Line Order', key: '', cmd: 'edit.reverseLines' },
      { sep: true },
      { label: 'Sort Lines Lexicographically Asc', key: '', cmd: 'edit.sortLexAsc' },
      { label: 'Sort Lines Lexicographically Desc', key: '', cmd: 'edit.sortLexDesc' },
      { label: 'Sort Lines As Integers Asc', key: '', cmd: 'edit.sortIntAsc' },
      { sep: true },
      { label: 'UPPERCASE', key: 'Cmd+Shift+U', cmd: 'edit.upperCase' },
      { label: 'lowercase', key: 'Cmd+U', cmd: 'edit.lowerCase' },
      { label: 'Proper Case', key: '', cmd: 'edit.properCase' },
      { label: 'iNVERT cASE', key: '', cmd: 'edit.invertCase' },
      { sep: true },
      { label: 'Trim Trailing Space', key: '', cmd: 'edit.trimTrailing' },
      { label: 'TAB to Space', key: '', cmd: 'edit.tabToSpace' },
      { label: 'Toggle Single-Line Comment', key: 'Cmd+/', cmd: 'edit.toggleComment' },
      { sep: true },
      { label: 'Clipboard History Panel', key: '', cmd: 'view.clipboardHistory' },
      { label: 'Character Panel (ASCII Table)', key: '', cmd: 'view.charPanel' }
    ]},
    { label: 'Search', items: [
      { label: 'Find...', key: 'Cmd+F', cmd: 'search.find' },
      { label: 'Find Next', key: 'Cmd+G', cmd: 'search.findNext' },
      { label: 'Find Previous', key: 'Cmd+Shift+G', cmd: 'search.findPrev' },
      { label: 'Replace...', key: 'Cmd+Alt+F', cmd: 'search.replace' },
      { label: 'Find in Files... (C99 Multi-Thread)', key: 'Cmd+Shift+F', cmd: 'search.findInFiles' },
      { label: 'Mark... (5 Highlight Styles)', key: 'Cmd+Shift+M', cmd: 'search.mark' },
      { label: 'Incremental Search Bar', key: 'Cmd+Alt+I', cmd: 'search.incremental' },
      { sep: true },
      { label: 'Go to Line / Offset...', key: 'Cmd+L', cmd: 'search.gotoLine' },
      { label: 'Go to Matching Brace', key: 'Cmd+B', cmd: 'search.gotoBrace' },
      { sep: true },
      { label: 'Toggle Bookmark', key: 'Ctrl+F2', cmd: 'bookmark.toggle' },
      { label: 'Next Bookmark', key: 'F2', cmd: 'bookmark.next' },
      { label: 'Previous Bookmark', key: 'Shift+F2', cmd: 'bookmark.prev' },
      { label: 'Clear All Bookmarks', key: '', cmd: 'bookmark.clearAll' },
      { label: 'Remove Bookmarked Lines', key: '', cmd: 'bookmark.removeLines' },
      { label: 'Remove Unmarked Lines', key: '', cmd: 'bookmark.removeUnmarked' },
      { label: 'Inverse Bookmark', key: '', cmd: 'bookmark.inverse' }
    ]},
    { label: 'View', items: [
      { label: 'Word Wrap', key: 'Alt+Z', cmd: 'view.toggleWordWrap' },
      { label: 'Show All Characters (CR/LF, Spaces, Tabs)', key: '', cmd: 'view.toggleShowAllChars' },
      { label: 'Show Indent Guide', key: '', cmd: 'view.toggleIndentGuides' },
      { label: 'Show Change History Margin', key: '', cmd: 'view.toggleChangeHistory' },
      { sep: true },
      { label: 'Move / Clone to Other View (Dual Split)', key: '', cmd: 'view.toggleSplitView' },
      { label: 'Synchronize Vertical Scrolling', key: '', cmd: 'view.toggleSyncScrollV' },
      { sep: true },
      { label: 'Fold All Blocks', key: '', cmd: 'view.foldAll' },
      { label: 'Unfold All Blocks', key: '', cmd: 'view.unfoldAll' },
      { sep: true },
      { label: 'Folder as Workspace', key: '', cmd: 'view.folderWorkspace' },
      { label: 'Document Map (Minimap)', key: '', cmd: 'view.documentMap' },
      { label: 'Function List', key: '', cmd: 'view.functionList' },
      { label: 'Document List', key: '', cmd: 'view.documentList' },
      { label: 'Windows / Tab Manager...', key: '', cmd: 'window.tabManager' },
      { label: 'Summary...', key: '', cmd: 'view.summary' },
      { label: 'Monitoring (tail -f)', key: '', cmd: 'view.toggleMonitoring' }
    ]},
    { label: 'Encoding', items: [
      { label: 'UTF-8', key: '', cmd: 'encoding.set.UTF-8' },
      { label: 'UTF-8-BOM', key: '', cmd: 'encoding.set.UTF-8-BOM' },
      { label: 'UTF-16 LE BOM', key: '', cmd: 'encoding.set.UTF-16 LE BOM' },
      { label: 'UTF-16 BE BOM', key: '', cmd: 'encoding.set.UTF-16 BE BOM' },
      { label: 'ANSI (Windows-1252)', key: '', cmd: 'encoding.set.ANSI' },
      { sep: true },
      { label: 'Convert to Unix (LF)', key: '', cmd: 'eol.set.Unix (LF)' },
      { label: 'Convert to Windows (CR LF)', key: '', cmd: 'eol.set.Windows (CR LF)' },
      { label: 'Convert to Macintosh (CR)', key: '', cmd: 'eol.set.Macintosh (CR)' }
    ]},
    { label: 'Language', items: [
      ...['Normal Text','Lube','C','C++','Rust','Go','Python','JavaScript','TypeScript','JSON','XML','HTML','CSS','Markdown','SQL','Bash','YAML','Log'].map(l => ({
        label: l, key: '', cmd: 'lang.set.' + l
      })),
      { sep: true },
      { label: 'User Defined Language (UDL)...', key: '', cmd: 'lang.udlModal' }
    ]},
    { label: 'Settings', items: [
      { label: 'Preferences...', key: 'Cmd+,', cmd: 'settings.preferences' },
      { label: 'Style Configurator (12 Notepad++ Themes)...', key: '', cmd: 'settings.styleConfigurator' },
      { label: 'Shortcut Mapper...', key: '', cmd: 'settings.shortcutMapper' }
    ]},
    { label: 'Tools', items: [
      { label: 'MD5 / SHA-1 / SHA-256 / SHA-512 Generator...', key: '', cmd: 'tools.hashGenerator' },
      { label: 'Generate 100,000-Line Buffer & C99 Speed Benchmark...', key: '', cmd: 'tools.speedBenchmark' }
    ]},
    { label: 'Macro', items: [
      { label: 'Start Recording', key: '', cmd: 'macro.startRecord' },
      { label: 'Stop Recording', key: '', cmd: 'macro.stopRecord' },
      { label: 'Playback Macro', key: 'Cmd+Shift+P', cmd: 'macro.playback' },
      { label: 'Save Recorded Macro...', key: '', cmd: 'macro.saveRecorded' },
      { label: 'Run a Macro Multiple Times...', key: '', cmd: 'macro.runMultiple' }
    ]},
    { label: 'Run', items: [
      { label: 'Run Command...', key: 'F5', cmd: 'run.openModal' },
      { label: 'NppExec Interactive Console...', key: 'F6', cmd: 'plugins.nppExec' }
    ]},
    { label: 'Plugins', items: [
      { label: 'MIME Tools: Base64 Encode (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_mimetools.b64_enc' },
      { label: 'MIME Tools: Base64 Decode (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_mimetools.b64_dec' },
      { label: 'MIME Tools: URL Encode (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_mimetools.url_enc' },
      { label: 'MIME Tools: URL Decode (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_mimetools.url_dec' },
      { label: 'MIME Tools: SAML Deflate+Base64 (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_mimetools.saml_enc' },
      { sep: true },
      { label: 'Converter: ASCII -> HEX (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_converter.ascii_to_hex' },
      { label: 'Converter: HEX -> ASCII (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_converter.hex_to_ascii' },
      { label: 'Converter: ASCII/DEC/HEX/BIN Panel (C99 .dylib)', key: '', cmd: 'plugin.exec.npp_converter.conv_panel' },
      { sep: true },
      { label: 'Hex-Editor: Toggle Interactive 16-Byte Hex View', key: 'Cmd+Shift+H', cmd: 'plugins.toggleHexView' },
      { label: 'Hex-Editor: Canonical Hex+ASCII Dump (New Tab)', key: '', cmd: 'plugin.exec.npp_hextools.hex_dump_new' },
      { label: 'Hex-Editor: Shannon Entropy & Byte Histogram', key: '', cmd: 'plugin.exec.npp_hextools.entropy_hist' },
      { sep: true },
      { label: 'JSON Viewer: Format JSON (JSC)', key: '', cmd: 'plugin.exec.js_json_viewer.format_json' },
      { label: 'JSON Viewer: JSON Tree Inspector Dock (JSC)', key: '', cmd: 'plugin.exec.js_json_viewer.tree_json' },
      { label: 'XML Tools: Check XML Syntax Now (JSC)', key: '', cmd: 'plugin.exec.js_xml_tools.check_xml' },
      { label: 'XML Tools: Pretty Print XML (JSC)', key: '', cmd: 'plugin.exec.js_xml_tools.pretty_xml' },
      { label: 'JSTool: Format Brace Code (JSC)', key: '', cmd: 'plugin.exec.js_code_formatter.format_brace' },
      { label: 'MarkdownViewer++: Live GFM Preview Dock (JSC)', key: '', cmd: 'plugin.exec.js_markdown_viewer.preview_md' },
      { sep: true },
      { label: 'ComparePlus: Side-by-Side Myers/LCS Diff', key: 'Cmd+Shift+D', cmd: 'plugins.comparePlus' },
      { label: 'NppExec: Shell / Compiler Runner Dock', key: 'F6', cmd: 'plugins.nppExec' },
      { sep: true },
      { label: 'Plugins Admin...', key: '', cmd: 'plugins.admin' }
    ]},
    { label: '?', items: [
      { label: 'About Lube Text (ltext)...', key: '', cmd: 'help.about' },
      { label: '100K-Line Speed Benchmark...', key: '', cmd: 'tools.speedBenchmark' }
    ]}
  ];

  async function execCommand(cmd, payload = {}) {
    const hadMenu = !!(S.openMenu || S.ctxMenu);
    S.openMenu = null;
    S.ctxMenu = null;
    if (hadMenu) {
      document.querySelectorAll('.lt-dropdown, .lt-ctx-menu').forEach(el => el.remove());
      document.querySelectorAll('.lt-menu-item.open').forEach(el => el.classList.remove('open'));
    }
    if (S.macroRecording && !cmd.startsWith('macro.')) {
      S.recordedSteps.push({ op: 'cmd', command: cmd });
    }
    if (window.LTextCommands && LTextCommands.handle && await LTextCommands.handle(cmd, payload)) {
      return;
    }
    render();
  }

  function menuIconHtml(cmd) {
    const I = window.LTextIcons;
    if (!I) return '';
    const map = {
      'file.new': I.newFile,
      'file.open': I.openFile,
      'file.save': I.save,
      'file.saveAll': I.saveAll,
      'file.closeTab': I.closeTab,
      'file.exportPdf': I.printPdf,
      'edit.undo': I.undo,
      'edit.redo': I.redo,
      'edit.cut': I.cut,
      'edit.copy': I.copy,
      'edit.paste': I.paste,
      'edit.selectAll': I.selectAll,
      'search.find': I.find,
      'search.replace': I.replace,
      'search.findInFiles': I.findInFiles,
      'view.toggleWordWrap': I.wordWrap,
      'view.toggleSplitView': I.splitView,
      'plugins.toggleHexView': I.hex,
      'plugins.comparePlus': I.diff,
      'plugins.nppExec': I.terminal,
      'plugins.admin': I.plugin,
      'settings.styleConfigurator': I.palette,
      'tools.speedBenchmark': I.bolt
    };
    return map[cmd] || '';
  }

  const IS_MAC = /Mac|iPhone|iPad/i.test((navigator && navigator.platform) || '');
  function fmtKey(k) {
    if (!k) return '';
    return IS_MAC ? k.replace(/Cmd\+/g, '⌘').replace(/Alt\+/g, '⌥').replace(/Ctrl\+/g, '⌃').replace(/Shift\+/g, '⇧') : k.replace(/Cmd\+/g, 'Ctrl+');
  }

  function renderMenuRowsHtml(items) {
    return (items || []).map(it => {
      if (it.sep) return '<div class="lt-dd-sep"></div>';
      const pAttrs = it.payload
        ? Object.entries(it.payload).map(([k, v]) => ` data-${k}="${LTextSyntax.escHtml(String(v))}"`).join('')
        : '';
      return `<div class="lt-dd-row" data-cmd="${it.cmd}"${pAttrs}><span class="lt-dd-left"><span class="lt-dd-ico">${menuIconHtml(it.cmd)}</span><span>${it.label}</span></span><span class="lt-dd-key">${fmtKey(it.key || '')}</span></div>`;
    }).join('');
  }

  function renderTitleAndMenuBar() {
    if (!S.prefs.showMenuBar) return '';
    return `
      <div class="lt-title-menubar" data-action="titlebar-dbl">
        <div class="lt-brand-menus">
          <div class="lt-brand-pill">
            ${LTextIcons.chameleon}
            <span>Lube Text</span>
            <span class="lt-brand-ver">v${S.version}</span>
          </div>
          ${MENUS.map(m => `
            <div class="lt-menu-item ${S.openMenu === m.label ? 'open' : ''}" data-menu="${m.label}">
              ${m.label}
              ${S.openMenu === m.label ? `
                <div class="lt-dropdown">
                  ${renderMenuRowsHtml(m.items)}
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
        <div class="lt-title-right">
          ${S.macroRecording ? `<span class="lt-rec-pill">&bull; REC (${S.recordedSteps.length})</span>` : ''}
          <span class="lt-speed-pill" data-cmd="tools.speedBenchmark">60 FPS Scintilla &bull; C99 + JSC Plugins</span>
        </div>
      </div>
    `;
  }

  function renderToolbar() {
    if (S.prefs.toolbarMode === 'hidden') return '';
    const I = LTextIcons;
    const t = activeTab();
    const b = (icon, title, cmd, active = false) =>
      `<button class="lt-tb-btn ${active ? 'active' : ''}" title="${title}" data-cmd="${cmd}">${icon}</button>`;

    return `
      <div class="lt-toolbar">
        ${b(I.newFile, `New (${fmtKey('Cmd+N')})`, 'file.new')}
        ${b(I.openFile, `Open... (${fmtKey('Cmd+O')})`, 'file.open')}
        ${b(I.save, `Save (${fmtKey('Cmd+S')})`, 'file.save')}
        ${b(I.saveAll, `Save All (${fmtKey('Cmd+Alt+S')})`, 'file.saveAll')}
        ${b(I.closeTab, `Close Current Tab (${fmtKey('Cmd+W')})`, 'file.closeTab')}
        ${b(I.printPdf, `Export Vector PDF (${fmtKey('Cmd+P')})`, 'file.exportPdf')}
        <div class="lt-tb-sep"></div>
        ${b(I.undo, `Undo (${fmtKey('Cmd+Z')})`, 'edit.undo')}
        ${b(I.redo, `Redo (${fmtKey('Cmd+Shift+Z')})`, 'edit.redo')}
        ${b(I.cut, `Cut (${fmtKey('Cmd+X')})`, 'edit.cut')}
        ${b(I.copy, `Copy (${fmtKey('Cmd+C')})`, 'edit.copy')}
        ${b(I.paste, `Paste (${fmtKey('Cmd+V')})`, 'edit.paste')}
        <div class="lt-tb-sep"></div>
        ${b(I.find, 'Find... (Cmd+F)', 'search.find', S.searchModalTab === 'find')}
        ${b(I.replace, 'Replace... (Cmd+Alt+F)', 'search.replace', S.searchModalTab === 'replace')}
        ${b(I.findInFiles, 'Find in Files (C99 Multi-Thread)', 'search.findInFiles', S.searchModalTab === 'fif')}
        <div class="lt-tb-sep"></div>
        ${b(I.zoomIn, 'Zoom In', 'view.zoomIn')}
        ${b(I.zoomOut, 'Zoom Out', 'view.zoomOut')}
        <div class="lt-tb-sep"></div>
        ${b(I.wordWrap, 'Word Wrap (Alt+Z)', 'view.toggleWordWrap', S.prefs.wordWrap)}
        ${b(I.pilcrow, 'Show All Characters (CR/LF, Spaces, Tabs)', 'view.toggleShowAllChars', S.prefs.showAllChars)}
        ${b(I.indentGuide, 'Show Indent Guides', 'view.toggleIndentGuides', S.prefs.showIndentGuides)}
        ${b(I.splitView, 'Dual Split View (Move/Clone to Other View)', 'view.toggleSplitView', S.session.splitMode !== 'single')}
        ${b(I.syncScroll, 'Synchronize Vertical Scrolling', 'view.toggleSyncScrollV', S.prefs.syncScrollV)}
        <div class="lt-tb-sep"></div>
        ${b(I.folderTree, 'Folder as Workspace', 'view.folderWorkspace', S.session.leftDock === 'workspace')}
        ${b(I.docMap, 'Document Map (Minimap)', 'view.documentMap', S.session.rightDock === 'documentMap')}
        ${b(I.fnList, 'Function List', 'view.functionList', S.session.rightDock === 'functionList')}
        ${b(I.tail, 'Monitoring (tail -f)', 'view.toggleMonitoring', !!(t && t.monitoring))}
        <div class="lt-tb-sep"></div>
        ${b(I.hex, 'Hex-Editor Interactive View', 'plugins.toggleHexView', !!(t && t.hexMode))}
        ${b(I.diff, 'ComparePlus Side-by-Side Diff', 'plugins.comparePlus', !!S.compareDiff)}
        ${b(I.terminal, 'NppExec Interactive Console', 'plugins.nppExec', S.session.bottomDock === 'nppExec')}
        <div class="lt-tb-sep"></div>
        ${b(I.macroRec, 'Start Macro Recording', 'macro.startRecord', S.macroRecording)}
        ${b(I.macroStop, 'Stop Macro Recording', 'macro.stopRecord')}
        ${b(I.macroPlay, 'Playback Macro (Cmd+Shift+P)', 'macro.playback')}
        ${b(I.macroMulti, 'Run a Macro Multiple Times...', 'macro.runMultiple')}
        <div class="lt-tb-sep"></div>
        ${b(I.palette, 'Style Configurator (12 Notepad++ Themes)', 'settings.styleConfigurator')}
        ${b(I.plugin, 'Plugins Admin (Native C99 & JSC)', 'plugins.admin')}
        ${b(I.bolt, '100K-Line Speed Benchmark', 'tools.speedBenchmark')}
        <div class="lt-tb-spacer"></div>
        ${S.incSearchOpen ? `
          <div class="lt-inc-bar">
            ${I.find}
            <input id="lt-inc-input" type="text" placeholder="Incremental find..." value="${LTextSyntax.escHtml(S.incQuery)}" />
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderTabBar() {
    if (S.stageMode === 'shell_only') return '';
    const tabs = S.session.tabs || [];
    const cur = activeTab();
    return `
      <div class="lt-tabbar">
        ${tabs.map(t => {
          const isAct = cur && cur.id === t.id;
          const disk = t.readOnly ? LTextIcons.diskReadOnly : (t.dirty ? LTextIcons.diskDirty : LTextIcons.diskClean);
          const tc = t.tabColor && t.tabColor !== 'none' ? `tc-${t.tabColor}` : '';
          return `
            <div class="lt-tab ${isAct ? 'active' : ''} ${tc}" data-tab-id="${t.id}" title="${LTextSyntax.escHtml(t.filePath || (t.title + ' (Zero-Save Persisted Buffer)'))}">
              ${t.pinned ? '<span class="lt-tab-pin">&#9733;</span>' : ''}
              ${disk}
              <span class="lt-tab-title">${LTextSyntax.escHtml(t.title)}</span>
              <span class="lt-tab-close" data-close-tab="${t.id}">&times;</span>
            </div>
          `;
        }).join('')}
        <button class="lt-tab-add" title="New Untitled Buffer (Cmd+N)" data-cmd="file.new">+</button>
      </div>
    `;
  }

  function renderStatusBar() {
    if (!S.prefs.showStatusBar) return '';
    const t = activeTab();
    const cache = getTabCache(t);
    const charLen = t ? (t.content || '').length : 0;
    const lineCnt = cache.lines.length;
    const ln = t ? (t.cursorLine || 1) : 1;
    const col = t ? (t.cursorCol || 1) : 1;
    let selInfo = '0 | 0';
    if (cache.colSel) {
      const rows = Math.abs(cache.colSel.r2 - cache.colSel.r1) + 1;
      const cols = Math.abs(cache.colSel.c2 - cache.colSel.c1);
      selInfo = `Rect ${rows}x${cols}`;
    } else if (cache.sel) {
      const rows = Math.abs(cache.sel.r2 - cache.sel.r1) + 1;
      selInfo = `${ cache.sel.len || 0 } | ${rows}`;
    }

    return `
      <div class="lt-statusbar">
        <div class="lt-sb-group">
          <div class="lt-sb-cell" data-cmd="lang.udlModal" title="Language / Syntax Highlighter">
            <strong style="color:var(--accent)">${t ? LTextSyntax.escHtml(t.language) : 'Normal Text'}</strong>
          </div>
          <div class="lt-sb-cell" data-cmd="view.summary">
            length : ${charLen.toLocaleString()} &nbsp;&nbsp; lines : ${lineCnt.toLocaleString()}
          </div>
        </div>
        <div class="lt-sb-group">
          <div class="lt-sb-cell" data-cmd="search.gotoLine">
            Ln : ${ln.toLocaleString()} &nbsp; Col : ${col} &nbsp; Sel : ${selInfo}
          </div>
          <div class="lt-sb-cell" data-cmd="eol.cycle" title="Click to Cycle Line Endings">
            ${t ? t.eol : 'Unix (LF)'}
          </div>
          <div class="lt-sb-cell" data-cmd="encoding.cycle" title="File Character Encoding">
            ${t ? t.encoding : 'UTF-8'}
          </div>
          <div class="lt-sb-cell" data-cmd="settings.styleConfigurator" title="Active Notepad++ Style Theme">
            ${S.prefs.theme} (${S.prefs.zoomPct}%)
          </div>
        </div>
      </div>
    `;
  }

  function renderCenterBody() {
    if (S.stageMode === 'shell_only' || S.stageMode === 'tabs_shell') {
      return `
        <div class="lt-main-area">
          <div class="lt-center-col" style="align-items:center;justify-content:center;background:var(--bg-editor)">
            <div style="text-align:center;max-width:520px;padding:24px;border:1px solid var(--border-color);border-radius:10px;background:var(--bg-chrome)">
              <div style="color:var(--accent);font-weight:700;font-size:13px;margin-bottom:6px">
                ${S.stageMode === 'shell_only'
                  ? 'Stage 02 &bull; 13-Menu Bar, Classic/Fluent SVG Toolbar &amp; Status Bar'
                  : 'Stage 03 &bull; Multi-Tab Bar with Color Stripes &amp; Save-State Diskettes'}
              </div>
              <div style="color:var(--fg-muted);font-size:12px">
                Live <code>lube --hot</code> reload active &mdash; loading Scintilla virtualized viewport next...
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const leftHtml = window.LTextDocks ? LTextDocks.renderLeftDock(S) : '';
    const rightHtml = window.LTextDocks ? LTextDocks.renderRightDock(S) : '';
    const bottomHtml = window.LTextDocks ? LTextDocks.renderBottomDock(S) : '';

    let editorsHtml = '';
    if (S.compareDiff && window.LTextDocks && LTextDocks.renderCompareView) {
      editorsHtml = LTextDocks.renderCompareView(S);
    } else if (S.session.splitMode !== 'single') {
      const t1 = activeTab(1);
      const t2 = activeTab(2);
      editorsHtml = `
        ${LTextEditor.renderPane(S, t1, 1, getTabCache(t1))}
        ${LTextEditor.renderPane(S, t2, 2, getTabCache(t2))}
      `;
    } else {
      const t1 = activeTab(1);
      editorsHtml = LTextEditor.renderPane(S, t1, 1, getTabCache(t1));
    }

    return `
      <div class="lt-main-area">
        ${leftHtml}
        <div class="lt-center-col">
          <div class="lt-editors-wrap">${editorsHtml}</div>
          ${bottomHtml}
        </div>
        ${rightHtml}
      </div>
    `;
  }

  let lastAutoFocusedModalKey = '';

  function resetModalFocus() {
    lastAutoFocusedModalKey = '';
  }

  function focusOpenModalControl() {
    const key = S.searchModalTab
      ? ('search:' + S.searchModalTab)
      : (S.activeDialog ? ('dlg:' + S.activeDialog) : (S.incSearchOpen ? 'inc' : ''));
    if (!key) { lastAutoFocusedModalKey = ''; return; }
    if (key === lastAutoFocusedModalKey) return;
    lastAutoFocusedModalKey = key;

    const selMap = {
      'dlg:gotoLine': '#lt-goto-inp',
      'dlg:prompt': '#lt-prompt-inp',
      'dlg:shortcutMapper': '#lt-sm-filter',
      'dlg:udl': '#lt-udl-name',
      'dlg:hash': '#lt-hash-inp',
      'dlg:macroMulti': '#lt-mm-cnt',
      'dlg:columnEditor': '#lt-ce-txt, #lt-ce-init',
      'inc': '#lt-inc-input'
    };
    const sel = S.searchModalTab ? '#lt-srch-q' : selMap[key];
    if (!sel) return;
    const inp = document.querySelector(sel);
    if (inp) {
      inp.focus();
      if (inp.select && inp.type !== 'number') inp.select();
      else if (inp.select && key === 'dlg:gotoLine') inp.select();
    }
  }

  function render() {
    const root = document.getElementById('app');
    if (!root) return;
    if (window.LTextThemes) LTextThemes.applyTheme(S.prefs.theme);
    const zoomScale = (S.prefs.zoomPct || 100) / 100;
    const fsz = Math.max(9, Math.round((S.prefs.fontSize || 13) * zoomScale));
    const lh = Math.max(15, Math.round((S.prefs.lineHeight || 20) * zoomScale));
    document.documentElement.style.setProperty('--ed-size', fsz + 'px');
    document.documentElement.style.setProperty('--ed-lh', lh + 'px');

    // Preserve scrollable dock offsets across full DOM renders; editor panes restore per-tab scroll positions
    captureScrollPositions('[data-dock-scroll]', 'dockScroll', dockScrolls);

    const curWorkspaceDir = (S.session && S.session.workspaceDir) || '';
    if (curWorkspaceDir !== lastDockWorkspaceDir) {
      delete dockScrolls['left:workspace'];
      lastDockWorkspaceDir = curWorkspaceDir;
    }

    root.innerHTML = `
      <div class="lt-workbench">
        ${renderTitleAndMenuBar()}
        ${renderToolbar()}
        ${renderTabBar()}
        ${renderCenterBody()}
        ${renderStatusBar()}
        ${window.LTextSearch ? LTextSearch.renderModal(S) : ''}
        ${window.LTextDocks ? LTextDocks.renderDialog(S) : ''}
        ${S.ctxMenu ? `<div class="lt-ctx-menu" style="left:${Math.min(Math.max(8, S.ctxMenu.x), Math.max(8, window.innerWidth - 240))}px;top:${Math.min(Math.max(8, S.ctxMenu.y), Math.max(8, window.innerHeight - 310))}px">${renderMenuRowsHtml(S.ctxMenu.items)}</div>` : ''}
        ${S.toastMsg ? `<div class="lt-toast">${LTextSyntax.escHtml(S.toastMsg)}</div>` : ''}
      </div>
    `;

    document.querySelectorAll('.lt-scintilla-scroll[data-pane]').forEach(el => {
      const t = activeTab(Number(el.dataset.pane || 1));
      if (t) {
        el.scrollTop = t.scrollTop || 0;
        el.scrollLeft = t.scrollLeft || 0;
      }
    });
    restoreScrollPositions('[data-dock-scroll]', 'dockScroll', dockScrolls);

    if (window.LTextEditor && LTextEditor.bindEvents) LTextEditor.bindEvents(S);
    if (window.LTextDocks && LTextDocks.updateMinimap) LTextDocks.updateMinimap(S);
    syncNativeTitlebarHitRects();
    focusOpenModalControl();

    const ae = document.activeElement;
    const keepFocusElsewhere = !!(S.activeDialog || S.searchModalTab || S.incSearchOpen || (ae && ae.id !== 'lt-key-capture' && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')));
    if (!keepFocusElsewhere && window.LTextEditor && LTextEditor.focusKeyInput) {
      LTextEditor.focusKeyInput();
    }
  }

  function refreshEditorChrome() {
    const t = activeTab();
    if (!t) { render(); return; }
    const cache = getTabCache(t);
    document.querySelectorAll('.lt-tab[data-tab-id]').forEach(el => {
      if (el.dataset.tabId === t.id) {
        const dEl = el.querySelector('.lt-disk');
        if (dEl) {
          const wantHtml = t.readOnly ? LTextIcons.diskReadOnly : (t.dirty ? LTextIcons.diskDirty : LTextIcons.diskClean);
          dEl.outerHTML = wantHtml;
        }
      }
    });
    const sb = document.querySelector('.lt-statusbar');
    if (sb) {
      const tmp = document.createElement('div');
      tmp.innerHTML = renderStatusBar();
      if (tmp.firstElementChild) sb.replaceWith(tmp.firstElementChild);
    }
    const scrollEl = document.querySelector(`.lt-scintilla-scroll[data-pane="${S.session.activePane || 1}"]`);
    if (scrollEl && window.LTextEditor && LTextEditor.refreshVisible) LTextEditor.refreshVisible(S);
  }

  function showContextMenu(x, y, items) {
    S.openMenu = null;
    S.ctxMenu = { x, y, items };
    render();
  }

  function applyInitPayload(msg) {
    S.version = msg.version || S.version;
    S.hotCount = msg.hotCount || 0;
    if (msg.prefs) Object.assign(S.prefs, msg.prefs);
    if (msg.session) Object.assign(S.session, msg.session);
    if (msg.workspaceTree) S.workspaceTree = msg.workspaceTree;
    if (msg.plugins) S.plugins = msg.plugins;
    S.ready = true;
    render();
  }

  function bindGlobalEvents() {
    let dismissedMenuOnDown = '';
    let lastPointerDownTs = 0;
    const handleOutsidePointer = (e) => {
      const now = Date.now();
      if (e.type === 'pointerdown') lastPointerDownTs = now;
      else if (now - lastPointerDownTs <= 80) return;

      const t = e.target instanceof Element ? e.target : null;
      if (t && t.closest('.lt-tb-btn, .lt-dd-row, .lt-ctx-menu .lt-dd-row')) {
        e.preventDefault();
      }
      dismissedMenuOnDown = '';
      let changed = false;
      if (S.openMenu && (!t || !t.closest('.lt-dropdown, [data-menu]'))) {
        S.openMenu = null;
        changed = true;
      } else if (S.openMenu && t) {
        const mEl = t.closest('[data-menu]');
        if (mEl && mEl.dataset.menu === S.openMenu && !t.closest('.lt-dropdown')) {
          dismissedMenuOnDown = S.openMenu;
          S.openMenu = null;
          changed = true;
        }
      }
      if (S.ctxMenu && (!t || !t.closest('.lt-ctx-menu'))) {
        S.ctxMenu = null;
        changed = true;
      }
      if (changed) render();
    };
    window.addEventListener('pointerdown', handleOutsidePointer, true);
    window.addEventListener('mousedown', handleOutsidePointer, true);
    window.addEventListener('blur', () => {
      if (S.openMenu || S.ctxMenu) {
        S.openMenu = null; S.ctxMenu = null; render();
      }
    });

    document.addEventListener('mouseover', (e) => {
      if (!S.openMenu) return;
      const mEl = e.target instanceof Element ? e.target.closest('.lt-menu-item[data-menu]') : null;
      if (mEl && mEl.dataset.menu && mEl.dataset.menu !== S.openMenu) {
        S.openMenu = mEl.dataset.menu;
        render();
      }
    });

    document.addEventListener('contextmenu', (e) => {
      const tabEl = e.target instanceof Element ? e.target.closest('.lt-tab[data-tab-id]') : null;
      if (!tabEl) return;
      e.preventDefault();
      e.stopPropagation();
      const tid = tabEl.dataset.tabId;
      const tObj = (S.session.tabs || []).find(t => t.id === tid);
      if (!tObj) return;
      showContextMenu(e.clientX, e.clientY, [
        { label: tObj.pinned ? 'Unpin Tab' : 'Pin Tab', cmd: 'tab.togglePin', payload: { id: tid } },
        { label: 'Rename...', cmd: 'file.rename', payload: { id: tid } },
        { label: 'Save', cmd: 'file.save', payload: { id: tid } },
        { label: 'Clone to Other View (Split)', cmd: 'view.cloneToOtherView', payload: { id: tid } },
        { sep: true },
        { label: 'Tab Color: Default', cmd: 'tab.setColor', payload: { id: tid, color: 'none' } },
        { label: 'Tab Color: Blue', cmd: 'tab.setColor', payload: { id: tid, color: 'blue' } },
        { label: 'Tab Color: Green', cmd: 'tab.setColor', payload: { id: tid, color: 'green' } },
        { label: 'Tab Color: Gold', cmd: 'tab.setColor', payload: { id: tid, color: 'gold' } },
        { label: 'Tab Color: Purple', cmd: 'tab.setColor', payload: { id: tid, color: 'purple' } },
        { label: 'Tab Color: Red', cmd: 'tab.setColor', payload: { id: tid, color: 'red' } },
        { sep: true },
        { label: 'Close Tab', cmd: 'file.closeTabById', payload: { id: tid } },
        { label: 'Close All Others', cmd: 'file.closeOthers', payload: { id: tid } },
        { label: 'Close All', cmd: 'file.closeAll' }
      ]);
    });

    document.addEventListener('input', (e) => {
      if (!(e.target instanceof Element) || e.target.id !== 'lt-inc-input') return;
      S.incQuery = e.target.value;
      S.searchOpts.query = S.incQuery;
      const tab = activeTab();
      if (!tab) return;
      const cache = getTabCache(tab);
      if (!S.incQuery) {
        cache.sel = null;
        refreshEditorChrome();
        return;
      }
      const qLower = S.incQuery.toLowerCase();
      const idx = (tab.content || '').toLowerCase().indexOf(qLower);
      if (idx >= 0) {
        let acc = 0;
        for (let r = 0; r < cache.lines.length; r++) {
          const llen = cache.lines[r].length;
          if (acc + llen >= idx) {
            const c1 = idx - acc;
            const c2 = Math.min(llen, c1 + S.incQuery.length);
            cache.sel = { r1: r, c1, r2: r, c2, len: S.incQuery.length };
            cache.colSel = null;
            tab.cursorLine = r + 1;
            tab.cursorCol = c2 + 1;
            break;
          }
          acc += llen + 1;
        }
        if (window.LTextEditor && LTextEditor.scrollCaretIntoView) LTextEditor.scrollCaretIntoView(S);
      } else {
        cache.sel = null;
      }
      refreshEditorChrome();
    });

    document.addEventListener('keydown', (e) => {
      if (!(e.target instanceof Element) || e.target.id !== 'lt-inc-input') return;
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        S.searchOpts.query = e.target.value;
        execCommand(e.shiftKey ? 'search.findPrev' : 'search.findNext');
      }
    }, true);

    document.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-close-tab]');
      if (closeBtn) {
        e.stopPropagation();
        execCommand('file.closeTabById', { id: closeBtn.dataset.closeTab });
        return;
      }
      const tabEl = e.target.closest('[data-tab-id]');
      if (tabEl) {
        const tid = tabEl.dataset.tabId;
        if (S.session.splitMode !== 'single' && S.session.activePane === 2) {
          S.session.secondaryTabId = tid;
        } else {
          S.session.activeTabId = tid;
        }
        S.compareDiff = null;
        scheduleSessionSync();
        render();
        return;
      }
      const cmdEl = e.target.closest('[data-cmd]');
      if (cmdEl) {
        e.stopPropagation();
        execCommand(cmdEl.dataset.cmd, cmdEl.dataset);
        return;
      }
      const menuEl = e.target.closest('[data-menu]');
      if (menuEl) {
        e.stopPropagation();
        const lbl = menuEl.dataset.menu;
        if (dismissedMenuOnDown === lbl) {
          dismissedMenuOnDown = '';
          return;
        }
        S.ctxMenu = null;
        S.openMenu = (S.openMenu === lbl) ? null : lbl;
        render();
        return;
      }
      if (S.openMenu || S.ctxMenu) {
        S.openMenu = null;
        S.ctxMenu = null;
        render();
      }
    });

    document.addEventListener('dblclick', (e) => {
      if (e.target.closest('[data-action="titlebar-dbl"]') && !e.target.closest('.lt-menu-item')) {
        try {
          window.webkit.messageHandlers.ltext.postMessage('__ltext_zoom');
        } catch (_) {}
      }
    });

    window.addEventListener('resize', () => {
      syncNativeTitlebarHitRects();
      if (window.LTextEditor && LTextEditor.refreshVisible) LTextEditor.refreshVisible(S);
    });

    window.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const t = e.target instanceof Element ? e.target : null;
      const inFormField = !!(t && t.id !== 'lt-key-capture' && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
      const mod = IS_MAC ? (e.metaKey && !e.ctrlKey) : (e.metaKey || e.ctrlKey);
      const lk = (e.key || '').toLowerCase();

      if (e.key === 'Escape') {
        if (S.openMenu || S.ctxMenu || S.searchModalTab || S.activeDialog || S.incSearchOpen) {
          e.preventDefault(); e.stopPropagation();
          S.openMenu = null; S.ctxMenu = null; S.searchModalTab = ''; S.activeDialog = null; S.incSearchOpen = false;
          render();
          return;
        }
        const tab = activeTab();
        const cache = tab ? getTabCache(tab) : null;
        if (cache && (cache.sel || cache.colSel || (cache.extraCarets && cache.extraCarets.length))) {
          e.preventDefault();
          cache.sel = null; cache.colSel = null; cache.extraCarets = [];
          refreshEditorChrome();
        }
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && lk === 'n') { e.preventDefault(); e.stopPropagation(); execCommand('file.new'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'o') { e.preventDefault(); e.stopPropagation(); execCommand('file.open'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'o') { e.preventDefault(); e.stopPropagation(); execCommand('file.openWorkspace'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'r') { e.preventDefault(); e.stopPropagation(); execCommand('file.reloadFromDisk'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 's') { e.preventDefault(); e.stopPropagation(); execCommand('file.save'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 's') { e.preventDefault(); e.stopPropagation(); execCommand('file.saveAs'); return; }
      if (mod && e.altKey && !e.shiftKey && lk === 's') { e.preventDefault(); e.stopPropagation(); execCommand('file.saveAll'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'w') { e.preventDefault(); e.stopPropagation(); execCommand('file.closeTab'); return; }
      if (mod && e.altKey && !e.shiftKey && lk === 't') { e.preventDefault(); e.stopPropagation(); execCommand('file.restoreClosed'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'p') { e.preventDefault(); e.stopPropagation(); execCommand('file.exportPdf'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === ',') { e.preventDefault(); e.stopPropagation(); execCommand('settings.preferences'); return; }

      if (mod && e.shiftKey && !e.altKey && lk === 'f') { e.preventDefault(); e.stopPropagation(); execCommand('search.findInFiles'); return; }
      if (mod && e.altKey && (lk === 'f' || lk === 'h')) { e.preventDefault(); e.stopPropagation(); execCommand('search.replace'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'f') { e.preventDefault(); e.stopPropagation(); execCommand('search.find'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'g') { e.preventDefault(); e.stopPropagation(); execCommand('search.findNext'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'g') { e.preventDefault(); e.stopPropagation(); execCommand('search.findPrev'); return; }
      if (e.key === 'F3' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); execCommand(e.shiftKey ? 'search.findPrev' : 'search.findNext'); return; }
      if (!IS_MAC && mod && !e.shiftKey && !e.altKey && lk === 'h') { e.preventDefault(); e.stopPropagation(); execCommand('search.replace'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'm') { e.preventDefault(); e.stopPropagation(); execCommand('search.mark'); return; }
      if (mod && e.altKey && !e.shiftKey && lk === 'i') { e.preventDefault(); e.stopPropagation(); execCommand('search.incremental'); return; }
      if (mod && e.altKey && !e.shiftKey && lk === 'b') { e.preventDefault(); e.stopPropagation(); execCommand('bookmark.toggle'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'l') { e.preventDefault(); e.stopPropagation(); execCommand('search.gotoLine'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'b') { e.preventDefault(); e.stopPropagation(); execCommand('search.gotoBrace'); return; }

      if (mod && e.shiftKey && !e.altKey && lk === 'p') { e.preventDefault(); e.stopPropagation(); execCommand('macro.playback'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'h') { e.preventDefault(); e.stopPropagation(); execCommand('plugins.toggleHexView'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'd') { e.preventDefault(); e.stopPropagation(); execCommand('plugins.comparePlus'); return; }
      if (mod && !e.shiftKey && !e.altKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); e.stopPropagation(); execCommand('view.zoomIn'); return; }
      if (mod && !e.shiftKey && !e.altKey && e.key === '-') { e.preventDefault(); e.stopPropagation(); execCommand('view.zoomOut'); return; }
      if (mod && !e.shiftKey && !e.altKey && e.key === '0') { e.preventDefault(); e.stopPropagation(); execCommand('view.zoomReset'); return; }
      if (mod && !e.shiftKey && !e.altKey && ['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < (S.session.tabs || []).length) {
          e.preventDefault(); e.stopPropagation();
          S.session.activeTabId = S.session.tabs[idx].id;
          S.compareDiff = null; scheduleSessionSync(); render();
        }
        return;
      }

      if (e.key === 'F5' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); execCommand('run.openModal'); return; }
      if (e.key === 'F6' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); execCommand('plugins.nppExec'); return; }
      if (e.key === 'F2' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); execCommand('bookmark.toggle'); return; }
      if (e.key === 'F2' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); execCommand('bookmark.prev'); return; }
      if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); execCommand('bookmark.next'); return; }

      if (inFormField) return;

      // Active editor & non-form editing shortcuts
      if (mod && !e.shiftKey && !e.altKey && lk === 'z') { e.preventDefault(); e.stopPropagation(); execCommand('edit.undo'); return; }
      if ((mod && e.shiftKey && !e.altKey && lk === 'z') || (e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && lk === 'y')) {
        e.preventDefault(); e.stopPropagation(); execCommand('edit.redo'); return;
      }
      if (mod && !e.shiftKey && !e.altKey && lk === 'c') { e.preventDefault(); e.stopPropagation(); execCommand('edit.copy'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'x') { e.preventDefault(); e.stopPropagation(); execCommand('edit.cut'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'v') { e.preventDefault(); e.stopPropagation(); execCommand('edit.paste'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'a') { e.preventDefault(); e.stopPropagation(); execCommand('edit.selectAll'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'd') { e.preventDefault(); e.stopPropagation(); execCommand('edit.duplicateLine'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'j') { e.preventDefault(); e.stopPropagation(); execCommand('edit.joinLines'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === '/') { e.preventDefault(); e.stopPropagation(); execCommand('edit.toggleComment'); return; }
      if (mod && !e.shiftKey && !e.altKey && lk === 'u') { e.preventDefault(); e.stopPropagation(); execCommand('edit.lowerCase'); return; }
      if (mod && e.shiftKey && !e.altKey && lk === 'u') { e.preventDefault(); e.stopPropagation(); execCommand('edit.upperCase'); return; }
      if (e.altKey && !mod && !e.shiftKey && lk === 'c') { e.preventDefault(); e.stopPropagation(); execCommand('edit.columnEditor'); return; }
      if (e.altKey && !mod && !e.shiftKey && lk === 'z') { e.preventDefault(); e.stopPropagation(); execCommand('view.toggleWordWrap'); return; }
      if (e.altKey && !mod && !e.shiftKey && e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); execCommand('edit.moveLineUp'); return; }
      if (e.altKey && !mod && !e.shiftKey && e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); execCommand('edit.moveLineDown'); return; }
    }, true);
  }

  function connectWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/ws');
    S.ws = ws;
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'init') {
          applyInitPayload(msg);
        } else if (msg.type === 'rpc_result') {
          const fn = S.rpcPending.get(msg.id);
          if (fn) { S.rpcPending.delete(msg.id); fn(msg.result); }
        } else if (msg.type === 'command') {
          execCommand(msg.command);
        } else if (msg.type === 'hot_reload') {
          if (msg.target === 'css') {
            const link = document.getElementById('ltext-main-css');
            if (link) link.href = '/styles.css?t=' + Date.now();
          } else {
            location.reload();
          }
        }
      } catch (_) {}
    };
    ws.onclose = () => setTimeout(connectWs, 800);
  }

  // Tail -f monitoring loop for tabs with monitoring=true
  setInterval(async () => {
    for (const t of (S.session.tabs || [])) {
      if (t.monitoring && t.filePath) {
        const r = await rpc('file.tailPoll', { filePath: t.filePath, lastMtime: t._lastMtime || 0 });
        if (r && r.ok) {
          t._lastMtime = r.mtime || t._lastMtime;
          if (r.changed && typeof r.text === 'string' && r.text !== t.content) {
            t.content = r.text;
            const c = getTabCache(t);
            t.cursorLine = c.lines.length;
            render();
          }
        }
      }
    }
  }, 1000);

  bindGlobalEvents();
  connectWs();

  return { S, TabCache, getTabCache, activeTab, rpc, scheduleSessionSync, toast, execCommand, render, refreshEditorChrome, showContextMenu, resetModalFocus, getMenuCatalog: () => MENUS };
})();
