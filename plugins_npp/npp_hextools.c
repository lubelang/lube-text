/*
 * npp_hextools.c - Native C99 Hex-Editor & Entropy Inspector Plugin for Lube Text (ltext)
 * Implements canonical 16-byte Hex+ASCII dump generation, hex-dump reverse parsing, and Shannon entropy analysis.
 */
#include "ltext_plugin_sdk.h"
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *pick_src(const LtextPluginCtx *ctx, size_t *len, int *has_sel) {
    if (ctx->sel_text && ctx->sel_len > 0) {
        *len = ctx->sel_len;
        *has_sel = 1;
        return ctx->sel_text;
    }
    *len = ctx->doc_len;
    *has_sel = 0;
    return ctx->doc_text ? ctx->doc_text : "";
}

static char *cmd_hex_dump_new(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const uint8_t *ptr = (const uint8_t *)pick_src(ctx, &len, &sel);
    size_t rows = (len + 15) / 16;
    if (rows == 0) rows = 1;
    size_t cap = rows * 84 + 256;
    char *out = (char *)malloc(cap);
    if (!out) return NULL;

    size_t p = 0;
    p += (size_t)snprintf(out + p, cap - p,
        "; Lube Text Hex-Editor Canonical Dump (%zu bytes)\n"
        "; Offset   00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F  |ASCII           |\n"
        "; -----------------------------------------------------------------------------\n", len);

    static const char hx[] = "0123456789ABCDEF";
    for (size_t r = 0; r < rows && r * 16 < len; r++) {
        size_t base = r * 16;
        char hex_s[64], asc_s[20];
        size_t hp = 0, ap = 0;
        for (size_t k = 0; k < 16; k++) {
            if (k == 8) hex_s[hp++] = ' ';
            if (base + k < len) {
                uint8_t b = ptr[base + k];
                hex_s[hp++] = hx[(b >> 4) & 0x0F];
                hex_s[hp++] = hx[b & 0x0F];
                hex_s[hp++] = ' ';
                asc_s[ap++] = (b >= 32 && b < 127) ? (char)b : '.';
            } else {
                hex_s[hp++] = ' '; hex_s[hp++] = ' '; hex_s[hp++] = ' ';
                asc_s[ap++] = ' ';
            }
        }
        hex_s[hp] = '\0';
        asc_s[ap] = '\0';
        p += (size_t)snprintf(out + p, cap - p, "%08zX   %s |%s|\n", base, hex_s, asc_s);
    }
    *out_mode = LTEXT_OUT_NEW_BUFFER;
    *out_len = p;
    return out;
}

