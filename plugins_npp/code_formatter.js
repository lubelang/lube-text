// @plugin-id: js_code_formatter
// @plugin-name: JSTool / Code Formatter
// @plugin-version: 1.24.0
// @plugin-author: Sun Junwen / Lube Text JSC
// @plugin-desc: Fast brace/semicolon C, JS, CSS, Lube, and SQL code formatter & whitespace normalizer.
// @commands: format_brace=JSFormat / Brace Code Prettify|Ctrl+Alt+M;strip_comments=Strip C/JS Block & Line Comments|;sql_upper=Uppercase SQL Keywords|

var action = (typeof __ACTION__ !== 'undefined') ? __ACTION__ : 'format_brace';
var src = editor.getSelText() || editor.getText();
var hasSel = editor.getSelText().length > 0;

if (action === 'strip_comments') {
  var cleaned = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
  if (hasSel) editor.replaceSel(cleaned); else editor.setText(cleaned);
} else if (action === 'sql_upper') {
  var kws = ['select','from','where','join','left','right','inner','outer','on','group','by','order','having','limit','offset','insert','into','values','update','set','delete','create','table','index','alter','drop','and','or','not','null','as','distinct','union','all','case','when','then','else','end'];
  var outSql = src;
  kws.forEach(function(k) {
    var rx = new RegExp('\\b' + k + '\\b', 'gi');
    outSql = outSql.replace(rx, k.toUpperCase());
  });
  if (hasSel) editor.replaceSel(outSql); else editor.setText(outSql);
} else {
  var lines = src.split('\n');
  var depth = 0;
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var t = lines[i].trim();
    if (!t) { out.push(''); continue; }
    if (t.charAt(0) === '}' || t.charAt(0) === ']') depth = Math.max(0, depth - 1);
    var indent = new Array(depth + 1).join('  ');
    out.push(indent + t);
    var opens = (t.match(/[\{\[]/g) || []).length;
    var closes = (t.match(/[\}\]]/g) || []).length;
    var delta = opens - closes;
    if (t.charAt(0) === '}' || t.charAt(0) === ']') delta += 1;
    depth = Math.max(0, depth + delta);
  }
  var res = out.join('\n');
  if (hasSel) editor.replaceSel(res); else editor.setText(res);
}
