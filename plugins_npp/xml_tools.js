// @plugin-id: js_xml_tools
// @plugin-name: XML Tools
// @plugin-version: 3.1.1
// @plugin-author: Nicolas Crittin / Lube Text JSC
// @plugin-desc: XML syntax check, pretty-print indentation, linearization, and tag escape/unescape.
// @commands: check_xml=Check XML Syntax Now|;pretty_xml=Pretty Print (XML Only - with line breaks)|Ctrl+Alt+Shift+B;linear_xml=Linearize XML (Single Line)|;esc_xml=Escape XML Characters (< > &)|;unesc_xml=Unescape XML Entities|

var action = (typeof __ACTION__ !== 'undefined') ? __ACTION__ : 'pretty_xml';
var src = editor.getSelText() || editor.getText();
var hasSel = editor.getSelText().length > 0;

function checkXmlWellFormed(xml) {
  var stack = [];
  var re = /<\/?([A-Za-z_][\w:.-]*)(\s[^<>]*?)?(\/?)>/g;
  var clean = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  var m;
  while ((m = re.exec(clean)) !== null) {
    var full = m[0], tag = m[1], selfClose = m[3] === '/';
    if (full.indexOf('</') === 0) {
      if (!stack.length) return { ok: false, error: 'Unexpected closing tag </' + tag + '>' };
      var top = stack.pop();
      if (top !== tag) return { ok: false, error: 'Mismatched tag: expected </' + top + '> but found </' + tag + '>' };
    } else if (!selfClose) {
      stack.push(tag);
    }
  }
  if (stack.length > 0) return { ok: false, error: 'Unclosed XML element <' + stack[stack.length - 1] + '>' };
  return { ok: true, count: (clean.match(/</g) || []).length };
}

if (action === 'check_xml') {
  var res = checkXmlWellFormed(src);
  if (res.ok) npp.message('XML Tools: No XML syntax errors detected (' + res.count + ' tag tokens verified).');
  else npp.message('XML Syntax Error: ' + res.error);
} else if (action === 'linear_xml') {
  var lin = src.replace(/>\s+</g, '><').trim();
  if (hasSel) editor.replaceSel(lin); else editor.setText(lin);
} else if (action === 'esc_xml') {
  var esc = src.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  if (hasSel) editor.replaceSel(esc); else editor.setText(esc);
} else if (action === 'unesc_xml') {
  var un = src.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  if (hasSel) editor.replaceSel(un); else editor.setText(un);
} else {
  var formatted = '';
  var pad = 0;
  var tokens = src.replace(/>\s*</g, '>\n<').split('\n');
  for (var i = 0; i < tokens.length; i++) {
    var line = tokens[i].trim();
    if (!line) continue;
    if (/^<\//.test(line)) pad = Math.max(0, pad - 1);
    formatted += new Array(pad + 1).join('  ') + line + '\n';
    if (/^<[^!?\/][^>]*[^\/]>$/.test(line) && line.indexOf('</') === -1) pad++;
  }
  var out = formatted.trim();
  if (hasSel) editor.replaceSel(out); else editor.setText(out);
}
