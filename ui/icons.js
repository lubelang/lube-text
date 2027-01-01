// icons.js - Crisp Inline SVG Icons for Lube Text (Notepad++ Classic & Fluent Toolbar, Diskettes, Gutters)
window.LTextIcons = (() => {
  const s = (body, vb = '0 0 16 16', cls = 'lt-ico') =>
    `<svg class="${cls}" viewBox="${vb}" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

  return {
    chameleon: `<svg class="lt-logo-ico" viewBox="0 0 24 24" width="17" height="17" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="#183824" stroke="#73d13d" stroke-width="1.6"/>
      <path d="M6.5 7.5h7M6.5 11h9M6.5 14.5h5.5" stroke="#b7eb8f" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M15.5 14.5v4M13.5 16.5h4" stroke="#73d13d" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`,
    diskClean: `<svg class="lt-disk clean" viewBox="0 0 14 14" width="12" height="12" fill="none">
      <path d="M2 2.5A1.5 1.5 0 0 1 3.5 1h6.3l2.2 2.2v8.3A1.5 1.5 0 0 1 10.5 13h-7A1.5 1.5 0 0 1 2 11.5v-9Z" fill="#2b7de9" stroke="#69b1ff" stroke-width="0.9"/>
      <rect x="4" y="1.6" width="4.8" height="3.2" rx="0.5" fill="#e6f4ff"/>
      <rect x="3.6" y="7.4" width="6.8" height="4.4" rx="0.6" fill="#bae0ff"/>
    </svg>`,
    diskDirty: `<svg class="lt-disk dirty" viewBox="0 0 14 14" width="12" height="12" fill="none">
      <path d="M2 2.5A1.5 1.5 0 0 1 3.5 1h6.3l2.2 2.2v8.3A1.5 1.5 0 0 1 10.5 13h-7A1.5 1.5 0 0 1 2 11.5v-9Z" fill="#d9363e" stroke="#ff7875" stroke-width="0.9"/>
      <rect x="4" y="1.6" width="4.8" height="3.2" rx="0.5" fill="#fff1f0"/>
      <rect x="3.6" y="7.4" width="6.8" height="4.4" rx="0.6" fill="#ffccc7"/>
    </svg>`,
    diskReadOnly: `<svg class="lt-disk ro" viewBox="0 0 14 14" width="12" height="12" fill="none">
      <path d="M2 2.5A1.5 1.5 0 0 1 3.5 1h6.3l2.2 2.2v8.3A1.5 1.5 0 0 1 10.5 13h-7A1.5 1.5 0 0 1 2 11.5v-9Z" fill="#64748b" stroke="#94a3b8" stroke-width="0.9"/>
      <rect x="4.2" y="6.8" width="5.6" height="4.4" rx="0.8" fill="#e2e8f0"/>
    </svg>`,
    pin: s('<path d="M9.5 2.5 13.5 6.5 11 9l-.5 3.5L7 9 3.5 12.5M7 5l4 4"/>'),
    close: s('<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/>'),
    newFile: s('<path d="M3.5 2h6l3 3v9h-9V2Z"/><path d="M9.5 2v3h3M6 9.5h4M8 7.5v4"/>'),
    openFile: s('<path d="M2 4.5h4l1.5 1.5H14v6.5H2V4.5Z"/><path d="M2 7h12"/>'),
    save: s('<path d="M2.5 2.5h8.8l2.2 2.2v8.8h-11v-11Z"/><path d="M5 2.5v3.2h5V2.5M4.5 9.2h7v4.3h-7V9.2Z"/>'),
    saveAll: s('<path d="M2 4h7.5l2 2v7.5H2V4Z"/><path d="M4.5 1.8H12l2 2v7.5"/>'),
    closeTab: s('<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"/>'),
    printPdf: s('<path d="M4.5 5V2.5h7V5"/><rect x="2.5" y="5" width="11" height="6" rx="1.2"/><rect x="4.5" y="9.5" width="7" height="4"/>'),
    cut: s('<circle cx="4.5" cy="11.5" r="2"/><circle cx="11.5" cy="11.5" r="2"/><path d="M5.8 10L12 3M10.2 10L4 3"/>'),
    copy: s('<rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M3 10.5V3a1 1 0 0 1 1-1h7.5"/>'),
    paste: s('<rect x="3.5" y="3.5" width="9" height="10.5" rx="1.3"/><path d="M6 2h4v2.5H6V2Z"/>'),
    undo: s('<path d="M5.5 5.5 2.5 8.5l3 3"/><path d="M3 8.5h6.5a3.5 3.5 0 1 1 0 7H8"/>'),
    redo: s('<path d="M10.5 5.5l3 3-3 3"/><path d="M13 8.5H6.5a3.5 3.5 0 1 0 0 7H8"/>'),
    selectAll: s('<rect x="2.5" y="2.5" width="11" height="11" rx="1.5" stroke-dasharray="2 2"/><path d="M5 5.5h6M5 8h6M5 10.5h4"/>'),
    find: s('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3 13.8 13.8"/>'),
    replace: s('<path d="M3 5h8M8.5 2.5 11 5 8.5 7.5"/><path d="M13 11H5M7.5 8.5 5 11l2.5 2.5"/>'),
    findInFiles: s('<path d="M2 4h4l1.4 1.5H13v5"/><circle cx="10.5" cy="11" r="2.6"/><path d="M12.5 13l1.8 1.8"/>'),
    zoomIn: s('<circle cx="7" cy="7" r="4.3"/><path d="M7 5v4M5 7h4M10.3 10.3l3.4 3.4"/>'),
    zoomOut: s('<circle cx="7" cy="7" r="4.3"/><path d="M5 7h4M10.3 10.3l3.4 3.4"/>'),
    wordWrap: s('<path d="M2.5 4h11M2.5 8h8.5a2 2 0 1 1 0 4H8"/><path d="M9.5 10.3 7.7 12l1.8 1.7"/>'),
    pilcrow: s('<path d="M10.5 2.5v11M13 2.5v11M13 2.5H7a3 3 0 0 0 0 6h3.5"/>'),
    indentGuide: s('<path d="M3 2.5v11M6.5 4.5h7M6.5 8h7M6.5 11.5h7"/>'),
    splitView: s('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M8 2.5v11"/>'),
    syncScroll: s('<path d="M5 3v10M3 5l2-2 2 2M11 3v10M9 11l2 2 2-2"/>'),
    folderTree: s('<path d="M2 3.5h3.5L7 5h7v7.5H2V3.5Z"/>'),
    docMap: s('<rect x="2.5" y="2" width="11" height="12" rx="1.3"/><rect x="4" y="4.5" width="8" height="3.5" stroke="#fa8c16"/>'),
    fnList: s('<path d="M3 4.5h2M7 4.5h6M3 8h2M7 8h6M3 11.5h2M7 11.5h6"/>'),
    hex: s('<path d="M4.5 3.5v9M8.5 3.5v9M4.5 8h4M11 5.5l2.5 5M13.5 5.5l-2.5 5"/>'),
    diff: s('<path d="M5 3.5v6M2.5 6.5h5M10 6.5h4M9.5 11.5h4.5"/>'),
    terminal: s('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M4.5 6l2.5 2-2.5 2M8.5 10.5h3"/>'),
    macroRec: `<svg class="lt-ico" viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="4.6" fill="#ef4444"/></svg>`,
    macroStop: `<svg class="lt-ico" viewBox="0 0 16 16" width="15" height="15"><rect x="4" y="4" width="8" height="8" rx="1.2" fill="currentColor"/></svg>`,
    macroPlay: `<svg class="lt-ico" viewBox="0 0 16 16" width="15" height="15"><path d="M5 3.5 12.5 8 5 12.5V3.5Z" fill="#22c55e"/></svg>`,
    macroMulti: s('<path d="M3.5 4 9.5 8l-6 4V4ZM8.5 4l6 4-6 4V4Z"/>'),
    plugin: s('<path d="M6 2.5v3M10 2.5v3M4 5.5h8v3a4 4 0 0 1-8 0v-3ZM8 12.5v2"/>'),
    palette: s('<circle cx="8" cy="8" r="5.5"/><circle cx="6" cy="6.5" r="0.8" fill="currentColor"/><circle cx="9.5" cy="6" r="0.8" fill="currentColor"/><circle cx="10.5" cy="9" r="0.8" fill="currentColor"/>'),
    bolt: s('<path d="M9 2 4 9h4l-1 5 5-7H8l1-5Z"/>'),
    tail: s('<path d="M2.5 4.5h11M2.5 8h7.5M2.5 11.5h5.5"/><circle cx="12" cy="11" r="2" fill="#22c55e"/>')
  };
})();
