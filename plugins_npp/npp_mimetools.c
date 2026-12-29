/*
 * npp_mimetools.c - Native C99 MIME Tools Plugin for Lube Text (ltext)
 * Implements Notepad++ MIME Tools: Base64, URL, Quoted-Printable, and SAML (zlib Deflate+Base64).
 */
#include "ltext_plugin_sdk.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

static const char B64_TAB[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

static const char *pick_input(const LtextPluginCtx *ctx, size_t *len, int *has_sel) {
    if (ctx->sel_text && ctx->sel_len > 0) {
        *len = ctx->sel_len;
        *has_sel = 1;
        return ctx->sel_text;
    }
    *len = ctx->doc_len;
    *has_sel = 0;
    return ctx->doc_text ? ctx->doc_text : "";
}

static char *b64_encode_buf(const uint8_t *in, size_t len, int wrap76, size_t *out_len) {
    size_t raw_out = ((len + 2) / 3) * 4;
    size_t lines = wrap76 ? (raw_out / 76 + 2) : 0;
    char *out = (char *)malloc(raw_out + lines + 8);
    if (!out) return NULL;
    size_t p = 0, col = 0;
    for (size_t i = 0; i < len; i += 3) {
        uint32_t v = ((uint32_t)in[i]) << 16;
        if (i + 1 < len) v |= ((uint32_t)in[i + 1]) << 8;
        if (i + 2 < len) v |= (uint32_t)in[i + 2];
        char quad[4];
        quad[0] = B64_TAB[(v >> 18) & 0x3F];
        quad[1] = B64_TAB[(v >> 12) & 0x3F];
        quad[2] = (i + 1 < len) ? B64_TAB[(v >> 6) & 0x3F] : '=';
        quad[3] = (i + 2 < len) ? B64_TAB[v & 0x3F] : '=';
        for (int k = 0; k < 4; k++) {
            if (wrap76 && col == 76) {
                out[p++] = '\n';
                col = 0;
            }
            out[p++] = quad[k];
            col++;
        }
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static int b64_val(unsigned char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+' || c == '-') return 62;
    if (c == '/' || c == '_') return 63;
    return -1;
}

static uint8_t *b64_decode_buf(const char *in, size_t len, size_t *out_len) {
    uint8_t *out = (uint8_t *)malloc(len + 8);
    if (!out) return NULL;
    size_t p = 0;
    uint32_t acc = 0;
    int bits = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)in[i];
        if (c == '=') break;
        int v = b64_val(c);
        if (v < 0) continue;
        acc = (acc << 6) | (uint32_t)v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[p++] = (uint8_t)((acc >> bits) & 0xFF);
        }
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_b64_enc(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    return b64_encode_buf((const uint8_t *)in, len, 0, out_len);
}

static char *cmd_b64_enc_unix(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    return b64_encode_buf((const uint8_t *)in, len, 1, out_len);
}

static char *cmd_b64_dec(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    return (char *)b64_decode_buf(in, len, out_len);
}

static int is_url_unreserved(unsigned char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
           (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~';
}

static char *url_encode_impl(const char *in, size_t len, int full, size_t *out_len) {
    char *out = (char *)malloc(len * 3 + 8);
    if (!out) return NULL;
    static const char hx[] = "0123456789ABCDEF";
    size_t p = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)in[i];
        if (!full && is_url_unreserved(c)) {
            out[p++] = (char)c;
        } else {
            out[p++] = '%';
            out[p++] = hx[(c >> 4) & 0x0F];
            out[p++] = hx[c & 0x0F];
        }
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_url_enc(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    return url_encode_impl(in, len, 0, out_len);
}

static char *cmd_url_enc_full(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    return url_encode_impl(in, len, 1, out_len);
}

static int hex_nibble(unsigned char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static char *cmd_url_dec(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    char *out = (char *)malloc(len + 8);
    if (!out) return NULL;
    size_t p = 0;
    for (size_t i = 0; i < len; i++) {
        if (in[i] == '%' && i + 2 < len) {
            int hi = hex_nibble((unsigned char)in[i + 1]);
            int lo = hex_nibble((unsigned char)in[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out[p++] = (char)((hi << 4) | lo);
                i += 2;
                continue;
            }
        } else if (in[i] == '+') {
            out[p++] = ' ';
            continue;
        }
        out[p++] = in[i];
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_qp_enc(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    char *out = (char *)malloc(len * 4 + 16);
    if (!out) return NULL;
    static const char hx[] = "0123456789ABCDEF";
    size_t p = 0, col = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)in[i];
        if (c == '\n') {
            out[p++] = '\n';
            col = 0;
        } else if ((c >= 33 && c <= 126 && c != '=') || c == ' ' || c == '\t') {
            if (col >= 75) { out[p++] = '='; out[p++] = '\n'; col = 0; }
            out[p++] = (char)c;
            col++;
        } else {
            if (col >= 73) { out[p++] = '='; out[p++] = '\n'; col = 0; }
            out[p++] = '=';
            out[p++] = hx[(c >> 4) & 0x0F];
            out[p++] = hx[c & 0x0F];
            col += 3;
        }
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_qp_dec(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    char *out = (char *)malloc(len + 8);
    if (!out) return NULL;
    size_t p = 0;
    for (size_t i = 0; i < len; i++) {
        if (in[i] == '=') {
            if (i + 1 < len && in[i + 1] == '\n') { i += 1; continue; }
            if (i + 2 < len && in[i + 1] == '\r' && in[i + 2] == '\n') { i += 2; continue; }
            if (i + 2 < len) {
                int hi = hex_nibble((unsigned char)in[i + 1]);
                int lo = hex_nibble((unsigned char)in[i + 2]);
                if (hi >= 0 && lo >= 0) {
                    out[p++] = (char)((hi << 4) | lo);
                    i += 2;
                    continue;
                }
            }
        }
        out[p++] = in[i];
    }
    out[p] = '\0';
    *out_len = p;
    return out;
}

static char *cmd_saml_enc(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;

    z_stream zs;
    memset(&zs, 0, sizeof(zs));
    if (deflateInit2(&zs, Z_BEST_COMPRESSION, Z_DEFLATED, -15, 8, Z_DEFAULT_STRATEGY) != Z_OK) return NULL;
    size_t cap = len + 128;
    uint8_t *comp = (uint8_t *)malloc(cap);
    if (!comp) { deflateEnd(&zs); return NULL; }
    zs.next_in = (Bytef *)(uintptr_t)in;
    zs.avail_in = (uInt)len;
    zs.next_out = comp;
    zs.avail_out = (uInt)cap;
    deflate(&zs, Z_FINISH);
    size_t clen = zs.total_out;
    deflateEnd(&zs);

    char *b64 = b64_encode_buf(comp, clen, 0, out_len);
    free(comp);
    return b64;
}

static char *cmd_saml_dec(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len) {
    size_t len = 0; int sel = 0;
    const char *in = pick_input(ctx, &len, &sel);
    size_t raw_len = 0;
    uint8_t *raw = b64_decode_buf(in, len, &raw_len);
    if (!raw) return NULL;

    z_stream zs;
    memset(&zs, 0, sizeof(zs));
    if (inflateInit2(&zs, -15) != Z_OK) { free(raw); return NULL; }
    size_t cap = raw_len * 8 + 256;
    char *out = (char *)malloc(cap);
    if (!out) { inflateEnd(&zs); free(raw); return NULL; }
    zs.next_in = raw;
    zs.avail_in = (uInt)raw_len;
    zs.next_out = (Bytef *)out;
    zs.avail_out = (uInt)(cap - 1);
    int rc = inflate(&zs, Z_FINISH);
    size_t dlen = zs.total_out;
    inflateEnd(&zs);
    free(raw);

    if (rc != Z_STREAM_END && rc != Z_OK) {
        free(out);
        *out_mode = LTEXT_OUT_MESSAGE;
        const char *msg = "SAML Decode: invalid raw-deflate Base64 payload";
        *out_len = strlen(msg);
        return strdup(msg);
    }
    out[dlen] = '\0';
    *out_mode = sel ? LTEXT_OUT_REPLACE_SEL : LTEXT_OUT_REPLACE_ALL;
    *out_len = dlen;
    return out;
}

static const LtextPluginCmd MIME_CMDS[] = {
    { "b64_enc",      "Base64 Encode",                    "Ctrl+Alt+B",       cmd_b64_enc },
    { "b64_enc_unix", "Base64 Encode by Unix EOL (76c)",  "",                 cmd_b64_enc_unix },
    { "b64_dec",      "Base64 Decode",                    "Ctrl+Alt+Shift+B", cmd_b64_dec },
    { "url_enc",      "URL Encode",                       "",                 cmd_url_enc },
    { "url_enc_full", "Full URL Encode",                  "",                 cmd_url_enc_full },
    { "url_dec",      "URL Decode",                       "",                 cmd_url_dec },
    { "qp_enc",       "Quoted-Printable Encode",          "",                 cmd_qp_enc },
    { "qp_dec",       "Quoted-Printable Decode",          "",                 cmd_qp_dec },
    { "saml_enc",     "SAML Encode (Deflate + Base64)",   "",                 cmd_saml_enc },
    { "saml_dec",     "SAML Decode (Base64 + Inflate)",   "",                 cmd_saml_dec }
};

static const LtextPluginDescriptor MIME_DESC = {
    LTEXT_PLUGIN_ABI_VERSION,
    "npp_mimetools",
    "MIME Tools",
    "3.1.0",
    "Don Ho / Lube Text C99 Port",
    "High-speed C99 Base64, URL, Quoted-Printable, and SAML (zlib Deflate) encoder/decoder.",
    (int)(sizeof(MIME_CMDS) / sizeof(MIME_CMDS[0])),
    MIME_CMDS,
    free
};

LTEXT_EXPORT const LtextPluginDescriptor *ltext_plugin_descriptor(void) {
    return &MIME_DESC;
}
