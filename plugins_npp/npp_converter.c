/*
 * npp_converter.c - Native C99 Converter Plugin for Lube Text (ltext)
 * Implements Notepad++ Converter: ASCII -> HEX, HEX -> ASCII, and ASCII/DEC/HEX/BIN/OCT Conversion Panel.
 */
#include "ltext_plugin_sdk.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *pick_in(const LtextPluginCtx *ctx, size_t *len, int *has_sel) {
    if (ctx->sel_text && ctx->sel_len > 0) {
        *len = ctx->sel_len;
        *has_sel = 1;
        return ctx->sel_text;
    }
    *len = ctx->doc_len;
    *has_sel = 0;
    return ctx->doc_text ? ctx->doc_text : "";
}

static char *cmd_ascii_to_hex(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_in(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    static const char hx[] = "0123456789ABCDEF";
    char *out = (char *)malloc(len * 2 + 8);
    if (!out) return NULL;
    size_t p = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char b = (unsigned char)in[i];
        out[p++] = hx[(b >> 4) & 0x0F];
        out[p++] = hx[b & 0x0F];
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static int hval(unsigned char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static char *cmd_hex_to_ascii(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_in(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    char *out = (char *)malloc(len + 8);
    if (!out) return NULL;
    size_t p = 0;
    int hi = -1;
    for (size_t i = 0; i < len; i++) {
        int v = hval((unsigned char)in[i]);
        if (v < 0) continue;
        if (hi < 0) hi = v;
        else {
            out[p++] = (char)((hi << 4) | v);
            hi = -1;
        }
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_conversion_panel(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_in(ctx, &len, &sel);
    if (len > 64) len = 64;

    size_t cap = 4096 + len * 180;
    char *html = (char *)malloc(cap);
    if (!html) return NULL;
    size_t p = 0;
    p += (size_t)snprintf(html + p, cap - p,
        "<div class='npp-plugin-card'>"
        "<div class='npp-pcard-hdr'>Converter &bull; ASCII / DEC / HEX / OCT / BIN Inspector (%zu bytes)</div>"
        "<table class='npp-ptable'><thead><tr><th>Idx</th><th>ASCII</th><th>DEC</th><th>HEX</th><th>OCT</th><th>BINARY</th></tr></thead><tbody>",
        len);

    for (size_t i = 0; i < len && p + 220 < cap; i++) {
        unsigned char b = (unsigned char)in[i];
        char bin[10];
        for (int bit = 7; bit >= 0; bit--) bin[7 - bit] = ((b >> bit) & 1) ? '1' : '0';
        bin[8] = '\0';

        char glyph[16];
        if (b == ' ') snprintf(glyph, sizeof(glyph), "SP");
        else if (b == '\n') snprintf(glyph, sizeof(glyph), "LF");
        else if (b == '\r') snprintf(glyph, sizeof(glyph), "CR");
        else if (b == '\t') snprintf(glyph, sizeof(glyph), "TAB");
        else if (b == '<') snprintf(glyph, sizeof(glyph), "&lt;");
        else if (b == '>') snprintf(glyph, sizeof(glyph), "&gt;");
        else if (b == '&') snprintf(glyph, sizeof(glyph), "&amp;");
        else if (b >= 33 && b < 127) snprintf(glyph, sizeof(glyph), "%c", (char)b);
        else snprintf(glyph, sizeof(glyph), "0x%02X", (unsigned)b);

        p += (size_t)snprintf(html + p, cap - p,
            "<tr><td>%zu</td><td class='mono-hi'>%s</td><td>%u</td><td class='mono-acc'>0x%02X</td><td>0%03o</td><td class='mono'>%s</td></tr>",
            i, glyph, (unsigned)b, (unsigned)b, (unsigned)b, bin);
    }
    p += (size_t)snprintf(html + p, cap - p, "</tbody></table></div>");
    *out_mode = LTEXT_OUT_DOCK_PANEL;
    *out_len = p;
    return html;
}

static const LtextPluginCmd CONV_CMDS[] = {
    { "ascii_to_hex", "ASCII -> HEX",                                  "Ctrl+Alt+H",       cmd_ascii_to_hex },
    { "hex_to_ascii", "HEX -> ASCII",                                  "Ctrl+Alt+Shift+H", cmd_hex_to_ascii },
    { "conv_panel",   "Conversion Panel (ASCII / DEC / HEX / BIN)...", "",                 cmd_conversion_panel }
};

static const LtextPluginDescriptor CONV_DESC = {
    LTEXT_PLUGIN_ABI_VERSION,
    "npp_converter",
    "Converter",
    "4.6.0",
    "Don Ho / Lube Text C99 Port",
    "Instant ASCII <-> HEX buffer transforms and multi-radix ASCII/DEC/HEX/OCT/BIN inspector dock.",
    (int)(sizeof(CONV_CMDS) / sizeof(CONV_CMDS[0])),
    CONV_CMDS,
    free
};

LTEXT_EXPORT const LtextPluginDescriptor *ltext_plugin_descriptor(void) {
    return &CONV_DESC;
}
