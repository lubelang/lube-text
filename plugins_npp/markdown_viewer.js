// @plugin-id: js_markdown_viewer
// @plugin-name: MarkdownViewer++
// @plugin-version: 0.8.4
// @plugin-author:nea / Lube Text JSC
// @plugin-desc: Live GFM Markdown-to-HTML preview dock panel and standalone HTML exporter.
// @commands: preview_md=Toggle MarkdownViewer++ Dock|Ctrl+Alt+Shift+P;export_html=Export Markdown to HTML Buffer|

var action = (typeof __ACTION__ !== 'undefined') ? __ACTION__ : 'preview_md';
var src = editor.getText();

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function mdToHtml(md) {
  var html = esc(md);
  html = html.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function(_, lang, code) {
    return '<pre class="md-pre"><code>' + code + '</code></pre>';
  });
  html = html.replace(/^### (.*)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.*)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.*)$/gm, '<h1>$1</h1>');
  html = html.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');
  html = html.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/`([^`]+)`/g, '<code class="md-inline">$1</code>');
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  html = html.replace(/\n\n+/g, '</p><p>');
  return '<div class="md-body"><p>' + html + '</p></div>';
}

var rendered = mdToHtml(src);
if (action === 'export_html') {
  npp.newBuffer('<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>Lube Text Markdown Export</title></head>\n<body>\n' + rendered + '\n</body>\n</html>\n');
} else {
  npp.showDock('<div class="npp-plugin-card"><div class="npp-pcard-hdr">MarkdownViewer++ &bull; Live Preview</div>' + rendered + '</div>');
}