static int hex_nib(unsigned char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static char *cmd_hex_parse_back(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_src(ctx, &len, &sel);
    char *out = (char *)malloc(len + 8);
    if (!out) return NULL;
    size_t p = 0, pos = 0;
    while (pos < len) {
        size_t lstart = pos;
        while (pos < len && in[pos] != '\n') pos++;
        size_t lend = pos;
        if (pos < len) pos++;

        while (lstart < lend && (in[lstart] == ' ' || in[lstart] == '\t')) lstart++;
        if (lstart >= lend || in[lstart] == ';') continue;

        /* Skip optional 8-char hex offset at start of line */
        size_t cur = lstart;
        int off_hex = 0;
        while (cur < lend && hex_nib((unsigned char)in[cur]) >= 0) { off_hex++; cur++; }
        if (off_hex >= 6 && cur < lend && (in[cur] == ' ' || in[cur] == ':')) {
            while (cur < lend && (in[cur] == ' ' || in[cur] == ':')) cur++;
        } else {
            cur = lstart;
        }

        /* Read hex byte pairs up to '|ASCII|' pipe if present */
        while (cur + 1 < lend && in[cur] != '|') {
            if (in[cur] == ' ' || in[cur] == '\t') { cur++; continue; }
            int hi = hex_nib((unsigned char)in[cur]);
            int lo = hex_nib((unsigned char)in[cur + 1]);
            if (hi >= 0 && lo >= 0 && (cur + 2 == lend || in[cur + 2] == ' ' || in[cur + 2] == '\r' || in[cur + 2] == '\t')) {
                out[p++] = (char)((hi << 4) | lo);
                cur += 2;
            } else {
                break;
            }
        }
    }
    out[p] = '\0';
    *out_mode = LTEXT_OUT_NEW_BUFFER;
    *out_len = p;
    return out;
}

static char *cmd_entropy_inspector(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const uint8_t *ptr = (const uint8_t *)pick_src(ctx, &len, &sel);
    size_t freq[256];
    memset(freq, 0, sizeof(freq));
    size_t printable = 0, control = 0, high_utf = 0;
    for (size_t i = 0; i < len; i++) {
        uint8_t b = ptr[i];
        freq[b]++;
        if ((b >= 32 && b < 127) || b == '\n' || b == '\r' || b == '\t') printable++;
        else if (b < 32 || b == 127) control++;
        else high_utf++;
    }
    double entropy = 0.0;
    for (int i = 0; i < 256; i++) {
        if (freq[i] > 0 && len > 0) {
            double pr = (double)freq[i] / (double)len;
            entropy -= pr * (log(pr) / log(2.0));
        }
    }

    size_t cap = 16384;
    char *html = (char *)malloc(cap);
    if (!html) return NULL;
    size_t p = 0;
    p += (size_t)snprintf(html + p, cap - p,
        "<div class='npp-plugin-card'>"
        "<div class='npp-pcard-hdr'>Hex-Editor &bull; Binary &amp; Shannon Entropy Profile</div>"
        "<div class='npp-stat-grid'>"
        "<div><span>Bytes</span><strong>%zu</strong></div>"
        "<div><span>Entropy</span><strong>%.4f bits/B</strong></div>"
        "<div><span>ASCII Printable</span><strong>%zu (%.1f%%)</strong></div>"
        "<div><span>Control / High Bytes</span><strong>%zu / %zu</strong></div>"
        "</div>"
        "<div class='npp-subhdr'>Top Byte Frequencies</div>"
        "<table class='npp-ptable'><thead><tr><th>Byte</th><th>Char</th><th>Count</th><th>Share</th></tr></thead><tbody>",
        len, entropy, printable, len ? (100.0 * (double)printable / (double)len) : 0.0, control, high_utf);

    int shown = 0;
    int used[256];
    memset(used, 0, sizeof(used));
    while (shown < 12) {
        int best = -1;
        size_t bf = 0;
        for (int i = 0; i < 256; i++) {
            if (!used[i] && freq[i] > bf) { bf = freq[i]; best = i; }
        }
        if (best < 0 || bf == 0) break;
        used[best] = 1;
        shown++;
        char ch[16];
        if (best == 32) snprintf(ch, sizeof(ch), "SPACE");
        else if (best == 10) snprintf(ch, sizeof(ch), "LF (\\n)");
        else if (best == 13) snprintf(ch, sizeof(ch), "CR (\\r)");
        else if (best == 9) snprintf(ch, sizeof(ch), "TAB (\\t)");
        else if (best == '<') snprintf(ch, sizeof(ch), "&lt;");
        else if (best == '>') snprintf(ch, sizeof(ch), "&gt;");
        else if (best == '&') snprintf(ch, sizeof(ch), "&amp;");
        else if (best >= 33 && best < 127) snprintf(ch, sizeof(ch), "'%c'", (char)best);
        else snprintf(ch, sizeof(ch), ".");

        double pct = len ? (100.0 * (double)bf / (double)len) : 0.0;
        p += (size_t)snprintf(html + p, cap - p,
            "<tr><td class='mono-acc'>0x%02X</td><td class='mono-hi'>%s</td><td>%zu</td><td>%.1f%%</td></tr>",
            (unsigned)best, ch, bf, pct);
    }
    p += (size_t)snprintf(html + p, cap - p, "</tbody></table></div>");
    *out_mode = LTEXT_OUT_DOCK_PANEL;
    *out_len = p;
    return html;
}

static const LtextPluginCmd HEX_CMDS[] = {
    { "hex_dump_new",   "Canonical 16-Byte Hex+ASCII Dump (New Tab)", "Ctrl+Alt+Shift+D", cmd_hex_dump_new },
    { "hex_parse_back", "Parse Hex Dump Back to Text (New Tab)",      "",                 cmd_hex_parse_back },
    { "entropy_hist",   "Buffer Shannon Entropy & Byte Histogram...", "",                 cmd_entropy_inspector }
};

static const LtextPluginDescriptor HEX_DESC = {
    LTEXT_PLUGIN_ABI_VERSION,
    "npp_hextools",
    "Hex-Editor",
    "0.9.12",
    "Jens Lorenz / Lube Text C99 Port",
    "Native C99 16-byte canonical hex dump generator, reverse hex parser, and Shannon entropy analyzer.",
    (int)(sizeof(HEX_CMDS) / sizeof(HEX_CMDS[0])),
    HEX_CMDS,
    free
};

LTEXT_EXPORT const LtextPluginDescriptor *ltext_plugin_descriptor(void) {
    return &HEX_DESC;
}
