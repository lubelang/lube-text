// themes.js - 12 Authentic Notepad++ Style Configurator Themes for Lube Text
window.LTextThemes = (() => {
  const THEMES = {
    'DarkModeDefault': {
      name: 'DarkModeDefault', light: false,
      bgChrome: '#1c2024', bgToolbar: '#23282e', bgTabs: '#181b1f', bgTabActive: '#262c33',
      bgEditor: '#1e2227', bgGutter: '#191d22', bgCaretLine: '#272d35', bgSel: 'rgba(59, 130, 246, 0.30)',
      bgDock: '#1a1e23', bgStatus: '#16191d', border: '#2e353e',
      fgText: '#d8dee9', fgMuted: '#7f8c9a', fgLineNo: '#616e7c', accent: '#73d13d',
      kw: '#569cd6', kw2: '#c586c0', str: '#ce9178', num: '#b5cea8', cmt: '#6a9955', fn: '#dcdcaa', op: '#89ddff', tag: '#4ec9b0'
    },
    'Classic Light': {
      name: 'Classic Light', light: true,
      bgChrome: '#eceff3', bgToolbar: '#f4f6f9', bgTabs: '#dfe4ea', bgTabActive: '#ffffff',
      bgEditor: '#ffffff', bgGutter: '#f1f3f6', bgCaretLine: '#eef6ff', bgSel: 'rgba(37, 99, 235, 0.22)',
      bgDock: '#f6f8fa', bgStatus: '#e5e9f0', border: '#cbd2d9',
      fgText: '#1f2933', fgMuted: '#52606d', fgLineNo: '#7b8794', accent: '#16a34a',
      kw: '#0000ff', kw2: '#800080', str: '#a31515', num: '#098658', cmt: '#008000', fn: '#795e26', op: '#0451a5', tag: '#800000'
    },
    'Obsidian': {
      name: 'Obsidian', light: false,
      bgChrome: '#1e2224', bgToolbar: '#252a2d', bgTabs: '#181c1e', bgTabActive: '#293134',
      bgEditor: '#293134', bgGutter: '#22282a', bgCaretLine: '#323c40', bgSel: 'rgba(147, 199, 99, 0.26)',
      bgDock: '#202628', bgStatus: '#181c1e', border: '#384246',
      fgText: '#e0e2e4', fgMuted: '#818e96', fgLineNo: '#66747b', accent: '#93c763',
      kw: '#93c763', kw2: '#678cb1', str: '#ec7600', num: '#ffcd22', cmt: '#7d8c93', fn: '#e8e2b7', op: '#a082bd', tag: '#8cbbad'
    },
    'Monokai': {
      name: 'Monokai', light: false,
      bgChrome: '#1e1f1c', bgToolbar: '#242521', bgTabs: '#191a17', bgTabActive: '#272822',
      bgEditor: '#272822', bgGutter: '#21221d', bgCaretLine: '#34352f', bgSel: 'rgba(166, 226, 46, 0.24)',
      bgDock: '#20211c', bgStatus: '#181915', border: '#3b3c35',
      fgText: '#f8f8f2', fgMuted: '#90908a', fgLineNo: '#75715e', accent: '#a6e22e',
      kw: '#f92672', kw2: '#66d9ef', str: '#e6db74', num: '#ae81ff', cmt: '#75715e', fn: '#a6e22e', op: '#f92672', tag: '#fd971f'
    },
    'Dracula': {
      name: 'Dracula', light: false,
      bgChrome: '#1e1f29', bgToolbar: '#242633', bgTabs: '#191a21', bgTabActive: '#282a36',
      bgEditor: '#282a36', bgGutter: '#21222c', bgCaretLine: '#343746', bgSel: 'rgba(189, 147, 249, 0.28)',
      bgDock: '#21222c', bgStatus: '#191a21', border: '#3c3f51',
      fgText: '#f8f8f2', fgMuted: '#8b93b8', fgLineNo: '#6272a4', accent: '#50fa7b',
      kw: '#ff79c6', kw2: '#bd93f9', str: '#f1fa8c', num: '#bd93f9', cmt: '#6272a4', fn: '#50fa7b', op: '#8be9fd', tag: '#ffb86c'
    },
    'Solarized Dark': {
      name: 'Solarized Dark', light: false,
      bgChrome: '#00212b', bgToolbar: '#052935', bgTabs: '#001b24', bgTabActive: '#002b36',
      bgEditor: '#002b36', bgGutter: '#073642', bgCaretLine: '#093946', bgSel: 'rgba(38, 139, 210, 0.30)',
      bgDock: '#02252f', bgStatus: '#001b24', border: '#0f4552',
      fgText: '#93a1a1', fgMuted: '#657b83', fgLineNo: '#586e75', accent: '#859900',
      kw: '#859900', kw2: '#268bd2', str: '#2aa198', num: '#d33682', cmt: '#586e75', fn: '#b58900', op: '#cb4b16', tag: '#268bd2'
    },
    'Solarized Light': {
      name: 'Solarized Light', light: true,
      bgChrome: '#eee8d5', bgToolbar: '#f5efdc', bgTabs: '#e4decb', bgTabActive: '#fdf6e3',
      bgEditor: '#fdf6e3', bgGutter: '#eee8d5', bgCaretLine: '#f3ecd8', bgSel: 'rgba(38, 139, 210, 0.22)',
      bgDock: '#f3eedc', bgStatus: '#e5dfc9', border: '#d5ceb8',
      fgText: '#586e75', fgMuted: '#839496', fgLineNo: '#93a1a1', accent: '#859900',
      kw: '#859900', kw2: '#268bd2', str: '#2aa198', num: '#d33682', cmt: '#93a1a1', fn: '#b58900', op: '#cb4b16', tag: '#268bd2'
    },
    'Nord': {
      name: 'Nord', light: false,
      bgChrome: '#242933', bgToolbar: '#2b303c', bgTabs: '#1f242d', bgTabActive: '#2e3440',
      bgEditor: '#2e3440', bgGutter: '#282d38', bgCaretLine: '#3b4252', bgSel: 'rgba(136, 192, 208, 0.26)',
      bgDock: '#262b36', bgStatus: '#1f242d', border: '#3d4555',
      fgText: '#d8dee9', fgMuted: '#818c9e', fgLineNo: '#616e88', accent: '#a3be8c',
      kw: '#81a1c1', kw2: '#b48ead', str: '#a3be8c', num: '#b48ead', cmt: '#616e88', fn: '#88c0d0', op: '#8fbcbb', tag: '#ebcb8b'
    },
    'Zenburn': {
      name: 'Zenburn', light: false,
      bgChrome: '#303030', bgToolbar: '#383838', bgTabs: '#2a2a2a', bgTabActive: '#3f3f3f',
      bgEditor: '#3f3f3f', bgGutter: '#353535', bgCaretLine: '#484848', bgSel: 'rgba(127, 159, 127, 0.30)',
      bgDock: '#343434', bgStatus: '#292929', border: '#4f4f4f',
      fgText: '#dcdccc', fgMuted: '#9f9f90', fgLineNo: '#7f7f70', accent: '#8cd0d3',
      kw: '#f0dfaf', kw2: '#dfaf8f', str: '#cc9393', num: '#8cd0d3', cmt: '#7f9f7f', fn: '#93e0e3', op: '#f0efd0', tag: '#e3ceab'
    },
    'Bespin': {
      name: 'Bespin', light: false,
      bgChrome: '#211c18', bgToolbar: '#29221d', bgTabs: '#1b1714', bgTabActive: '#28211c',
      bgEditor: '#28211c', bgGutter: '#221c17', bgCaretLine: '#332a24', bgSel: 'rgba(93, 158, 224, 0.28)',
      bgDock: '#231d18', bgStatus: '#1a1613', border: '#3d332c',
      fgText: '#baae9e', fgMuted: '#7d7367', fgLineNo: '#665d52', accent: '#54be0d',
      kw: '#5ea6ea', kw2: '#9b859d', str: '#54be0d', num: '#cf6a4c', cmt: '#666666', fn: '#f9ee98', op: '#cf7d34', tag: '#ac885b'
    },
    'Twilight': {
      name: 'Twilight', light: false,
      bgChrome: '#121212', bgToolbar: '#1a1a1a', bgTabs: '#0f0f0f', bgTabActive: '#141414',
      bgEditor: '#141414', bgGutter: '#191919', bgCaretLine: '#202020', bgSel: 'rgba(205, 168, 105, 0.26)',
      bgDock: '#171717', bgStatus: '#0e0e0e', border: '#2a2a2a',
      fgText: '#f8f8f8', fgMuted: '#888888', fgLineNo: '#5f5a60', accent: '#8f9d6a',
      kw: '#cda869', kw2: '#9b703f', str: '#8f9d6a', num: '#cf6a4c', cmt: '#5f5a60', fn: '#9b859d', op: '#afc4db', tag: '#e9c062'
    },
    'Ruby Blue': {
      name: 'Ruby Blue', light: false,
      bgChrome: '#0e1b26', bgToolbar: '#122230', bgTabs: '#0b151e', bgTabActive: '#112435',
      bgEditor: '#112435', bgGutter: '#0e1e2c', bgCaretLine: '#173047', bgSel: 'rgba(20, 148, 255, 0.30)',
      bgDock: '#0f1e2c', bgStatus: '#0a141d', border: '#1e3952',
      fgText: '#ffffff', fgMuted: '#7a9ab8', fgLineNo: '#547594', accent: '#73d13d',
      kw: '#f4c20b', kw2: '#eb5368', str: '#44b4cc', num: '#82c600', cmt: '#428bdd', fn: '#ffffff', op: '#1994ff', tag: '#f08047'
    }
  };

  function applyTheme(name) {
    const t = THEMES[name] || THEMES['DarkModeDefault'];
    const r = document.documentElement.style;
    r.setProperty('--bg-chrome', t.bgChrome);
    r.setProperty('--bg-toolbar', t.bgToolbar);
    r.setProperty('--bg-tabs', t.bgTabs);
    r.setProperty('--bg-tab-active', t.bgTabActive);
    r.setProperty('--bg-editor', t.bgEditor);
    r.setProperty('--bg-gutter', t.bgGutter);
    r.setProperty('--bg-caret-line', t.bgCaretLine);
    r.setProperty('--bg-sel', t.bgSel);
    r.setProperty('--bg-dock', t.bgDock);
    r.setProperty('--bg-status', t.bgStatus);
    r.setProperty('--border-color', t.border);
    r.setProperty('--fg-text', t.fgText);
    r.setProperty('--fg-muted', t.fgMuted);
    r.setProperty('--fg-lineno', t.fgLineNo);
    r.setProperty('--accent', t.accent);
    r.setProperty('--tok-kw', t.kw);
    r.setProperty('--tok-kw2', t.kw2);
    r.setProperty('--tok-str', t.str);
    r.setProperty('--tok-num', t.num);
    r.setProperty('--tok-cmt', t.cmt);
    r.setProperty('--tok-fn', t.fn);
    r.setProperty('--tok-op', t.op);
    r.setProperty('--tok-tag', t.tag);
    document.body.classList.toggle('theme-light', !!t.light);
    document.body.classList.toggle('theme-dark', !t.light);
    return t;
  }

  return { THEMES, list: Object.keys(THEMES), applyTheme };
})();
