// @plugin-id: js_json_viewer
// @plugin-name: JSON Viewer
// @plugin-version: 2.1.0
// @plugin-author: Kapil Ratnani / Lube Text JSC
// @plugin-desc: Format, minify, sort keys, and inspect hierarchical JSON trees via JavaScriptCore.
// @commands: format_json=Format JSON (2 Spaces)|Ctrl+Alt+Shift+M;minify_json=Compress / Minify JSON|;sort_json=Format & Sort JSON Keys|;tree_json=Show JSON Tree Inspector|Ctrl+Alt+Shift+J

var action = (typeof __ACTION__ !== 'undefined') ? __ACTION__ : 'format_json';
var src = editor.getSelText() || editor.getText();
var hasSel = editor.getSelText().length > 0;

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    var out = {};
    Object.keys(v).sort().forEach(function(k) { out[k] = sortDeep(v[k]); });
    return out;
  }
  return v;
}

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function renderNode(k, v, depth) {
  if (depth > 6) return '<div class="jt-leaf"><span class="jt-k">' + esc(k) + '</span>: <em>...</em></div>';
  if (v && typeof v === 'object') {
    var isArr = Array.isArray(v);
    var keys = Object.keys(v);
    var hdr = k !== null ? '<span class="jt-k">' + esc(k) + '</span>: ' : '';
    var badge = isArr ? ('Array[' + keys.length + ']') : ('Object{' + keys.length + '}');
    var children = keys.slice(0, 80).map(function(ck) {
      return renderNode(ck, v[ck], depth + 1);
    }).join('');
    return '<details class="jt-branch" open><summary>' + hdr + '<span class="jt-badge">' + badge + '</span></summary><div class="jt-children">' + children + '</div></details>';
  }
  var cls = typeof v === 'string' ? 'jt-str' : (typeof v === 'number' ? 'jt-num' : 'jt-bool');
  return '<div class="jt-leaf"><span class="jt-k">' + esc(k) + '</span>: <span class="' + cls + '">' + esc(JSON.stringify(v)) + '</span></div>';
}

var parsed = JSON.parse(src);
if (action === 'minify_json') {
  var min = JSON.stringify(parsed);
  if (hasSel) editor.replaceSel(min); else editor.setText(min);
} else if (action === 'sort_json') {
  var sorted = JSON.stringify(sortDeep(parsed), null, 2);
  if (hasSel) editor.replaceSel(sorted); else editor.setText(sorted);
} else if (action === 'tree_json') {
  npp.showDock('<div class="npp-plugin-card"><div class="npp-pcard-hdr">JSON Viewer &bull; Tree Inspector</div><div class="jt-root">' + renderNode('root', parsed, 0) + '</div></div>');
} else {
  var pretty = JSON.stringify(parsed, null, 2);
  if (hasSel) editor.replaceSel(pretty); else editor.setText(pretty);
}
