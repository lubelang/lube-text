# Lube Text (`ltext`) Plugin SDK Guide

Lube Text supports **two zero-bloat plugin runtimes** managed through `Plugins -> Plugins Admin...` or `~/.ltext/plugins/`:

## 1. Native C99 Shared Library Plugins (`.dylib` / `.so`)

Include [`src/c/ltext_plugin_sdk.h`](../src/c/ltext_plugin_sdk.h) and export `ltext_plugin_descriptor()`:

```c
#include "ltext_plugin_sdk.h"
#include <stdlib.h>
#include <string.h>

static char *my_upper_cmd(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    const char *src = ctx->sel_len ? ctx->sel_text : ctx->doc_text;
    size_t n = ctx->sel_len ? ctx->sel_len : ctx->doc_len;
    char *buf = (char *)malloc(n + 1);
    for (size_t i = 0; i < n; i++) {
        char c = src[i];
        buf[i] = (c >= 'a' && c <= 'z') ? (char)(c - 32) : c;
    }
    buf[n] = '\0';
    *out_mode = ctx->sel_len ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    *out_len = n;
    return buf;
}

static const LtextPluginCmd CMDS[] = {
    { "fast_upper", "Fast C99 Uppercase", "Ctrl+Alt+U", my_upper_cmd }
};

static const LtextPluginDescriptor DESC = {
    LTEXT_PLUGIN_ABI_VERSION, "my_c99_plugin", "My C99 Plugin", "1.0.0",
    "Your Name", "Executes in < 0.05 ms via dlopen()", 1, CMDS, free
};

LTEXT_EXPORT const LtextPluginDescriptor *ltext_plugin_descriptor(void) {
    return &DESC;
}
```

Compile and drop into `~/.ltext/plugins/`:

```bash
cc -O3 -std=c99 -dynamiclib -Isrc/c my_plugin.c -o ~/.ltext/plugins/my_plugin.dylib
```

## 2. JavaScriptCore Scripted Plugins (`.js`)

Drop any `.js` file into `~/.ltext/plugins/` (or author directly inside `Plugins Admin -> Author Custom JS Plugin`):

```javascript
// @plugin-id: js_timestamp
// @plugin-name: ISO Timestamp Tool
// @plugin-version: 1.0.0
// @plugin-author: Lube Developer
// @plugin-desc: Prepends or inspects timestamps using editor.* and npp.* APIs
// @commands: insert_iso=Insert ISO-8601 Header|

editor.setText("// Updated: " + new Date().toISOString() + "\n" + editor.getText());
```

### Exposed `JavaScriptCore` Globals
- `editor.getText()` / `editor.setText(str)` / `editor.appendText(str)`
- `editor.getSelText()` / `editor.replaceSel(str)`
- `editor.getLineCount()`
- `npp.showDock(html)` — opens the right-hand Plugin Inspector Dock with custom HTML
- `npp.newBuffer(text)` — opens a new untitled tab with `text`
- `npp.message(text)` — displays a status toast notification
