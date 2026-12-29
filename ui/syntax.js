// syntax.js - Fast Single-Pass Tokenizer for 52+ Languages + UDL + Code Folding + Function List + Brace Match
window.LTextSyntax = (() => {
  const LANGUAGES = [
    'Normal Text', 'Lube', 'C', 'C++', 'Rust', 'Go', 'Zig', 'Python', 'JavaScript', 'TypeScript',
    'JSON', 'XML', 'HTML', 'CSS', 'SCSS', 'Markdown', 'SQL', 'Bash', 'Zsh', 'PowerShell',
    'YAML', 'TOML', 'INI', 'Java', 'Kotlin', 'Swift', 'C#', 'Objective-C', 'PHP', 'Ruby',
    'Lua', 'Perl', 'R', 'Julia', 'Dart', 'Scala', 'Haskell', 'Elixir', 'Erlang', 'Clojure',
    'Lisp', 'Scheme', 'OCaml', 'F#', 'Fortran', 'Assembly', 'Verilog', 'VHDL', 'CMake',
    'Makefile', 'Dockerfile', 'Diff', 'Log'
  ];

  const KW_SETS = {
    'Lube': new Set(['fn','imut','mut','if','else','for','in','while','return','break','continue','import','try','catch','and','or','not','true','false','Number','str','Bool','List','Object','Bytes']),
    'C': new Set(['auto','break','case','char','const','continue','default','do','double','else','enum','extern','float','for','goto','if','inline','int','long','register','restrict','return','short','signed','sizeof','static','struct','switch','typedef','union','unsigned','void','volatile','while','bool','size_t','uint8_t','uint16_t','uint32_t','uint64_t','int32_t','int64_t','NULL','true','false']),
    'C++': new Set(['alignas','auto','bool','break','case','catch','char','class','const','constexpr','continue','default','delete','do','double','else','enum','explicit','extern','false','final','float','for','friend','if','inline','int','long',' mutable','namespace','new','noexcept','nullptr','operator','override','private','protected','public','return','short','sizeof','static','struct','switch','template','this','throw','true','try','typedef','typename','union','unsigned','using','virtual','void','volatile','while']),
    'Rust': new Set(['as','async','await','break','const','continue','crate','dyn','else','enum','extern','false','fn','for','if','impl','in','let','loop','match','mod','move','mut','pub','ref','return','self','Self','static','struct','super','trait','true','type','unsafe','use','where','while','u8','u16','u32','u64','usize','i32','i64','String','Vec','Option','Result']),
    'Go': new Set(['break','case','chan','const','continue','default','defer','else','fallthrough','for','func','go','goto','if','import','interface','map','package','range','return','select','struct','switch','type','var','string','int','bool','byte','error','nil','true','false']),
    'Python': new Set(['False','None','True','and','as','assert','async','await','break','class','continue','def','del','elif','else','except','finally','for','from','global','if','import','in','is','lambda','nonlocal','not','or','pass','raise','return','try','while','with','yield','self']),
    'JavaScript': new Set(['async','await','break','case','catch','class','const','continue','debugger','default','delete','do','else','export','extends','false','finally','for','from','function','if','import','in','instanceof','let','new','null','of','return','static','super','switch','this','throw','true','try','typeof','undefined','var','void','while','yield']),
    'SQL': new Set(['SELECT','FROM','WHERE','JOIN','LEFT','RIGHT','INNER','OUTER','ON','GROUP','BY','ORDER','HAVING','LIMIT','OFFSET','INSERT','INTO','VALUES','UPDATE','SET','DELETE','CREATE','TABLE','INDEX','VIEW','ALTER','DROP','PRIMARY','KEY','FOREIGN','NOT','NULL','AND','OR','AS','DISTINCT','UNION','ALL','CASE','WHEN','THEN','ELSE','END','COUNT','SUM','AVG']),
    'Bash': new Set(['if','then','else','elif','fi','for','in','do','done','case','esac','while','until','function','return','exit','export','local','set','unset','readonly','shift','echo','printf'])
  };
  KW_SETS['TypeScript'] = new Set([...KW_SETS['JavaScript'], 'interface','type','enum','implements','readonly','private','public','protected','any','number','string','boolean','unknown','never']);
  KW_SETS['Java'] = KW_SETS['C++'];
  KW_SETS['C#'] = KW_SETS['C++'];
  KW_SETS['Kotlin'] = KW_SETS['Rust'];
  KW_SETS['Swift'] = KW_SETS['Rust'];
  KW_SETS['Zig'] = KW_SETS['Rust'];

  function escHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function isIdentStart(code) {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
  }

  function isIdentPart(code) {
    return isIdentStart(code) || (code >= 48 && code <= 57);
  }

  // Fast single-pass line highlighter with optional Show-All-Characters & Mark/Search overlays
  function tokenizeLineHtml(line, lang, udls, opts = {}) {
    if (!line) return '';
    // Check custom UDL match first
    let udl = null;
    if (udls && udls.length) {
      udl = udls.find(u => u.name === lang);
    }

    if (lang === 'Log') {
      let h = escHtml(line);
      h = h.replace(/^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)/, '<span class="tok-num">$1</span>');
      h = h.replace(/\[(INFO|OK)\]/g, '<span class="tok-cmt">[$1]</span>');
      h = h.replace(/\[(WARN|WARNING)\]/g, '<span class="tok-fn">[$1]</span>');
      h = h.replace(/\[(ERROR|FATAL|ERR)\]/g, '<span class="tok-kw2" style="color:#ff6b6b;font-weight:600">[$1]</span>');
      return applyInvisibles(h, opts.showAllChars);
    }

    if (lang === 'Markdown') {
      if (/^#{1,6}\s/.test(line)) return `<span class="tok-kw" style="font-weight:700">${applyInvisibles(escHtml(line), opts.showAllChars)}</span>`;
      if (/^\s*[-*+]\s/.test(line)) return `<span class="tok-fn">${applyInvisibles(escHtml(line), opts.showAllChars)}</span>`;
      if (/^\s*>/.test(line)) return `<span class="tok-cmt">${applyInvisibles(escHtml(line), opts.showAllChars)}</span>`;
      if (/^```/.test(line)) return `<span class="tok-kw2">${applyInvisibles(escHtml(line), opts.showAllChars)}</span>`;
    }

    if (lang === 'XML' || lang === 'HTML') {
      const h = escHtml(line)
        .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="tok-cmt">$1</span>')
        .replace(/(&lt;\/?[A-Za-z_][\w:.-]*)/g, '<span class="tok-tag">$1</span>')
        .replace(/("[^"]*")/g, '<span class="tok-str">$1</span>');
      return applyInvisibles(h, opts.showAllChars);
    }

    if (lang === 'Diff') {
      if (line.starts_with && line.startsWith('+')) return `<span class="tok-cmt">${escHtml(line)}</span>`;
      if (line.startsWith('+')) return `<span class="tok-cmt">${escHtml(line)}</span>`;
      if (line.startsWith('-')) return `<span class="tok-str">${escHtml(line)}</span>`;
      if (line.startsWith('@@')) return `<span class="tok-kw">${escHtml(line)}</span>`;
    }

    if (lang === 'Normal Text' && !udl) {
      return applyInvisibles(escHtml(line), opts.showAllChars);
    }

    const kwSet = udl
      ? new Set((udl.keywords1 || '').split(/\s+/).filter(Boolean))
      : (KW_SETS[lang] || KW_SETS['JavaScript']);
    const kw2Set = udl
      ? new Set((udl.keywords2 || '').split(/\s+/).filter(Boolean))
      : null;
    const hashComment = udl ? (udl.lineComment === '#') : (['Python','Bash','Zsh','YAML','TOML','INI','Makefile','Dockerfile','Ruby','Perl','R'].includes(lang));
    const dashComment = (lang === 'SQL' || lang === 'Lua' || lang === 'Haskell');

    let out = '';
    let i = 0;
    const n = line.length;
    while (i < n) {
      const ch = line[i];
      const code = line.charCodeAt(i);

      // Line comments
      if ((ch === '/' && line[i + 1] === '/') || (hashComment && ch === '#') || (dashComment && ch === '-' && line[i + 1] === '-')) {
        out += `<span class="tok-cmt">${escHtml(line.slice(i))}</span>`;
        break;
      }
      // C-style Preprocessor
      if (i === 0 && ch === '#' && (lang === 'C' || lang === 'C++')) {
        out += `<span class="tok-kw2">${escHtml(line)}</span>`;
        break;
      }
      // Block comment single-line segment
      if (ch === '/' && line[i + 1] === '*') {
        const end = line.indexOf('*/', i + 2);
        const seg = end >= 0 ? line.slice(i, end + 2) : line.slice(i);
        out += `<span class="tok-cmt">${escHtml(seg)}</span>`;
        i = end >= 0 ? end + 2 : n;
        continue;
      }
      // Strings
      if (ch === '"' || ch === "'" || ch === '`') {
        let j = i + 1;
        while (j < n) {
          if (line[j] === '\\') { j += 2; continue; }
          if (line[j] === ch) { j++; break; }
          j++;
        }
        const seg = line.slice(i, j);
        const isJsonKey = (lang === 'JSON' && /^\s*:/.test(line.slice(j)));
        out += `<span class="${isJsonKey ? 'tok-kw' : 'tok-str'}">${escHtml(seg)}</span>`;
        i = j;
        continue;
      }
      // Numbers
      if ((code >= 48 && code <= 57) || (ch === '0' && (line[i + 1] === 'x' || line[i + 1] === 'X'))) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-FxXoObB_.]/.test(line[j])) j++;
        out += `<span class="tok-num">${escHtml(line.slice(i, j))}</span>`;
        i = j;
        continue;
      }
      // Identifiers & Keywords
      if (isIdentStart(code)) {
        let j = i + 1;
        while (j < n && isIdentPart(line.charCodeAt(j))) j++;
        const word = line.slice(i, j);
        const lookup = lang === 'SQL' ? word.toUpperCase() : word;
        if (kwSet && kwSet.has(lookup)) {
          out += `<span class="tok-kw">${escHtml(word)}</span>`;
        } else if (kw2Set && kw2Set.has(lookup)) {
          out += `<span class="tok-kw2">${escHtml(word)}</span>`;
        } else if (line[j] === '(') {
          out += `<span class="tok-fn">${escHtml(word)}</span>`;
        } else if (word[0] >= 'A' && word[0] <= 'Z' && word.length > 1) {
          out += `<span class="tok-tag">${escHtml(word)}</span>`;
        } else {
          out += escHtml(word);
        }
        i = j;
        continue;
      }
      // Whitespace run
      if (ch === ' ' || ch === '\t') {
        let j = i;
        while (j < n && (line[j] === ' ' || line[j] === '\t')) j++;
        out += applyInvisibles(line.slice(i, j), opts.showAllChars);
        i = j;
        continue;
      }
      // Operators / Braces
      if ('{}[]()=+-*/<>!&|;:,.'.includes(ch)) {
        out += `<span class="tok-op">${escHtml(ch)}</span>`;
        i++;
        continue;
      }
      out += escHtml(ch);
      i++;
    }
    return out;
  }

  function applyInvisibles(htmlFragment, showAll) {
    if (!showAll) return htmlFragment;
    // Replace spaces & tabs outside HTML tags
    return htmlFragment.replace(/(<[^>]+>)|([ \t]+)/g, (m, tag, ws) => {
      if (tag) return tag;
      let r = '';
      for (let i = 0; i < ws.length; i++) {
        r += ws[i] === '\t'
          ? '<span class="lt-inv-tab">&rarr;&nbsp;&nbsp;&nbsp;</span>'
          : '<span class="lt-inv-sp">&middot;</span>';
      }
      return r;
    });
  }

  // Fast fold range detector (brace blocks + Markdown headings + indentation blocks)
  function computeFoldMap(lines, lang) {
    const foldEndByStart = new Map();
    const stack = [];
    const maxScan = Math.min(lines.length, 25000);
    for (let i = 0; i < maxScan; i++) {
      const ln = lines[i];
      if (!ln) continue;
      if (lang === 'Markdown' && /^#{1,4}\s/.test(ln)) {
        while (stack.length && stack[stack.length - 1].kind === 'md') {
          const top = stack.pop();
          if (i - 1 > top.line) foldEndByStart.set(top.line, i - 1);
        }
        stack.push({ line: i, kind: 'md' });
        continue;
      }
      let net = 0;
      for (let k = 0; k < ln.length; k++) {
        const c = ln[k];
        if (c === '{' || c === '[') net++;
        else if (c === '}' || c === ']') net--;
      }
      if (net > 0) {
        for (let b = 0; b < net; b++) stack.push({ line: i, kind: 'brace' });
      } else if (net < 0) {
        for (let b = 0; b < -net; b++) {
          if (stack.length && stack[stack.length - 1].kind === 'brace') {
            const top = stack.pop();
            if (i > top.line) foldEndByStart.set(top.line, i);
          }
        }
      }
    }
    while (stack.length) {
      const top = stack.pop();
      if (top.kind === 'md' && maxScan - 1 > top.line) foldEndByStart.set(top.line, maxScan - 1);
    }
    return foldEndByStart;
  }

  // Function List symbol extractor
  function extractFunctionList(lines, lang) {
    const symbols = [];
    const maxScan = Math.min(lines.length, 30000);
    for (let i = 0; i < maxScan; i++) {
      const ln = lines[i];
      if (!ln || ln.length > 260) continue;
      let m = null;
      if (lang === 'Lube' || lang === 'Rust') {
        m = ln.match(/^\s*(?:pub\s+)?(fn|struct|enum|trait|impl)\s+([A-Za-z_][\w]*)/);
        if (m) symbols.push({ kind: m[1], name: m[2], line: i + 1 });
      } else if (lang === 'C' || lang === 'C++') {
        m = ln.match(/^\s*(?:static\s+)?(?:inline\s+)?(?:const\s+)?(?:[A-Za-z_][\w*\s]+)\s+\*?([A-Za-z_][\w]*)\s*\([^;]*\{\s*$/);
        if (m && !['if','for','while','switch'].includes(m[1])) {
          symbols.push({ kind: 'fn', name: m[1] + '()', line: i + 1 });
        } else {
          const sm = ln.match(/^\s*(?:typedef\s+)?(struct|enum)\s+([A-Za-z_][\w]*)?/);
          if (sm && sm[2]) symbols.push({ kind: sm[1], name: sm[2], line: i + 1 });
        }
      } else if (lang === 'Python') {
        m = ln.match(/^\s*(def|class)\s+([A-Za-z_][\w]*)/);
        if (m) symbols.push({ kind: m[1], name: m[2], line: i + 1 });
      } else if (lang === 'JavaScript' || lang === 'TypeScript') {
        m = ln.match(/^\s*(?:export\s+)?(?:async\s+)?(function|class|interface)\s+([A-Za-z_$][\w$]*)/) ||
            ln.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/);
        if (m) symbols.push({ kind: m[2] ? m[1] : 'fn', name: m[2] || m[1], line: i + 1 });
      } else if (lang === 'Markdown') {
        m = ln.match(/^(#{1,4})\s+(.*)$/);
        if (m) symbols.push({ kind: 'H' + m[1].length, name: m[2].trim(), line: i + 1 });
      } else if (lang === 'JSON') {
        m = ln.match(/^\s{2,4}"([^"]+)"\s*:\s*[\{\[]/);
        if (m) symbols.push({ kind: 'key', name: m[1], line: i + 1 });
      } else {
        m = ln.match(/^\s*(?:fn|func|def|function|class|sub)\s+([A-Za-z_][\w]*)/);
        if (m) symbols.push({ kind: 'fn', name: m[1], line: i + 1 });
      }
    }
    return symbols;
  }

  function findMatchingBrace(lines, lineIdx, colIdx) {
    const ln = lines[lineIdx] || '';
    const pairs = { '{': '}', '[': ']', '(': ')', '}': '{', ']': '[', ')': '(' };
    let cIdx = colIdx;
    let ch = ln[cIdx];
    if (!pairs[ch] && cIdx > 0 && pairs[ln[cIdx - 1]]) {
      cIdx = cIdx - 1;
      ch = ln[cIdx];
    }
    if (!pairs[ch]) return null;
    const target = pairs[ch];
    const forward = '{[('.includes(ch);
    let depth = 0;
    if (forward) {
      for (let r = lineIdx; r < Math.min(lines.length, lineIdx + 1000); r++) {
        const s = lines[r];
        for (let k = (r === lineIdx ? cIdx : 0); k < s.length; k++) {
          if (s[k] === ch) depth++;
          else if (s[k] === target) {
            depth--;
            if (depth === 0) return { from: { line: lineIdx, col: cIdx }, to: { line: r, col: k } };
          }
        }
      }
    } else {
      for (let r = lineIdx; r >= Math.max(0, lineIdx - 1000); r--) {
        const s = lines[r];
        for (let k = (r === lineIdx ? cIdx : s.length - 1); k >= 0; k--) {
          if (s[k] === ch) depth++;
          else if (s[k] === target) {
            depth--;
            if (depth === 0) return { from: { line: lineIdx, col: cIdx }, to: { line: r, col: k } };
          }
        }
      }
    }
    return null;
  }

  return {
    LANGUAGES,
    escHtml,
    tokenizeLineHtml,
    computeFoldMap,
    extractFunctionList,
    findMatchingBrace
  };
})();
