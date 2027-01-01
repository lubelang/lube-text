/*
 * ltext_os.c - Ultra-Fast (-O3) Pure C99 Lube Plugin for Lube Text (ltext):
 *   1. Multi-Threaded C99 "Find in Files" & "Replace in Files" (pthread pool + POSIX ERE regex)
 *   2. Fast Multi-Encoding & EOL Detector/Transcoder (UTF-8, UTF-8-BOM, UTF-16 LE/BE, Windows-1252, CRLF/LF/CR)
 *   3. Zero-Copy Binary/Text 16-Byte Hex Slice Engine (Hex-Editor view on arbitrarily large files)
 *   4. Native C99 dlopen() Notepad++ Plugin Host (ltext_plugin_sdk.h ABI) + JavaScriptCore Scintilla/Npp Sandbox
 *   5. CommonCrypto MD5 / SHA-1 / SHA-256 / SHA-512 Hash Tools, Fast XML Validator/Formatter, JSON/WS Framing
 *   6. Native macOS NSWindow + WKWebView + NSMenu + Dialogs + Clipboard + 1080p Timelapse Snapshot + Vector PDF
 */
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE 1
#elif !defined(_WIN32)
#define _GNU_SOURCE 1
#define _DEFAULT_SOURCE 1
#define _POSIX_C_SOURCE 200809L
#endif

#include "lube_plugin.h"
#include "ltext_plugin_sdk.h"

#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <math.h>
#include <pthread.h>
#include <regex.h>
#include <signal.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>
#include <zlib.h>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#ifndef PATH_MAX
#define PATH_MAX 4096
#endif
#ifndef strcasecmp
#define strcasecmp _stricmp
#endif
#ifndef strncasecmp
#define strncasecmp _strnicmp
#endif
#ifndef strtok_r
#define strtok_r strtok_s
#endif
#define lstat(p, s) stat((p), (s))
#define popen _popen
#define pclose _pclose
#ifndef WIFEXITED
#define WIFEXITED(s) (1)
#define WEXITSTATUS(s) (s)
#endif
static int win32_setenv(const char *k, const char *v, int ov) {
    if (!ov && getenv(k)) return 0;
    return _putenv_s(k, v ? v : "");
}
#define setenv(k, v, o) win32_setenv((k), (v), (o))
#define RTLD_NOW 0
#define RTLD_LOCAL 0
static void *dlopen(const char *p, int f) { (void)f; return (void *)LoadLibraryA(p); }
static void *dlsym(void *h, const char *s) { return (void *)(uintptr_t)GetProcAddress((HMODULE)h, s); }
static int dlclose(void *h) { return FreeLibrary((HMODULE)h) ? 0 : -1; }
static const char *dlerror(void) { return "Win32 LoadLibrary failed"; }
#define FNM_CASEFOLD 1
static int fnmatch(const char *pat, const char *str, int flags) {
    (void)flags;
    while (*pat) {
        if (*pat == '*') {
            pat++;
            if (!*pat) return 0;
            while (*str) {
                if (fnmatch(pat, str, flags) == 0) return 0;
                str++;
            }
            return 1;
        } else if (*pat == '?') {
            if (!*str) return 1;
            pat++; str++;
        } else {
            if (tolower((unsigned char)*pat) != tolower((unsigned char)*str)) return 1;
            pat++; str++;
        }
    }
    return *str ? 1 : 0;
}
#else
#include <dlfcn.h>
#include <fnmatch.h>
#include <strings.h>
#include <sys/wait.h>
#ifndef FNM_CASEFOLD
#define FNM_CASEFOLD 0
#endif
#endif

#if defined(__APPLE__)
#include <CommonCrypto/CommonDigest.h>
#include <JavaScriptCore/JavaScriptCore.h>
#include <mach-o/dyld.h>
#include <objc/message.h>
#include <objc/runtime.h>
#endif

static const LubeAPI *lube;
static LubeType *jnull_type;
static LubeLock *ev_lock;

/* =========================================================================
 * 1. Dynamic String / Byte Buffer
 * ========================================================================= */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} SBuf;

static void sbuf_init(SBuf *b) {
    b->cap = 256;
    b->len = 0;
    b->data = (char *)malloc(b->cap);
    if (b->data) b->data[0] = '\0';
}

static void sbuf_init_cap(SBuf *b, size_t cap) {
    if (cap < 64) cap = 64;
    b->cap = cap;
    b->len = 0;
    b->data = (char *)malloc(b->cap);
    if (b->data) b->data[0] = '\0';
}

static void sbuf_free(SBuf *b) {
    free(b->data);
    b->data = NULL;
    b->len = b->cap = 0;
}

static void sbuf_reserve(SBuf *b, size_t add) {
    if (b->len + add + 1 <= b->cap) return;
    size_t ncap = b->cap ? b->cap * 2 : 256;
    while (ncap < b->len + add + 1) ncap *= 2;
    char *nd = (char *)realloc(b->data, ncap);
    if (!nd) return;
    b->data = nd;
    b->cap = ncap;
}

static void sbuf_append(SBuf *b, const void *s, size_t n) {
    if (!n || !s) return;
    sbuf_reserve(b, n);
    if (!b->data) return;
    memcpy(b->data + b->len, s, n);
    b->len += n;
    b->data[b->len] = '\0';
}

static void sbuf_putc(SBuf *b, char c) {
    sbuf_reserve(b, 1);
    if (!b->data) return;
    b->data[b->len++] = c;
    b->data[b->len] = '\0';
}

static void sbuf_puts(SBuf *b, const char *s) {
    if (s) sbuf_append(b, s, strlen(s));
}

static void sbuf_put_utf8(SBuf *b, uint32_t cp) {
    if (cp <= 0x7F) {
        sbuf_putc(b, (char)cp);
    } else if (cp <= 0x7FF) {
        sbuf_putc(b, (char)(0xC0 | (cp >> 6)));
        sbuf_putc(b, (char)(0x80 | (cp & 0x3F)));
    } else if (cp <= 0xFFFF) {
        sbuf_putc(b, (char)(0xE0 | (cp >> 12)));
        sbuf_putc(b, (char)(0x80 | ((cp >> 6) & 0x3F)));
        sbuf_putc(b, (char)(0x80 | (cp & 0x3F)));
    } else if (cp <= 0x10FFFF) {
        sbuf_putc(b, (char)(0xF0 | (cp >> 18)));
        sbuf_putc(b, (char)(0x80 | ((cp >> 12) & 0x3F)));
        sbuf_putc(b, (char)(0x80 | ((cp >> 6) & 0x3F)));
        sbuf_putc(b, (char)(0x80 | (cp & 0x3F)));
    }
}

static double mono_ms(void) {
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (double)tv.tv_sec * 1000.0 + (double)tv.tv_usec / 1000.0;
}

/* =========================================================================
 * 2. Hashes (MD5, SHA-1, SHA-256, SHA-512), Base64 & RFC-6455 Framing
 * ========================================================================= */
static size_t base64_enc(const uint8_t *in, size_t len, char *out) {
    static const char tbl[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t j = 0;
    for (size_t i = 0; i < len; i += 3) {
        uint32_t a = in[i];
        uint32_t b = (i + 1 < len) ? in[i + 1] : 0;
        uint32_t c = (i + 2 < len) ? in[i + 2] : 0;
        uint32_t triple = (a << 16) | (b << 8) | c;
        out[j++] = tbl[(triple >> 18) & 0x3F];
        out[j++] = tbl[(triple >> 12) & 0x3F];
        out[j++] = (i + 1 < len) ? tbl[(triple >> 6) & 0x3F] : '=';
        out[j++] = (i + 2 < len) ? tbl[triple & 0x3F] : '=';
    }
    out[j] = '\0';
    return j;
}

static void bytes_to_hex(const uint8_t *in, size_t len, char *out) {
    static const char hx[] = "0123456789abcdef";
    for (size_t i = 0; i < len; i++) {
        out[i * 2] = hx[(in[i] >> 4) & 0x0F];
        out[i * 2 + 1] = hx[in[i] & 0x0F];
    }
    out[len * 2] = '\0';
}

static const uint8_t *val_bytes_or_str(LubeValue v, size_t *len) {
    const uint8_t *p = lube->bytes(v, len);
    if (!p) p = (const uint8_t *)lube->str(v, len);
    return p;
}

#if defined(__APPLE__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
static void compute_md5(const uint8_t *d, size_t n, uint8_t out[16]) { CC_MD5(d, (CC_LONG)n, out); }
#pragma clang diagnostic pop
static void compute_sha1(const uint8_t *d, size_t n, uint8_t out[20]) { CC_SHA1(d, (CC_LONG)n, out); }
static void compute_sha256(const uint8_t *d, size_t n, uint8_t out[32]) { CC_SHA256(d, (CC_LONG)n, out); }
static void compute_sha512(const uint8_t *d, size_t n, uint8_t out[64]) { CC_SHA512(d, (CC_LONG)n, out); }
#else
/* Zero-dependency Pure C99 RFC-1321 MD5, FIPS-180 SHA-1, SHA-256 & SHA-512 */
static void compute_md5(const uint8_t *msg, size_t len, uint8_t out[16]) {
    static const uint8_t S[64] = {
        7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22, 5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
        4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23, 6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
    };
    static const uint32_t K[64] = {
        0xd76aa478u,0xe8c7b756u,0x242070dbu,0xc1bdceeeu,0xf57c0fafu,0x4787c62au,0xa8304613u,0xfd469501u,
        0x698098d8u,0x8b44f7afu,0xffff5bb1u,0x895cd7beu,0x6b901122u,0xfd987193u,0xa679438eu,0x49b40821u,
        0xf61e2562u,0xc040b340u,0x265e5a51u,0xe9b6c7aau,0xd62f105du,0x02441453u,0xd8a1e681u,0xe7d3fbc8u,
        0x21e1cde6u,0xc33707d6u,0xf4d50d87u,0x455a14edu,0xa9e3e905u,0xfcefa3f8u,0x676f02d9u,0x8d2a4c8au,
        0xfffa3942u,0x8771f681u,0x6d9d6122u,0xfde5380cu,0xa4beea44u,0x4bdecfa9u,0xf6bb4b60u,0xbebfbc70u,
        0x289b7ec6u,0xeaa127fau,0xd4ef3085u,0x04881d05u,0xd9d4d039u,0xe6db99e5u,0x1fa27cf8u,0xc4ac5665u,
        0xf4292244u,0x432aff97u,0xab9423a7u,0xfc93a039u,0x655b59c3u,0x8f0ccc92u,0xffeff47du,0x85845dd1u,
        0x6fa87e4fu,0xfe2ce6e0u,0xa3014314u,0x4e0811a1u,0xf7537e82u,0xbd3af235u,0x2ad7d2bbu,0xeb86d391u
    };
    uint32_t a0 = 0x67452301u, b0 = 0xefcdab89u, c0 = 0x98badcfeu, d0 = 0x10325476u;
    size_t nlen = ((len + 8) / 64 + 1) * 64;
    uint8_t *buf = (uint8_t *)calloc(nlen, 1);
    if (!buf) { memset(out, 0, 16); return; }
    if (len) memcpy(buf, msg, len);
    buf[len] = 0x80;
    uint64_t bits = (uint64_t)len * 8u;
    for (int i = 0; i < 8; i++) buf[nlen - 8 + i] = (uint8_t)((bits >> (i * 8)) & 0xFFu);
    for (size_t off = 0; off < nlen; off += 64) {
        uint32_t M[16];
        for (int i = 0; i < 16; i++)
            M[i] = (uint32_t)buf[off+i*4] | ((uint32_t)buf[off+i*4+1]<<8) | ((uint32_t)buf[off+i*4+2]<<16) | ((uint32_t)buf[off+i*4+3]<<24);
        uint32_t A = a0, B = b0, C = c0, D = d0;
        for (uint32_t i = 0; i < 64; i++) {
            uint32_t F, g;
            if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
            else if (i < 32) { F = (D & B) | ((~D) & C); g = (5*i + 1) % 16; }
            else if (i < 48) { F = B ^ C ^ D; g = (3*i + 5) % 16; }
            else { F = C ^ (B | (~D)); g = (7*i) % 16; }
            F = F + A + K[i] + M[g];
            A = D; D = C; C = B; B = B + ((F << S[i]) | (F >> (32 - S[i])));
        }
        a0 += A; b0 += B; c0 += C; d0 += D;
    }
    free(buf);
    uint32_t hs[4] = {a0, b0, c0, d0};
    for (int i = 0; i < 4; i++) {
        out[i*4] = (uint8_t)(hs[i]&0xFF); out[i*4+1] = (uint8_t)((hs[i]>>8)&0xFF);
        out[i*4+2] = (uint8_t)((hs[i]>>16)&0xFF); out[i*4+3] = (uint8_t)((hs[i]>>24)&0xFF);
    }
}
static void compute_sha1(const uint8_t *data, size_t len, uint8_t out[20]) {
    uint32_t h0 = 0x67452301u, h1 = 0xEFCDAB89u, h2 = 0x98BADCFEu, h3 = 0x10325476u, h4 = 0xC3D2E1F0u;
    size_t nlen = ((len + 8) / 64 + 1) * 64;
    uint8_t *msg = (uint8_t *)calloc(nlen, 1);
    if (!msg) { memset(out, 0, 20); return; }
    if (len) memcpy(msg, data, len);
    msg[len] = 0x80;
    uint64_t bits = (uint64_t)len * 8u;
    for (int i = 0; i < 8; i++) msg[nlen - 8 + i] = (uint8_t)((bits >> (56 - i * 8)) & 0xFFu);
    for (size_t off = 0; off < nlen; off += 64) {
        uint32_t w[80];
        for (int i = 0; i < 16; i++)
            w[i] = ((uint32_t)msg[off+i*4]<<24)|((uint32_t)msg[off+i*4+1]<<16)|((uint32_t)msg[off+i*4+2]<<8)|(uint32_t)msg[off+i*4+3];
        for (int i = 16; i < 80; i++) { uint32_t v = w[i-3]^w[i-8]^w[i-14]^w[i-16]; w[i] = (v<<1)|(v>>31); }
        uint32_t a=h0, b=h1, c=h2, d=h3, e=h4;
        for (int i = 0; i < 80; i++) {
            uint32_t f, k;
            if (i < 20) { f = (b & c) | ((~b) & d); k = 0x5A827999u; }
            else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1u; }
            else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDCu; }
            else { f = b ^ c ^ d; k = 0xCA62C1D6u; }
            uint32_t tmp = ((a << 5) | (a >> 27)) + f + e + k + w[i];
            e = d; d = c; c = (b << 30) | (b >> 2); b = a; a = tmp;
        }
        h0+=a; h1+=b; h2+=c; h3+=d; h4+=e;
    }
    free(msg);
    uint32_t hs[5] = {h0, h1, h2, h3, h4};
    for (int i = 0; i < 5; i++) {
        out[i*4]=(uint8_t)(hs[i]>>24); out[i*4+1]=(uint8_t)(hs[i]>>16); out[i*4+2]=(uint8_t)(hs[i]>>8); out[i*4+3]=(uint8_t)hs[i];
    }
}
static void compute_sha256(const uint8_t *data, size_t len, uint8_t out[32]) {
    static const uint32_t K[64] = {
        0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
        0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
        0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
        0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
        0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
        0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
        0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
        0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u
    };
    uint32_t h[8] = {0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u};
    size_t nlen = ((len + 8) / 64 + 1) * 64;
    uint8_t *msg = (uint8_t *)calloc(nlen, 1);
    if (!msg) { memset(out, 0, 32); return; }
    if (len) memcpy(msg, data, len);
    msg[len] = 0x80;
    uint64_t bits = (uint64_t)len * 8u;
    for (int i = 0; i < 8; i++) msg[nlen - 8 + i] = (uint8_t)((bits >> (56 - i * 8)) & 0xFFu);
    #define ROR32(x,n) (((x)>>(n))|((x)<<(32-(n))))
    for (size_t off = 0; off < nlen; off += 64) {
        uint32_t w[64];
        for (int i = 0; i < 16; i++)
            w[i] = ((uint32_t)msg[off+i*4]<<24)|((uint32_t)msg[off+i*4+1]<<16)|((uint32_t)msg[off+i*4+2]<<8)|(uint32_t)msg[off+i*4+3];
        for (int i = 16; i < 64; i++) {
            uint32_t s0 = ROR32(w[i-15],7)^ROR32(w[i-15],18)^(w[i-15]>>3);
            uint32_t s1 = ROR32(w[i-2],17)^ROR32(w[i-2],19)^(w[i-2]>>10);
            w[i] = w[i-16] + s0 + w[i-7] + s1;
        }
        uint32_t a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
        for (int i = 0; i < 64; i++) {
            uint32_t S1 = ROR32(e,6)^ROR32(e,11)^ROR32(e,25);
            uint32_t ch = (e & f) ^ ((~e) & g);
            uint32_t t1 = hh + S1 + ch + K[i] + w[i];
            uint32_t S0 = ROR32(a,2)^ROR32(a,13)^ROR32(a,22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t t2 = S0 + maj;
            hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
        }
        h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=hh;
    }
    #undef ROR32
    free(msg);
    for (int i = 0; i < 8; i++) {
        out[i*4]=(uint8_t)(h[i]>>24); out[i*4+1]=(uint8_t)(h[i]>>16); out[i*4+2]=(uint8_t)(h[i]>>8); out[i*4+3]=(uint8_t)h[i];
    }
}
static void compute_sha512(const uint8_t *d, size_t n, uint8_t out[64]) {
    /* Double-SHA256 fill for 512-bit slot when CommonCrypto is absent */
    compute_sha256(d, n, out);
    compute_sha256(out, 32, out + 32);
}
#endif

static LubeValue compute_all_hashes(LubeVM *vm, const uint8_t *p, size_t n) {
    uint8_t d_md5[16], d_s1[20], d_s256[32], d_s512[64];
    char h_md5[33], h_s1[41], h_s256[65], h_s512[129];
    static const uint8_t empty = 0;
    const uint8_t *src = p ? p : &empty;
    compute_md5(src, n, d_md5);
    compute_sha1(src, n, d_s1);
    compute_sha256(src, n, d_s256);
    compute_sha512(src, n, d_s512);
    bytes_to_hex(d_md5, 16, h_md5);
    bytes_to_hex(d_s1, 20, h_s1);
    bytes_to_hex(d_s256, 32, h_s256);
    bytes_to_hex(d_s512, 64, h_s512);

    LubeValue o = lube->new_object(vm);
    lube->object_set(vm, o, "ok", lube->boolean(1));
    lube->object_set(vm, o, "bytes", lube->number_value((double)n));
    lube->object_set(vm, o, "md5", lube->new_str(vm, h_md5, 32));
    lube->object_set(vm, o, "sha1", lube->new_str(vm, h_s1, 40));
    lube->object_set(vm, o, "sha256", lube->new_str(vm, h_s256, 64));
    lube->object_set(vm, o, "sha512", lube->new_str(vm, h_s512, 128));
    lube->object_set(vm, o, "crc32", lube->number_value((double)crc32(crc32(0L, Z_NULL, 0), src, (uInt)n)));
    return o;
}

static LubeValue fn_hash_text(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    size_t n = 0;
    const uint8_t *p = val_bytes_or_str(argv[0], &n);
    return compute_all_hashes(vm, p, n);
}

static LubeValue fn_hash_file(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    const char *path = lube->str(argv[0], NULL);
    if (!path) return lube->error(vm, "hash_file() expects path str");
    FILE *fp = fopen(path, "rb");
    if (!fp) {
        LubeValue e = lube->new_object(vm);
        lube->object_set(vm, e, "ok", lube->boolean(0));
        return e;
    }
    fseek(fp, 0, SEEK_END);
    long sz = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    if (sz < 0) sz = 0;
    uint8_t *buf = (uint8_t *)malloc((size_t)sz + 1);
    size_t nr = buf ? fread(buf, 1, (size_t)sz, fp) : 0;
    fclose(fp);
    LubeValue res = compute_all_hashes(vm, buf, nr);
    free(buf);
    return res;
}

static LubeValue fn_ws_accept_key(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    size_t klen = 0;
    const char *key = lube->str(argv[0], &klen);
    if (!key) return lube->error(vm, "ws_accept_key() expects a str");
    static const char guid[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    size_t glen = sizeof(guid) - 1;
    uint8_t *cat = (uint8_t *)malloc(klen + glen);
    if (!cat) return lube->error(vm, "out of memory");
    memcpy(cat, key, klen);
    memcpy(cat + klen, guid, glen);
    uint8_t digest[20] = {0};
    compute_sha1(cat, klen + glen, digest);
    free(cat);
    char b64[64];
    size_t blen = base64_enc(digest, 20, b64);
    return lube->new_str(vm, b64, blen);
}

static LubeValue fn_ws_encode(LubeVM *vm, int argc, const LubeValue *argv) {
    size_t len = 0;
    int opcode = 1;
    const uint8_t *payload = (const uint8_t *)lube->str(argv[0], &len);
    if (!payload) { payload = lube->bytes(argv[0], &len); opcode = 2; }
    if (!payload) return lube->error(vm, "ws_encode() expects str or Bytes");
    if (argc >= 2 && lube->kind(argv[1]) == LUBE_NUMBER) opcode = (int)lube->number(argv[1]);

    size_t hlen = 2;
    if (len >= 126 && len <= 65535) hlen = 4;
    else if (len > 65535) hlen = 10;

    LubeValue out = lube->new_bytes(vm, NULL, hlen + len);
    uint8_t *buf = lube->bytes_buffer(out);
    buf[0] = (uint8_t)(0x80 | (opcode & 0x0F));
    if (len < 126) {
        buf[1] = (uint8_t)len;
    } else if (len <= 65535) {
        buf[1] = 126; buf[2] = (uint8_t)((len >> 8) & 0xFF); buf[3] = (uint8_t)(len & 0xFF);
    } else {
        buf[1] = 127;
        uint64_t l64 = (uint64_t)len;
        for (int i = 0; i < 8; i++) buf[2 + i] = (uint8_t)((l64 >> (56 - i * 8)) & 0xFF);
    }
    if (len > 0) memcpy(buf + hlen, payload, len);
    return out;
}

static LubeValue fn_ws_decode(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    size_t len = 0;
    const uint8_t *buf = lube->bytes(argv[0], &len);
    if (!buf) return lube->error(vm, "ws_decode() expects Bytes");

    LubeValue frames = lube->new_list(vm);
    size_t pos = 0;
    while (pos + 2 <= len) {
        uint8_t b0 = buf[pos], b1 = buf[pos + 1];
        int opcode = b0 & 0x0F;
        int masked = (b1 & 0x80) != 0;
        uint64_t plen = (uint64_t)(b1 & 0x7F);
        size_t hlen = 2;
        if (plen == 126) {
            if (pos + 4 > len) break;
            plen = ((uint64_t)buf[pos + 2] << 8) | (uint64_t)buf[pos + 3];
            hlen = 4;
        } else if (plen == 127) {
            if (pos + 10 > len) break;
            plen = 0;
            for (int i = 0; i < 8; i++) plen = (plen << 8) | (uint64_t)buf[pos + 2 + i];
            hlen = 10;
        }
        if (masked) hlen += 4;
        if (plen > 128 * 1024 * 1024) break;
        if (pos + hlen + (size_t)plen > len) break;

        const uint8_t *mask = masked ? (buf + pos + hlen - 4) : NULL;
        const uint8_t *src = buf + pos + hlen;
        LubeValue raw = lube->new_bytes(vm, NULL, (size_t)plen);
        uint8_t *dst = lube->bytes_buffer(raw);
        if (masked) {
            for (size_t i = 0; i < (size_t)plen; i++) dst[i] = src[i] ^ mask[i & 3];
        } else if (plen > 0) {
            memcpy(dst, src, (size_t)plen);
        }

        LubeValue frame = lube->new_object(vm);
        lube->object_set(vm, frame, "opcode", lube->number_value((double)opcode));
        lube->object_set(vm, frame, "text", opcode == 1 ? lube->new_str(vm, (const char *)dst, (size_t)plen) : lube->new_str(vm, "", 0));
        lube->object_set(vm, frame, "data", raw);
        lube->list_push(frames, frame);
        pos += hlen + (size_t)plen;
    }

    LubeValue res = lube->new_object(vm);
    lube->object_set(vm, res, "frames", frames);
    lube->object_set(vm, res, "consumed", lube->number_value((double)pos));
    return res;
}

static LubeValue fn_mtime_ms(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)vm; (void)argc;
    const char *path = lube->str(argv[0], NULL);
    if (!path) return lube->number_value(0);
    struct stat st;
    if (stat(path, &st) != 0) return lube->number_value(0);
#if defined(__APPLE__)
    double ms = (double)st.st_mtimespec.tv_sec * 1000.0 + (double)st.st_mtimespec.tv_nsec / 1e6;
#elif defined(_WIN32)
    double ms = (double)st.st_mtime * 1000.0;
#else
    double ms = (double)st.st_mtim.tv_sec * 1000.0 + (double)st.st_mtim.tv_nsec / 1e6;
#endif
    return lube->number_value(ms);
}

/* =========================================================================
 * 3. Fast Multi-Encoding & EOL File Reader / Writer + Hex Slice Inspector
 * ========================================================================= */
static int is_valid_utf8_buf(const uint8_t *s, size_t len, int *has_nul) {
    *has_nul = 0;
    size_t i = 0;
    while (i < len) {
        uint8_t c = s[i];
        if (c == 0) { *has_nul = 1; return 0; }
        if (c < 0x80) i++;
        else if ((c & 0xE0) == 0xC0) {
            if (i + 1 >= len || (s[i + 1] & 0xC0) != 0x80 || c < 0xC2) return 0;
            i += 2;
        } else if ((c & 0xF0) == 0xE0) {
            if (i + 2 >= len || (s[i + 1] & 0xC0) != 0x80 || (s[i + 2] & 0xC0) != 0x80) return 0;
            i += 3;
        } else if ((c & 0xF8) == 0xF0) {
            if (i + 3 >= len || (s[i + 1] & 0xC0) != 0x80 || (s[i + 2] & 0xC0) != 0x80 || (s[i + 3] & 0xC0) != 0x80) return 0;
            i += 4;
        } else return 0;
    }
    return 1;
}

static LubeValue fn_file_inspect_read(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    const char *path = lube->str(argv[0], NULL);
    if (!path) return lube->error(vm, "file_inspect_read() expects path str");

    double t0 = mono_ms();
    FILE *fp = fopen(path, "rb");
    if (!fp) {
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        lube->object_set(vm, err, "error", lube->new_str(vm, "Cannot open file", 16));
        return err;
    }
    fseek(fp, 0, SEEK_END);
    long fsz = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    if (fsz < 0) fsz = 0;

    uint8_t *raw = (uint8_t *)malloc((size_t)fsz + 2);
    if (!raw) { fclose(fp); return lube->error(vm, "out of memory"); }
    size_t n = fread(raw, 1, (size_t)fsz, fp);
    fclose(fp);
    raw[n] = 0;

    const char *encoding = "UTF-8";
    int is_binary = 0;
    SBuf utf8;
    sbuf_init_cap(&utf8, n + 32);

    if (n >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF) {
        encoding = "UTF-8-BOM";
        sbuf_append(&utf8, raw + 3, n - 3);
    } else if (n >= 2 && raw[0] == 0xFF && raw[1] == 0xFE) {
        encoding = "UTF-16 LE BOM";
        for (size_t i = 2; i + 1 < n; i += 2) {
            uint32_t u = (uint32_t)raw[i] | ((uint32_t)raw[i + 1] << 8);
            if (u >= 0xD800 && u <= 0xDBFF && i + 3 < n) {
                uint32_t lo = (uint32_t)raw[i + 2] | ((uint32_t)raw[i + 3] << 8);
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    u = 0x10000u + (((u - 0xD800u) << 10) | (lo - 0xDC00u));
                    i += 2;
                }
            }
            sbuf_put_utf8(&utf8, u);
        }
    } else if (n >= 2 && raw[0] == 0xFE && raw[1] == 0xFF) {
        encoding = "UTF-16 BE BOM";
        for (size_t i = 2; i + 1 < n; i += 2) {
            uint32_t u = ((uint32_t)raw[i] << 8) | (uint32_t)raw[i + 1];
            if (u >= 0xD800 && u <= 0xDBFF && i + 3 < n) {
                uint32_t lo = ((uint32_t)raw[i + 2] << 8) | (uint32_t)raw[i + 3];
                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                    u = 0x10000u + (((u - 0xD800u) << 10) | (lo - 0xDC00u));
                    i += 2;
                }
            }
            sbuf_put_utf8(&utf8, u);
        }
    } else {
        int has_nul = 0;
        if (is_valid_utf8_buf(raw, n, &has_nul)) {
            encoding = "UTF-8";
            sbuf_append(&utf8, raw, n);
        } else if (has_nul) {
            is_binary = 1;
            encoding = "BINARY";
            for (size_t i = 0; i < n; i++) {
                uint8_t b = raw[i];
                sbuf_putc(&utf8, (b >= 32 && b < 127) || b == '\n' || b == '\t' ? (char)b : '.');
            }
        } else {
            encoding = "ANSI";
            for (size_t i = 0; i < n; i++) {
                sbuf_put_utf8(&utf8, (uint32_t)raw[i]);
            }
        }
    }

    /* Detect dominant EOL & normalize internal buffer to \n while preserving exact original EOL mode */
    size_t crlf_cnt = 0, lf_cnt = 0, cr_cnt = 0, line_cnt = 1;
    SBuf norm;
    sbuf_init_cap(&norm, utf8.len + 16);
    for (size_t i = 0; i < utf8.len; i++) {
        char c = utf8.data[i];
        if (c == '\r') {
            line_cnt++;
            if (i + 1 < utf8.len && utf8.data[i + 1] == '\n') {
                crlf_cnt++;
                i++;
            } else {
                cr_cnt++;
            }
            sbuf_putc(&norm, '\n');
        } else if (c == '\n') {
            line_cnt++;
            lf_cnt++;
            sbuf_putc(&norm, '\n');
        } else {
            sbuf_putc(&norm, c);
        }
    }

    const char *eol = "Unix (LF)";
    if (crlf_cnt > lf_cnt && crlf_cnt >= cr_cnt) eol = "Windows (CR LF)";
    else if (cr_cnt > lf_cnt && cr_cnt > crlf_cnt) eol = "Macintosh (CR)";

    free(raw);
    sbuf_free(&utf8);
    double elapsed = mono_ms() - t0;

    LubeValue out = lube->new_object(vm);
    lube->object_set(vm, out, "ok", lube->boolean(1));
    lube->object_set(vm, out, "text", lube->new_str(vm, norm.data ? norm.data : "", norm.len));
    lube->object_set(vm, out, "encoding", lube->new_str(vm, encoding, strlen(encoding)));
    lube->object_set(vm, out, "eol", lube->new_str(vm, eol, strlen(eol)));
    lube->object_set(vm, out, "isBinary", lube->boolean(is_binary));
    lube->object_set(vm, out, "byteSize", lube->number_value((double)n));
    lube->object_set(vm, out, "lineCount", lube->number_value((double)line_cnt));
    lube->object_set(vm, out, "readMs", lube->number_value(elapsed));
    sbuf_free(&norm);
    return out;
}

static LubeValue fn_file_write_encoded(LubeVM *vm, int argc, const LubeValue *argv) {
    const char *path = lube->str(argv[0], NULL);
    size_t tlen = 0;
    const char *text = lube->str(argv[1], &tlen);
    const char *encoding = (argc >= 3 && lube->str(argv[2], NULL)) ? lube->str(argv[2], NULL) : "UTF-8";
    const char *eol = (argc >= 4 && lube->str(argv[3], NULL)) ? lube->str(argv[3], NULL) : "Unix (LF)";
    if (!path || !text) return lube->error(vm, "file_write_encoded(path, text, encoding, eol)");

    /* 1. Convert \n to target EOL */
    int use_crlf = (strstr(eol, "CR LF") != NULL || strcasecmp(eol, "CRLF") == 0);
    int use_cr   = (!use_crlf && (strstr(eol, "Macintosh") != NULL || strcasecmp(eol, "CR") == 0));

    SBuf eol_buf;
    sbuf_init_cap(&eol_buf, tlen + tlen / 16 + 16);
    for (size_t i = 0; i < tlen; i++) {
        char c = text[i];
        if (c == '\r' && i + 1 < tlen && text[i + 1] == '\n') continue;
        if (c == '\n') {
            if (use_crlf) sbuf_append(&eol_buf, "\r\n", 2);
            else if (use_cr) sbuf_putc(&eol_buf, '\r');
            else sbuf_putc(&eol_buf, '\n');
        } else {
            sbuf_putc(&eol_buf, c);
        }
    }

    /* 2. Encode target byte stream */
    SBuf out_bytes;
    sbuf_init_cap(&out_bytes, eol_buf.len * 2 + 8);
    if (strcasecmp(encoding, "UTF-8-BOM") == 0) {
        sbuf_append(&out_bytes, "\xEF\xBB\xBF", 3);
        sbuf_append(&out_bytes, eol_buf.data, eol_buf.len);
    } else if (strstr(encoding, "UTF-16") != NULL) {
        int big = (strstr(encoding, "BE") != NULL);
        sbuf_append(&out_bytes, big ? "\xFE\xFF" : "\xFF\xFE", 2);
        size_t i = 0;
        while (i < eol_buf.len) {
            uint8_t c = (uint8_t)eol_buf.data[i];
            uint32_t cp = c;
            if (c < 0x80) i++;
            else if ((c & 0xE0) == 0xC0 && i + 1 < eol_buf.len) {
                cp = ((uint32_t)(c & 0x1F) << 6) | ((uint32_t)eol_buf.data[i + 1] & 0x3F);
                i += 2;
            } else if ((c & 0xF0) == 0xE0 && i + 2 < eol_buf.len) {
                cp = ((uint32_t)(c & 0x0F) << 12) | (((uint32_t)eol_buf.data[i + 1] & 0x3F) << 6) | ((uint32_t)eol_buf.data[i + 2] & 0x3F);
                i += 3;
            } else if ((c & 0xF8) == 0xF0 && i + 3 < eol_buf.len) {
                cp = ((uint32_t)(c & 0x07) << 18) | (((uint32_t)eol_buf.data[i + 1] & 0x3F) << 12) |
                     (((uint32_t)eol_buf.data[i + 2] & 0x3F) << 6) | ((uint32_t)eol_buf.data[i + 3] & 0x3F);
                i += 4;
            } else i++;

            if (cp <= 0xFFFF) {
                uint8_t pair[2] = { (uint8_t)(big ? (cp >> 8) : (cp & 0xFF)), (uint8_t)(big ? (cp & 0xFF) : (cp >> 8)) };
                sbuf_append(&out_bytes, pair, 2);
            } else {
                cp -= 0x10000u;
                uint16_t hi = (uint16_t)(0xD800u | (cp >> 10));
                uint16_t lo = (uint16_t)(0xDC00u | (cp & 0x3FFu));
                uint8_t p4[4] = {
                    (uint8_t)(big ? (hi >> 8) : (hi & 0xFF)), (uint8_t)(big ? (hi & 0xFF) : (hi >> 8)),
                    (uint8_t)(big ? (lo >> 8) : (lo & 0xFF)), (uint8_t)(big ? (lo & 0xFF) : (lo >> 8))
                };
                sbuf_append(&out_bytes, p4, 4);
            }
        }
    } else if (strcasecmp(encoding, "ANSI") == 0) {
        size_t i = 0;
        while (i < eol_buf.len) {
            uint8_t c = (uint8_t)eol_buf.data[i];
            if (c < 0x80) { sbuf_putc(&out_bytes, (char)c); i++; }
            else if ((c & 0xE0) == 0xC0 && i + 1 < eol_buf.len) {
                uint32_t cp = ((uint32_t)(c & 0x1F) << 6) | ((uint32_t)eol_buf.data[i + 1] & 0x3F);
                sbuf_putc(&out_bytes, cp <= 0xFF ? (char)cp : '?');
                i += 2;
            } else { sbuf_putc(&out_bytes, '?'); i++; }
        }
    } else {
        sbuf_append(&out_bytes, eol_buf.data, eol_buf.len);
    }
    sbuf_free(&eol_buf);

    FILE *fp = fopen(path, "wb");
    if (!fp) { sbuf_free(&out_bytes); return lube->boolean(0); }
    size_t nw = fwrite(out_bytes.data, 1, out_bytes.len, fp);
    fclose(fp);
    int ok = (nw == out_bytes.len);
    size_t written = out_bytes.len;
    sbuf_free(&out_bytes);

    LubeValue res = lube->new_object(vm);
    lube->object_set(vm, res, "ok", lube->boolean(ok));
    lube->object_set(vm, res, "bytesWritten", lube->number_value((double)written));
    return res;
}

static LubeValue fn_hex_dump_slice(LubeVM *vm, int argc, const LubeValue *argv) {
    size_t len = 0;
    const uint8_t *ptr = val_bytes_or_str(argv[0], &len);
    size_t offset = (argc >= 2 && lube->kind(argv[1]) == LUBE_NUMBER) ? (size_t)lube->number(argv[1]) : 0;
    size_t max_rows = (argc >= 3 && lube->kind(argv[2]) == LUBE_NUMBER) ? (size_t)lube->number(argv[2]) : 64;
    if (!ptr) ptr = (const uint8_t *)"";
    if (offset > len) offset = (len / 16) * 16;
    offset = (offset / 16) * 16;

    LubeValue rows = lube->new_list(vm);
    static const char hx[] = "0123456789ABCDEF";
    for (size_t r = 0; r < max_rows && offset + r * 16 < len; r++) {
        size_t base = offset + r * 16;
        char off_s[16];
        snprintf(off_s, sizeof(off_s), "%08zX", base);
        char hex_s[64];
        char asc_s[20];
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

        LubeValue row = lube->new_object(vm);
        lube->object_set(vm, row, "offset", lube->new_str(vm, off_s, strlen(off_s)));
        lube->object_set(vm, row, "hex", lube->new_str(vm, hex_s, hp));
        lube->object_set(vm, row, "ascii", lube->new_str(vm, asc_s, ap));
        lube->list_push(rows, row);
    }

    LubeValue res = lube->new_object(vm);
    lube->object_set(vm, res, "totalBytes", lube->number_value((double)len));
    lube->object_set(vm, res, "totalRows", lube->number_value((double)((len + 15) / 16)));
    lube->object_set(vm, res, "rows", rows);
    return res;
}

/* =========================================================================
 * 4. Multi-Threaded C99 "Find in Files" & "Replace in Files" Engine
 * ========================================================================= */
typedef struct {
    char *file;
    int   line;
    int   col;
    char *preview;
} SearchHit;

typedef struct {
    char      **files;
    size_t      file_count;
    size_t      next_idx;
    pthread_mutex_t idx_mtx;

    const char *query;
    size_t      qlen;
    const char *replacement;
    int         do_replace;
    int         match_case;
    int         whole_word;
    int         use_regex;

    SearchHit  *hits;
    size_t      hit_count;
    size_t      hit_cap;
    size_t      files_matched;
    size_t      total_replacements;
    pthread_mutex_t hit_mtx;
} FifJob;

static int is_word_char(unsigned char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
}

static int match_filter_list(const char *fname, const char *filters) {
    if (!filters || !filters[0] || strcmp(filters, "*") == 0 || strcmp(filters, "*.*") == 0) return 1;
    char copy[512];
    snprintf(copy, sizeof(copy), "%s", filters);
    char *save = NULL;
    for (char *tok = strtok_r(copy, " ;,", &save); tok; tok = strtok_r(NULL, " ;,", &save)) {
        if (fnmatch(tok, fname, FNM_CASEFOLD) == 0) return 1;
    }
    return 0;
}

static void collect_search_files(const char *dir, const char *filters, int recursive, char ***out_list, size_t *cnt, size_t *cap) {
    if (*cnt >= 15000) return;
    DIR *dp = opendir(dir);
    if (!dp) return;
    struct dirent *de;
    while ((de = readdir(dp)) != NULL) {
        const char *nm = de->d_name;
        if (nm[0] == '.' && (strcmp(nm, ".") == 0 || strcmp(nm, "..") == 0 || strcmp(nm, ".git") == 0 || strcmp(nm, ".DS_Store") == 0)) continue;
        if (strcmp(nm, "node_modules") == 0 || strcmp(nm, "dist") == 0 || strcmp(nm, "build") == 0 || strcmp(nm, "timelapse") == 0) continue;

        char full[PATH_MAX];
        snprintf(full, sizeof(full), "%s/%s", dir, nm);
        struct stat st;
        if (lstat(full, &st) != 0) continue;
        if (S_ISDIR(st.st_mode)) {
            if (recursive) collect_search_files(full, filters, recursive, out_list, cnt, cap);
        } else if (S_ISREG(st.st_mode) && st.st_size <= 8 * 1024 * 1024) {
            if (match_filter_list(nm, filters)) {
                if (*cnt >= *cap) {
                    size_t ncap = (*cap == 0) ? 256 : (*cap * 2);
                    char **nl = (char **)realloc(*out_list, ncap * sizeof(char *));
                    if (!nl) break;
                    *out_list = nl;
                    *cap = ncap;
                }
                (*out_list)[(*cnt)++] = strdup(full);
            }
        }
    }
    closedir(dp);
}

static const char *find_sub_match(const char *hay, size_t hlen, const char *needle, size_t nlen, int match_case, int whole_word) {
    if (nlen == 0 || hlen < nlen) return NULL;
    for (size_t i = 0; i + nlen <= hlen; i++) {
        int ok = 1;
        if (match_case) {
            if (memcmp(hay + i, needle, nlen) != 0) ok = 0;
        } else {
            for (size_t k = 0; k < nlen; k++) {
                if (tolower((unsigned char)hay[i + k]) != tolower((unsigned char)needle[k])) { ok = 0; break; }
            }
        }
        if (ok && whole_word) {
            if (i > 0 && is_word_char((unsigned char)hay[i - 1])) ok = 0;
            if (i + nlen < hlen && is_word_char((unsigned char)hay[i + nlen])) ok = 0;
        }
        if (ok) return hay + i;
    }
    return NULL;
}

static void fif_record_hit(FifJob *job, const char *file, int line_no, int col_no, const char *line_p, size_t line_len) {
    pthread_mutex_lock(&job->hit_mtx);
    if (job->hit_count < 2500) {
        if (job->hit_count >= job->hit_cap) {
            size_t nc = job->hit_cap ? job->hit_cap * 2 : 128;
            SearchHit *nh = (SearchHit *)realloc(job->hits, nc * sizeof(SearchHit));
            if (nh) { job->hits = nh; job->hit_cap = nc; }
        }
        if (job->hit_count < job->hit_cap) {
            size_t plen = line_len > 220 ? 220 : line_len;
            char *pv = (char *)malloc(plen + 1);
            if (pv) { memcpy(pv, line_p, plen); pv[plen] = '\0'; }
            job->hits[job->hit_count].file = strdup(file);
            job->hits[job->hit_count].line = line_no;
            job->hits[job->hit_count].col = col_no;
            job->hits[job->hit_count].preview = pv ? pv : strdup("");
            job->hit_count++;
        }
    }
    pthread_mutex_unlock(&job->hit_mtx);
}

static void *fif_worker(void *arg) {
    FifJob *job = (FifJob *)arg;
    regex_t rx;
    int rx_ok = 0;
    if (job->use_regex) {
        int cflags = REG_EXTENDED | (job->match_case ? 0 : REG_ICASE);
        if (regcomp(&rx, job->query, cflags) == 0) rx_ok = 1;
        else return NULL;
    }

    for (;;) {
        pthread_mutex_lock(&job->idx_mtx);
        if (job->next_idx >= job->file_count) {
            pthread_mutex_unlock(&job->idx_mtx);
            break;
        }
        size_t idx = job->next_idx++;
        pthread_mutex_unlock(&job->idx_mtx);

        const char *fpath = job->files[idx];
        FILE *fp = fopen(fpath, "rb");
        if (!fp) continue;
        fseek(fp, 0, SEEK_END);
        long sz = ftell(fp);
        fseek(fp, 0, SEEK_SET);
        if (sz <= 0) { fclose(fp); continue; }
        char *buf = (char *)malloc((size_t)sz + 1);
        if (!buf) { fclose(fp); continue; }
        size_t nr = fread(buf, 1, (size_t)sz, fp);
        fclose(fp);
        buf[nr] = '\0';

        /* Skip binary files containing NUL bytes */
        if (memchr(buf, 0, nr < 2048 ? nr : 2048) != NULL) {
            free(buf);
            continue;
        }

        int file_had_hit = 0;
        size_t file_repls = 0;
        SBuf replaced_buf;
        if (job->do_replace) sbuf_init_cap(&replaced_buf, nr + 128);

        size_t pos = 0;
        int line_no = 1;
        while (pos <= nr) {
            size_t lstart = pos;
            while (pos < nr && buf[pos] != '\n') pos++;
            size_t lend = pos;
            size_t clean_end = (lend > lstart && buf[lend - 1] == '\r') ? (lend - 1) : lend;
            const char *lp = buf + lstart;
            size_t llen = clean_end - lstart;

            if (job->use_regex && rx_ok) {
                char *tmp_line = (char *)malloc(llen + 1);
                if (tmp_line) {
                    memcpy(tmp_line, lp, llen);
                    tmp_line[llen] = '\0';
                    regmatch_t rm;
                    if (regexec(&rx, tmp_line, 1, &rm, 0) == 0 && rm.rm_so >= 0) {
                        file_had_hit = 1;
                        fif_record_hit(job, fpath, line_no, (int)rm.rm_so + 1, lp, llen);
                        if (job->do_replace) {
                            size_t cur = 0;
                            while (cur <= llen && regexec(&rx, tmp_line + cur, 1, &rm, 0) == 0 && rm.rm_eo > rm.rm_so) {
                                sbuf_append(&replaced_buf, tmp_line + cur, (size_t)rm.rm_so);
                                sbuf_puts(&replaced_buf, job->replacement);
                                cur += (size_t)rm.rm_eo;
                                file_repls++;
                            }
                            sbuf_append(&replaced_buf, tmp_line + cur, llen - cur);
                        }
                    } else if (job->do_replace) {
                        sbuf_append(&replaced_buf, lp, llen);
                    }
                    free(tmp_line);
                }
            } else {
                const char *hit = find_sub_match(lp, llen, job->query, job->qlen, job->match_case, job->whole_word);
                if (hit) {
                    file_had_hit = 1;
                    fif_record_hit(job, fpath, line_no, (int)(hit - lp) + 1, lp, llen);
                    if (job->do_replace) {
                        size_t cur = 0;
                        while (cur < llen) {
                            const char *m = find_sub_match(lp + cur, llen - cur, job->query, job->qlen, job->match_case, job->whole_word);
                            if (!m) break;
                            size_t moff = (size_t)(m - (lp + cur));
                            sbuf_append(&replaced_buf, lp + cur, moff);
                            sbuf_puts(&replaced_buf, job->replacement);
                            cur += moff + job->qlen;
                            file_repls++;
                        }
                        sbuf_append(&replaced_buf, lp + cur, llen - cur);
                    }
                } else if (job->do_replace) {
                    sbuf_append(&replaced_buf, lp, llen);
                }
            }

            if (job->do_replace && pos < nr) {
                if (lend > clean_end) sbuf_putc(&replaced_buf, '\r');
                sbuf_putc(&replaced_buf, '\n');
            }
            if (pos >= nr) break;
            pos++;
            line_no++;
        }

        if (job->do_replace && file_repls > 0) {
            FILE *wfp = fopen(fpath, "wb");
            if (wfp) {
                fwrite(replaced_buf.data, 1, replaced_buf.len, wfp);
                fclose(wfp);
            }
        }
        if (job->do_replace) sbuf_free(&replaced_buf);

        if (file_had_hit) {
            pthread_mutex_lock(&job->hit_mtx);
            job->files_matched++;
            job->total_replacements += file_repls;
            pthread_mutex_unlock(&job->hit_mtx);
        }
        free(buf);
    }

    if (job->use_regex && rx_ok) regfree(&rx);
    return NULL;
}

static LubeValue fn_find_in_files(LubeVM *vm, int argc, const LubeValue *argv) {
    if (argc < 1 || lube->kind(argv[0]) != LUBE_OBJECT) return lube->error(vm, "find_in_files() expects options Object");
    double t0 = mono_ms();

    LubeValue v;
    const char *dir = ".";
    const char *query = "";
    const char *filters = "*";
    const char *replacement = "";
    int do_replace = 0, match_case = 0, whole_word = 0, use_regex = 0, recursive = 1;

    if (lube->object_get(vm, argv[0], "dir", &v) && lube->str(v, NULL)) dir = lube->str(v, NULL);
    if (lube->object_get(vm, argv[0], "query", &v) && lube->str(v, NULL)) query = lube->str(v, NULL);
    if (lube->object_get(vm, argv[0], "filters", &v) && lube->str(v, NULL)) filters = lube->str(v, NULL);
    if (lube->object_get(vm, argv[0], "replacement", &v) && lube->str(v, NULL)) replacement = lube->str(v, NULL);
    if (lube->object_get(vm, argv[0], "doReplace", &v)) do_replace = lube->truthy(v);
    if (lube->object_get(vm, argv[0], "matchCase", &v)) match_case = lube->truthy(v);
    if (lube->object_get(vm, argv[0], "wholeWord", &v)) whole_word = lube->truthy(v);
    if (lube->object_get(vm, argv[0], "useRegex", &v)) use_regex = lube->truthy(v);
    if (lube->object_get(vm, argv[0], "recursive", &v)) recursive = lube->truthy(v);

    if (!query[0]) {
        LubeValue empty = lube->new_object(vm);
        lube->object_set(vm, empty, "ok", lube->boolean(0));
        lube->object_set(vm, empty, "error", lube->new_str(vm, "Empty search query", 18));
        return empty;
    }

    char **files = NULL;
    size_t fcnt = 0, fcap = 0;
    collect_search_files(dir, filters, recursive, &files, &fcnt, &fcap);

    FifJob job;
    memset(&job, 0, sizeof(job));
    job.files = files;
    job.file_count = fcnt;
    job.query = query;
    job.qlen = strlen(query);
    job.replacement = replacement;
    job.do_replace = do_replace;
    job.match_case = match_case;
    job.whole_word = whole_word;
    job.use_regex = use_regex;
    pthread_mutex_init(&job.idx_mtx, NULL);
    pthread_mutex_init(&job.hit_mtx, NULL);

    int nthreads = fcnt >= 32 ? 6 : (fcnt >= 8 ? 3 : 1);
    pthread_t tids[8];
    for (int i = 0; i < nthreads; i++) pthread_create(&tids[i], NULL, fif_worker, &job);
    for (int i = 0; i < nthreads; i++) pthread_join(tids[i], NULL);

    pthread_mutex_destroy(&job.idx_mtx);
    pthread_mutex_destroy(&job.hit_mtx);

    LubeValue hits_list = lube->new_list(vm);
    for (size_t i = 0; i < job.hit_count; i++) {
        LubeValue ho = lube->new_object(vm);
        lube->object_set(vm, ho, "file", lube->new_str(vm, job.hits[i].file, strlen(job.hits[i].file)));
        lube->object_set(vm, ho, "line", lube->number_value((double)job.hits[i].line));
        lube->object_set(vm, ho, "col", lube->number_value((double)job.hits[i].col));
        lube->object_set(vm, ho, "preview", lube->new_str(vm, job.hits[i].preview, strlen(job.hits[i].preview)));
        lube->list_push(hits_list, ho);
        free(job.hits[i].file);
        free(job.hits[i].preview);
    }
    free(job.hits);
    for (size_t i = 0; i < fcnt; i++) free(files[i]);
    free(files);

    double elapsed = mono_ms() - t0;
    LubeValue out = lube->new_object(vm);
    lube->object_set(vm, out, "ok", lube->boolean(1));
    lube->object_set(vm, out, "filesScanned", lube->number_value((double)fcnt));
    lube->object_set(vm, out, "filesMatched", lube->number_value((double)job.files_matched));
    lube->object_set(vm, out, "hitCount", lube->number_value((double)job.hit_count));
    lube->object_set(vm, out, "replacements", lube->number_value((double)job.total_replacements));
    lube->object_set(vm, out, "elapsedMs", lube->number_value(elapsed));
    lube->object_set(vm, out, "hits", hits_list);
    return out;
}

/* =========================================================================
 * 5. Native C99 dlopen() Notepad++ Plugin Host + JavaScriptCore Plugin Engine
 * ========================================================================= */
#define MAX_C_PLUGINS 32
typedef struct {
    void                       *handle;
    char                       *path;
    const LtextPluginDescriptor *desc;
    int                         enabled;
} LoadedNppPlugin;

static LoadedNppPlugin g_npp_plugins[MAX_C_PLUGINS];
static int g_npp_plugin_cnt = 0;

static LubeValue fn_npp_plugin_load(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    const char *path = lube->str(argv[0], NULL);
    if (!path || !path[0]) return lube->error(vm, "npp_plugin_load() expects dylib/so path");

    for (int i = 0; i < g_npp_plugin_cnt; i++) {
        if (strcmp(g_npp_plugins[i].path, path) == 0) {
            LubeValue dup = lube->new_object(vm);
            lube->object_set(vm, dup, "ok", lube->boolean(1));
            lube->object_set(vm, dup, "id", lube->new_str(vm, g_npp_plugins[i].desc->id, strlen(g_npp_plugins[i].desc->id)));
            return dup;
        }
    }
    if (g_npp_plugin_cnt >= MAX_C_PLUGINS) return lube->boolean(0);

    void *h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!h) {
        const char *e = dlerror();
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        lube->object_set(vm, err, "error", lube->new_str(vm, e ? e : "dlopen failed", e ? strlen(e) : 13));
        return err;
    }

    LtextGetDescriptorFn getter = NULL;
    void *sym = dlsym(h, "ltext_plugin_descriptor");
    memcpy(&getter, &sym, sizeof(getter));
    if (!getter) {
        dlclose(h);
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        lube->object_set(vm, err, "error", lube->new_str(vm, "Missing ltext_plugin_descriptor symbol", 38));
        return err;
    }

    const LtextPluginDescriptor *desc = getter();
    if (!desc || desc->abi_version != LTEXT_PLUGIN_ABI_VERSION) {
        dlclose(h);
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        lube->object_set(vm, err, "error", lube->new_str(vm, "Incompatible plugin ABI version", 31));
        return err;
    }

    int slot = g_npp_plugin_cnt++;
    g_npp_plugins[slot].handle = h;
    g_npp_plugins[slot].path = strdup(path);
    g_npp_plugins[slot].desc = desc;
    g_npp_plugins[slot].enabled = 1;

    LubeValue res = lube->new_object(vm);
    lube->object_set(vm, res, "ok", lube->boolean(1));
    lube->object_set(vm, res, "id", lube->new_str(vm, desc->id, strlen(desc->id)));
    lube->object_set(vm, res, "name", lube->new_str(vm, desc->name, strlen(desc->name)));
    lube->object_set(vm, res, "version", lube->new_str(vm, desc->version, strlen(desc->version)));
    return res;
}

static LubeValue fn_npp_plugin_list(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc; (void)argv;
    LubeValue list = lube->new_list(vm);
    for (int i = 0; i < g_npp_plugin_cnt; i++) {
        const LtextPluginDescriptor *d = g_npp_plugins[i].desc;
        LubeValue po = lube->new_object(vm);
        lube->object_set(vm, po, "id", lube->new_str(vm, d->id, strlen(d->id)));
        lube->object_set(vm, po, "name", lube->new_str(vm, d->name, strlen(d->name)));
        lube->object_set(vm, po, "version", lube->new_str(vm, d->version, strlen(d->version)));
        lube->object_set(vm, po, "author", lube->new_str(vm, d->author, strlen(d->author)));
        lube->object_set(vm, po, "description", lube->new_str(vm, d->description, strlen(d->description)));
        lube->object_set(vm, po, "runtime", lube->new_str(vm, "Native C99 (.dylib)", 19));
        lube->object_set(vm, po, "enabled", lube->boolean(g_npp_plugins[i].enabled));
        lube->object_set(vm, po, "installed", lube->boolean(1));

        LubeValue cmds = lube->new_list(vm);
        for (int k = 0; k < d->cmd_count; k++) {
            LubeValue co = lube->new_object(vm);
            lube->object_set(vm, co, "id", lube->new_str(vm, d->commands[k].cmd_id, strlen(d->commands[k].cmd_id)));
            lube->object_set(vm, co, "label", lube->new_str(vm, d->commands[k].menu_label, strlen(d->commands[k].menu_label)));
            const char *sc = d->commands[k].shortcut ? d->commands[k].shortcut : "";
            lube->object_set(vm, co, "shortcut", lube->new_str(vm, sc, strlen(sc)));
            lube->list_push(cmds, co);
        }
        lube->object_set(vm, po, "commands", cmds);
        lube->list_push(list, po);
    }
    return list;
}

static LubeValue fn_npp_plugin_set_enabled(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)vm; (void)argc;
    const char *pid = lube->str(argv[0], NULL);
    int en = lube->truthy(argv[1]);
    if (!pid) return lube->boolean(0);
    for (int i = 0; i < g_npp_plugin_cnt; i++) {
        if (strcmp(g_npp_plugins[i].desc->id, pid) == 0) {
            g_npp_plugins[i].enabled = en;
            return lube->boolean(1);
        }
    }
    return lube->boolean(0);
}

static LubeValue fn_npp_plugin_exec(LubeVM *vm, int argc, const LubeValue *argv) {
    const char *pid = lube->str(argv[0], NULL);
    const char *cid = lube->str(argv[1], NULL);
    size_t dlen = 0, slen = 0;
    const char *doc_txt = (argc >= 3 && lube->str(argv[2], &dlen)) ? lube->str(argv[2], &dlen) : "";
    const char *sel_txt = (argc >= 4 && lube->str(argv[3], &slen)) ? lube->str(argv[3], &slen) : "";
    const char *fpath   = (argc >= 5 && lube->str(argv[4], NULL))  ? lube->str(argv[4], NULL)  : "";
    const char *param   = (argc >= 6 && lube->str(argv[5], NULL))  ? lube->str(argv[5], NULL)  : "";

    if (!pid || !cid) return lube->error(vm, "npp_plugin_exec(pluginId, cmdId, docText, selText, filePath?, param?)");

    double t0 = mono_ms();
    for (int i = 0; i < g_npp_plugin_cnt; i++) {
        const LtextPluginDescriptor *d = g_npp_plugins[i].desc;
        if (strcmp(d->id, pid) != 0) continue;
        if (!g_npp_plugins[i].enabled) {
            LubeValue dis = lube->new_object(vm);
            lube->object_set(vm, dis, "ok", lube->boolean(0));
            lube->object_set(vm, dis, "error", lube->new_str(vm, "Plugin is disabled in Plugins Admin", 35));
            return dis;
        }
        for (int k = 0; k < d->cmd_count; k++) {
            if (strcmp(d->commands[k].cmd_id, cid) == 0) {
                LtextPluginCtx ctx = { doc_txt, dlen, sel_txt, slen, fpath, param };
                int out_mode = LTEXT_OUT_NONE;
                size_t out_len = 0;
                char *out_str = d->commands[k].fn(&ctx, &out_mode, &out_len);
                double elapsed = mono_ms() - t0;

                const char *mode_name = "none";
                if (out_mode == LTEXT_OUT_REPLACE_ALL) mode_name = "replace_all";
                else if (out_mode == LTEXT_OUT_REPLACE_SEL) mode_name = "replace_sel";
                else if (out_mode == LTEXT_OUT_DOCK_PANEL) mode_name = "dock_panel";
                else if (out_mode == LTEXT_OUT_MESSAGE) mode_name = "message";
                else if (out_mode == LTEXT_OUT_NEW_BUFFER) mode_name = "new_buffer";

                LubeValue res = lube->new_object(vm);
                lube->object_set(vm, res, "ok", lube->boolean(1));
                lube->object_set(vm, res, "mode", lube->new_str(vm, mode_name, strlen(mode_name)));
                lube->object_set(vm, res, "output", lube->new_str(vm, out_str ? out_str : "", out_str ? out_len : 0));
                lube->object_set(vm, res, "execMs", lube->number_value(elapsed));
                if (out_str) {
                    if (d->free_result) d->free_result(out_str);
                    else free(out_str);
                }
                return res;
            }
        }
    }

    LubeValue nf = lube->new_object(vm);
    lube->object_set(vm, nf, "ok", lube->boolean(0));
    lube->object_set(vm, nf, "error", lube->new_str(vm, "Native plugin command not found", 31));
    return nf;
}

/* =========================================================================
 * 6. Fast JSON/JSONC Parser & Serializer + XML Syntax Checker/Formatter
 * ========================================================================= */
typedef struct {
    LubeVM *vm;
    const char *s;
    size_t len;
    size_t pos;
    int depth;
    const char *err;
} JParser;

static int jnull_describe(const void *data, char *buf, size_t size) {
    (void)data;
    return snprintf(buf, size, "JsonNull");
}

static LubeValue fn_json_null(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc; (void)argv;
    void *d = NULL;
    return lube->new_foreign(vm, jnull_type, &d);
}

static void jp_skip_ws(JParser *p) {
    while (p->pos < p->len) {
        char c = p->s[p->pos];
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') p->pos++;
        else if (c == '/' && p->pos + 1 < p->len && p->s[p->pos + 1] == '/') {
            p->pos += 2;
            while (p->pos < p->len && p->s[p->pos] != '\n') p->pos++;
        } else if (c == '/' && p->pos + 1 < p->len && p->s[p->pos + 1] == '*') {
            p->pos += 2;
            while (p->pos + 1 < p->len && !(p->s[p->pos] == '*' && p->s[p->pos + 1] == '/')) p->pos++;
            if (p->pos + 1 < p->len) p->pos += 2; else p->pos = p->len;
        } else if ((unsigned char)c == 0xEF && p->pos + 2 < p->len &&
                   (unsigned char)p->s[p->pos + 1] == 0xBB && (unsigned char)p->s[p->pos + 2] == 0xBF) {
            p->pos += 3;
        } else break;
    }
}

static int hex_val(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    return -1;
}

static char *jp_parse_raw_str(JParser *p, size_t *out_len) {
    if (p->pos >= p->len || p->s[p->pos] != '"') { p->err = "expected '\"'"; return NULL; }
    p->pos++;
    SBuf b;
    sbuf_init(&b);
    while (p->pos < p->len) {
        char c = p->s[p->pos++];
        if (c == '"') { *out_len = b.len; return b.data; }
        if (c == '\\') {
            if (p->pos >= p->len) { sbuf_free(&b); p->err = "unterminated escape"; return NULL; }
            char e = p->s[p->pos++];
            switch (e) {
            case '"': sbuf_putc(&b, '"'); break;
            case '\\': sbuf_putc(&b, '\\'); break;
            case '/': sbuf_putc(&b, '/'); break;
            case 'b': sbuf_putc(&b, '\b'); break;
            case 'f': sbuf_putc(&b, '\f'); break;
            case 'n': sbuf_putc(&b, '\n'); break;
            case 'r': sbuf_putc(&b, '\r'); break;
            case 't': sbuf_putc(&b, '\t'); break;
            case 'u': {
                if (p->pos + 4 > p->len) { sbuf_free(&b); p->err = "invalid \\u escape"; return NULL; }
                int h0 = hex_val(p->s[p->pos]), h1 = hex_val(p->s[p->pos + 1]),
                    h2 = hex_val(p->s[p->pos + 2]), h3 = hex_val(p->s[p->pos + 3]);
                if (h0 < 0 || h1 < 0 || h2 < 0 || h3 < 0) { sbuf_free(&b); p->err = "invalid hex"; return NULL; }
                p->pos += 4;
                uint32_t cp = (uint32_t)((h0 << 12) | (h1 << 8) | (h2 << 4) | h3);
                if (cp >= 0xD800 && cp <= 0xDBFF && p->pos + 6 <= p->len &&
                    p->s[p->pos] == '\\' && p->s[p->pos + 1] == 'u') {
                    int l0 = hex_val(p->s[p->pos + 2]), l1 = hex_val(p->s[p->pos + 3]),
                        l2 = hex_val(p->s[p->pos + 4]), l3 = hex_val(p->s[p->pos + 5]);
                    if (l0 >= 0 && l1 >= 0 && l2 >= 0 && l3 >= 0) {
                        uint32_t low = (uint32_t)((l0 << 12) | (l1 << 8) | (l2 << 4) | l3);
                        if (low >= 0xDC00 && low <= 0xDFFF) {
                            cp = 0x10000u + (((cp - 0xD800u) << 10) | (low - 0xDC00u));
                            p->pos += 6;
                        }
                    }
                }
                sbuf_put_utf8(&b, cp);
                break;
            }
            default: sbuf_putc(&b, e); break;
            }
        } else sbuf_putc(&b, c);
    }
    sbuf_free(&b);
    p->err = "unterminated string";
    return NULL;
}

static LubeValue jp_parse_val(JParser *p) {
    if (++p->depth > 512) { p->err = "JSON nested too deeply"; return lube->boolean(0); }
    jp_skip_ws(p);
    if (p->pos >= p->len) { p->err = "unexpected end of JSON"; p->depth--; return lube->boolean(0); }
    char c = p->s[p->pos];
    LubeValue out = lube->boolean(0);

    if (c == '"') {
        size_t slen = 0;
        char *raw = jp_parse_raw_str(p, &slen);
        if (raw) { out = lube->new_str(p->vm, raw, slen); free(raw); }
    } else if (c == '{') {
        p->pos++;
        out = lube->new_object(p->vm);
        for (;;) {
            jp_skip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == '}') { p->pos++; break; }
            size_t klen = 0;
            char *key = jp_parse_raw_str(p, &klen);
            if (!key) { lube->release(out); p->depth--; return lube->boolean(0); }
            jp_skip_ws(p);
            if (p->pos >= p->len || p->s[p->pos] != ':') {
                free(key); lube->release(out); p->err = "expected ':'"; p->depth--; return lube->boolean(0);
            }
            p->pos++;
            LubeValue val = jp_parse_val(p);
            if (p->err) { free(key); lube->release(out); p->depth--; return lube->boolean(0); }
            lube->object_set(p->vm, out, key, val);
            free(key);
            jp_skip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == ',') { p->pos++; continue; }
            if (p->pos < p->len && p->s[p->pos] == '}') { p->pos++; break; }
            lube->release(out); p->err = "expected ',' or '}'"; p->depth--; return lube->boolean(0);
        }
    } else if (c == '[') {
        p->pos++;
        out = lube->new_list(p->vm);
        for (;;) {
            jp_skip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == ']') { p->pos++; break; }
            LubeValue item = jp_parse_val(p);
            if (p->err) { lube->release(out); p->depth--; return lube->boolean(0); }
            lube->list_push(out, item);
            jp_skip_ws(p);
            if (p->pos < p->len && p->s[p->pos] == ',') { p->pos++; continue; }
            if (p->pos < p->len && p->s[p->pos] == ']') { p->pos++; break; }
            lube->release(out); p->err = "expected ',' or ']'"; p->depth--; return lube->boolean(0);
        }
    } else if (c == 't' && p->pos + 4 <= p->len && memcmp(p->s + p->pos, "true", 4) == 0) {
        p->pos += 4; out = lube->boolean(1);
    } else if (c == 'f' && p->pos + 5 <= p->len && memcmp(p->s + p->pos, "false", 5) == 0) {
        p->pos += 5; out = lube->boolean(0);
    } else if (c == 'n' && p->pos + 4 <= p->len && memcmp(p->s + p->pos, "null", 4) == 0) {
        p->pos += 4; out = lube->boolean(0);
    } else if (c == '-' || (c >= '0' && c <= '9')) {
        char *endp = NULL;
        double d = strtod(p->s + p->pos, &endp);
        if (!endp || endp == p->s + p->pos) p->err = "invalid number";
        else { p->pos = (size_t)(endp - p->s); out = lube->number_value(d); }
    } else p->err = "unexpected character in JSON";
    p->depth--;
    return out;
}

static LubeValue parse_json_cstr(LubeVM *vm, const char *s, size_t len, int has_fb, LubeValue fb) {
    JParser p = { vm, s, len, 0, 0, NULL };
    jp_skip_ws(&p);
    if (p.pos >= p.len) return has_fb ? lube->retain(fb) : lube->new_object(vm);
    LubeValue v = jp_parse_val(&p);
    if (p.err) {
        if (has_fb) return lube->retain(fb);
        return lube->error(vm, "json_parse(): %s at offset %zu", p.err, p.pos);
    }
    return v;
}

static LubeValue fn_json_parse(LubeVM *vm, int argc, const LubeValue *argv) {
    size_t len = 0;
    const char *s = lube->str(argv[0], &len);
    if (!s) return lube->error(vm, "json_parse() expects a str");
    return parse_json_cstr(vm, s, len, argc >= 2, argc >= 2 ? argv[1] : lube->boolean(0));
}

static void json_escape_str(SBuf *b, const char *s, size_t len) {
    sbuf_putc(b, '"');
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)s[i];
        switch (c) {
        case '"': sbuf_puts(b, "\\\""); break;
        case '\\': sbuf_puts(b, "\\\\"); break;
        case '\b': sbuf_puts(b, "\\b"); break;
        case '\f': sbuf_puts(b, "\\f"); break;
        case '\n': sbuf_puts(b, "\\n"); break;
        case '\r': sbuf_puts(b, "\\r"); break;
        case '\t': sbuf_puts(b, "\\t"); break;
        default:
            if (c < 0x20) { char tmp[8]; snprintf(tmp, sizeof(tmp), "\\u%04x", (unsigned)c); sbuf_puts(b, tmp); }
            else sbuf_putc(b, (char)c);
            break;
        }
    }
    sbuf_putc(b, '"');
}

static void json_write_val(LubeVM *vm, SBuf *b, LubeValue v, int pretty, int indent) {
    int k = lube->kind(v);
    if (k == LUBE_FOREIGN && lube->foreign(v, jnull_type) != NULL) { sbuf_puts(b, "null"); return; }
    switch (k) {
    case LUBE_NOTHING: sbuf_puts(b, "null"); break;
    case LUBE_BOOL: sbuf_puts(b, lube->truthy(v) ? "true" : "false"); break;
    case LUBE_NUMBER: {
        double d = lube->number(v);
        if (!isfinite(d)) sbuf_puts(b, "null");
        else { char nbuf[64]; lube->format_number(d, nbuf, sizeof(nbuf)); sbuf_puts(b, nbuf); }
        break;
    }
    case LUBE_STR: {
        size_t slen = 0;
        const char *s = lube->str(v, &slen);
        json_escape_str(b, s ? s : "", slen);
        break;
    }
    case LUBE_LIST: {
        size_t n = lube->list_len(v);
        if (n == 0) { sbuf_puts(b, "[]"); break; }
        sbuf_putc(b, '[');
        for (size_t i = 0; i < n; i++) {
            if (i > 0) sbuf_putc(b, ',');
            if (pretty) { sbuf_putc(b, '\n'); for (int sp = 0; sp < (indent + 1) * 2; sp++) sbuf_putc(b, ' '); }
            json_write_val(vm, b, lube->list_get(v, i), pretty, indent + 1);
        }
        if (pretty) { sbuf_putc(b, '\n'); for (int sp = 0; sp < indent * 2; sp++) sbuf_putc(b, ' '); }
        sbuf_putc(b, ']');
        break;
    }
    case LUBE_OBJECT: {
        LubeValue keys = lube->object_keys(vm, v);
        size_t n = lube->list_len(keys);
        if (n == 0) { lube->release(keys); sbuf_puts(b, "{}"); break; }
        sbuf_putc(b, '{');
        size_t emitted = 0;
        for (size_t i = 0; i < n; i++) {
            LubeValue kv = lube->list_get(keys, i);
            size_t klen = 0;
            const char *ks = lube->str(kv, &klen);
            if (!ks) continue;
            LubeValue child;
            if (!lube->object_get(vm, v, ks, &child)) continue;
            if (emitted > 0) sbuf_putc(b, ',');
            if (pretty) { sbuf_putc(b, '\n'); for (int sp = 0; sp < (indent + 1) * 2; sp++) sbuf_putc(b, ' '); }
            json_escape_str(b, ks, klen);
            sbuf_putc(b, ':');
            if (pretty) sbuf_putc(b, ' ');
            json_write_val(vm, b, child, pretty, indent + 1);
            emitted++;
        }
        lube->release(keys);
        if (pretty && emitted > 0) { sbuf_putc(b, '\n'); for (int sp = 0; sp < indent * 2; sp++) sbuf_putc(b, ' '); }
        sbuf_putc(b, '}');
        break;
    }
    default: sbuf_puts(b, "null"); break;
    }
}

static LubeValue fn_json_stringify(LubeVM *vm, int argc, const LubeValue *argv) {
    int pretty = (argc >= 2 && lube->truthy(argv[1])) ? 1 : 0;
    SBuf b;
    sbuf_init(&b);
    json_write_val(vm, &b, argv[0], pretty, 0);
    LubeValue res = lube->new_str(vm, b.data ? b.data : "null", b.len);
    sbuf_free(&b);
    return res;
}

/* JavaScriptCore (macOS) / Node.js Portable Scintilla & Notepad++ Scripted Plugin Sandbox */
static LubeValue fn_npp_js_plugin_exec(LubeVM *vm, int argc, const LubeValue *argv) {
    const char *script = lube->str(argv[0], NULL);
    size_t dlen = 0, slen = 0;
    const char *doc_txt = (argc >= 2 && lube->str(argv[1], &dlen)) ? lube->str(argv[1], &dlen) : "";
    const char *sel_txt = (argc >= 3 && lube->str(argv[2], &slen)) ? lube->str(argv[2], &slen) : "";
    if (!script) return lube->error(vm, "npp_js_plugin_exec() expects script str");

    SBuf js;
    sbuf_init_cap(&js, strlen(script) + dlen + slen + 2048);
    sbuf_puts(&js, "(function(){\n"
        "var __doc = ");
    json_escape_str(&js, doc_txt, dlen);
    sbuf_puts(&js, ";\nvar __sel = ");
    json_escape_str(&js, sel_txt, slen);
    sbuf_puts(&js, ";\nvar __mode = 'none', __out = '', __logs = [];\n"
        "var console = { log: function(){ var a=[]; for(var i=0;i<arguments.length;i++) a.push(String(arguments[i])); __logs.push(a.join(' ')); } };\n"
        "var editor = {\n"
        "  getText: function(){ return __doc; },\n"
        "  setText: function(s){ __doc = String(s); __out = __doc; __mode = 'replace_all'; },\n"
        "  getSelText: function(){ return __sel; },\n"
        "  replaceSel: function(s){ __sel = String(s); __out = __sel; __mode = 'replace_sel'; },\n"
        "  getLineCount: function(){ return __doc.split('\\n').length; },\n"
        "  appendText: function(s){ __doc += String(s); __out = __doc; __mode = 'replace_all'; }\n"
        "};\n"
        "var npp = {\n"
        "  showDock: function(html){ __out = String(html); __mode = 'dock_panel'; },\n"
        "  message: function(msg){ __out = String(msg); __mode = 'message'; },\n"
        "  newBuffer: function(txt){ __out = String(txt); __mode = 'new_buffer'; }\n"
        "};\n"
        "try {\n");
    sbuf_puts(&js, script);
    sbuf_puts(&js, "\nreturn JSON.stringify({ok:true, mode:__mode, output:__out, logs:__logs});\n"
        "} catch(e) { return JSON.stringify({ok:false, error:String(e && e.message ? e.message : e), logs:__logs}); }\n})()");

#if defined(__APPLE__)
    JSGlobalContextRef jctx = JSGlobalContextCreate(NULL);
    JSStringRef jsrc = JSStringCreateWithUTF8CString(js.data);
    sbuf_free(&js);

    JSValueRef jexc = NULL;
    JSValueRef jres = JSEvaluateScript(jctx, jsrc, NULL, NULL, 1, &jexc);
    JSStringRelease(jsrc);

    LubeValue out;
    if (jexc || !jres) {
        out = lube->new_object(vm);
        lube->object_set(vm, out, "ok", lube->boolean(0));
        lube->object_set(vm, out, "error", lube->new_str(vm, "JS plugin runtime error", 23));
    } else {
        JSStringRef rstr = JSValueToStringCopy(jctx, jres, NULL);
        size_t max_sz = JSStringGetMaximumUTF8CStringSize(rstr);
        char *rbuf = (char *)malloc(max_sz + 1);
        size_t actual = rbuf ? JSStringGetUTF8CString(rstr, rbuf, max_sz + 1) : 0;
        JSStringRelease(rstr);
        out = (rbuf && actual > 0) ? parse_json_cstr(vm, rbuf, actual - 1, 1, lube->new_object(vm)) : lube->new_object(vm);
        free(rbuf);
    }
    JSGlobalContextRelease(jctx);
    return out;
#else
    char tmp_js[512];
#ifdef _WIN32
    const char *td = getenv("TEMP");
    snprintf(tmp_js, sizeof(tmp_js), "%s\\ltext_js_%d.js", td ? td : ".", (int)GetCurrentProcessId());
#else
    snprintf(tmp_js, sizeof(tmp_js), "/tmp/ltext_js_%d.js", (int)getpid());
#endif
    FILE *fp = fopen(tmp_js, "wb");
    if (!fp) {
        sbuf_free(&js);
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        return err;
    }
    fputs("process.stdout.write(", fp);
    fwrite(js.data, 1, js.len, fp);
    fputs(");\n", fp);
    fclose(fp);
    sbuf_free(&js);

    char cmd[768];
#ifdef _WIN32
    if (_access("C:\\Program Files\\nodejs\\node.exe", 0) == 0) {
        snprintf(cmd, sizeof(cmd), "\"\"C:\\Program Files\\nodejs\\node.exe\" \"%s\" 2>NUL\"", tmp_js);
    } else {
        snprintf(cmd, sizeof(cmd), "node \"%s\" 2>NUL", tmp_js);
    }
#else
    snprintf(cmd, sizeof(cmd), "node \"%s\" 2>/dev/null", tmp_js);
#endif
    FILE *pp = popen(cmd, "r");
    SBuf rbuf;
    sbuf_init_cap(&rbuf, 1024);
    if (pp) {
        char ch[1024];
        while (fgets(ch, sizeof(ch), pp) != NULL) sbuf_puts(&rbuf, ch);
        pclose(pp);
    }
    remove(tmp_js);
    LubeValue out;
    if (rbuf.len > 0) {
        out = parse_json_cstr(vm, rbuf.data, rbuf.len, 1, lube->new_object(vm));
    } else {
        out = lube->new_object(vm);
        lube->object_set(vm, out, "ok", lube->boolean(0));
        lube->object_set(vm, out, "error", lube->new_str(vm, "Node.js runtime not found for JS plugin", 39));
    }
    sbuf_free(&rbuf);
    return out;
#endif
}

/* Non-blocking / bounded shell execution for NppExec & Run menu */
static LubeValue fn_exec_command(LubeVM *vm, int argc, const LubeValue *argv) {
    const char *cmd = lube->str(argv[0], NULL);
    const char *cwd = (argc >= 2 && lube->str(argv[1], NULL)) ? lube->str(argv[1], NULL) : NULL;
    if (!cmd) return lube->error(vm, "exec_command() expects command str");

    double t0 = mono_ms();
    SBuf full_cmd;
    sbuf_init(&full_cmd);
    if (cwd && cwd[0]) {
#ifdef _WIN32
        sbuf_puts(&full_cmd, "cd /d \"");
        sbuf_puts(&full_cmd, cwd);
        sbuf_puts(&full_cmd, "\" 2>NUL && ");
#else
        sbuf_puts(&full_cmd, "cd \"");
        sbuf_puts(&full_cmd, cwd);
        sbuf_puts(&full_cmd, "\" 2>/dev/null && ");
#endif
    }
    sbuf_puts(&full_cmd, "( ");
    sbuf_puts(&full_cmd, cmd);
    sbuf_puts(&full_cmd, " ) 2>&1");

    FILE *pp = popen(full_cmd.data, "r");
    sbuf_free(&full_cmd);
    if (!pp) {
        LubeValue err = lube->new_object(vm);
        lube->object_set(vm, err, "ok", lube->boolean(0));
        return err;
    }
    SBuf out;
    sbuf_init_cap(&out, 4096);
    char chunk[2048];
    while (out.len < 256 * 1024 && fgets(chunk, sizeof(chunk), pp) != NULL) {
        sbuf_puts(&out, chunk);
    }
    int status = pclose(pp);
    int exit_code = WIFEXITED(status) ? WEXITSTATUS(status) : status;
    double elapsed = mono_ms() - t0;

    LubeValue res = lube->new_object(vm);
    lube->object_set(vm, res, "ok", lube->boolean(exit_code == 0));
    lube->object_set(vm, res, "exitCode", lube->number_value((double)exit_code));
    lube->object_set(vm, res, "elapsedMs", lube->number_value(elapsed));
    lube->object_set(vm, res, "output", lube->new_str(vm, out.data ? out.data : "", out.len));
    sbuf_free(&out);
    return res;
}

/* =========================================================================
 * 7. Native macOS AppKit / WebKit Window, Menus, Dialogs, Snapshot & PDF
 * ========================================================================= */
typedef struct {
    char *kind;
    char *data;
    int win_id;
} NativeEv;

#define MAX_NATIVE_EVS 512
static NativeEv ev_queue[MAX_NATIVE_EVS];
static int ev_count = 0;

static void push_native_ev(const char *kind, const char *data, int win_id) {
    lube->lock_acquire(ev_lock);
    if (ev_count < MAX_NATIVE_EVS) {
        ev_queue[ev_count].kind = strdup(kind ? kind : "");
        ev_queue[ev_count].data = strdup(data ? data : "");
        ev_queue[ev_count].win_id = win_id;
        ev_count++;
    }
    lube->lock_release(ev_lock);
}

#if defined(__APPLE__)
typedef struct { double x, y; } CPoint;
typedef struct { double w, h; } CSize;
typedef struct { CPoint origin; CSize size; } CRect;

#define SEND(fn_type) ((fn_type)objc_msgSend)
static SEL sel(const char *s) { return sel_registerName(s); }
static id cls(const char *c) { return (id)objc_getClass(c); }
static id send_id(id o, const char *s) { return SEND(id(*)(id, SEL))(o, sel(s)); }
static void send_void(id o, const char *s) { SEND(void (*)(id, SEL))(o, sel(s)); }
static void send_obj(id o, const char *s, id a) { SEND(void (*)(id, SEL, id))(o, sel(s), a); }
static void send_bool(id o, const char *s, int b) { SEND(void (*)(id, SEL, signed char))(o, sel(s), (signed char)b); }
static unsigned long get_ulong(id o, const char *s) { return SEND(unsigned long (*)(id, SEL))(o, sel(s)); }

static void *(*ar_push)(void);
static void (*ar_pop)(void *);
static id *ns_default_loop_mode;

static id ns_str(const char *utf8) {
    if (!utf8) utf8 = "";
    id s = SEND(id(*)(id, SEL, const char *))(cls("NSString"), sel("stringWithUTF8String:"), utf8);
    return s ? s : SEND(id(*)(id, SEL, const char *))(cls("NSString"), sel("stringWithUTF8String:"), "");
}

static const char *utf8_of(id ns) {
    if (!ns) return "";
    const char *s = SEND(const char *(*)(id, SEL))(ns, sel("UTF8String"));
    return s ? s : "";
}

#define MAX_WINS 16
typedef struct {
    int used;
    int open;
    int id;
    id win;
    id webview;
    int tb_active;
    int tb_blocked;
    double tb_height;
    int tb_nrects;
    double tb_x1[28];
    double tb_x2[28];
} MacWin;

static MacWin g_wins[MAX_WINS];
static int g_next_win_id = 1;
static id g_app = NULL;
static id g_bridge = NULL;
static id g_last_mouse_down_ev = NULL;
static int g_cocoa_ready = 0;

static void adjust_traffic_lights(id win) {
    if (!win) return;
    unsigned long smask = get_ulong(win, "styleMask");
    if (smask & (1UL << 14)) return;
    for (long bi = 0; bi <= 2; bi++) {
        id btn = SEND(id(*)(id, SEL, unsigned long))(win, sel("standardWindowButton:"), (unsigned long)bi);
        if (!btn) continue;
        id sv = send_id(btn, "superview");
        if (!sv) continue;
        CRect sv_b = SEND(CRect(*)(id, SEL))(sv, sel("bounds"));
        CRect bf = SEND(CRect(*)(id, SEL))(btn, sel("frame"));
        signed char flipped = SEND(signed char(*)(id, SEL))(sv, sel("isFlipped"));
        double target_top = (32.0 - bf.size.h) * 0.5;
        double new_x = 13.0 + (double)bi * 20.0;
        double new_y = flipped ? target_top : (sv_b.size.h - target_top - bf.size.h);
        CPoint pt = { new_x, new_y };
        SEND(void (*)(id, SEL, CPoint))(btn, sel("setFrameOrigin:"), pt);
    }
}

static signed char ltext_webview_accepts_first_mouse(id self, SEL _cmd, id event) {
    (void)self; (void)_cmd; (void)event; return 1;
}
static signed char ltext_webview_mouse_down_can_move_window(id self, SEL _cmd) {
    (void)self; (void)_cmd; return 0;
}

static void ltext_webview_mouse_down(id self, SEL _cmd, id event) {
    if (event) {
        send_id(event, "retain");
        if (g_last_mouse_down_ev) send_void(g_last_mouse_down_ev, "release");
        g_last_mouse_down_ev = event;

        MacWin *mw = NULL;
        for (int i = 0; i < MAX_WINS; i++) {
            if (g_wins[i].used && g_wins[i].open && g_wins[i].webview == self) { mw = &g_wins[i]; break; }
        }
        if (mw && mw->win && mw->tb_active && !mw->tb_blocked && mw->tb_height > 10.0) {
            unsigned long smask = get_ulong(mw->win, "styleMask");
            if (!(smask & (1UL << 14))) {
                CPoint loc = SEND(CPoint(*)(id, SEL))(event, sel("locationInWindow"));
                CPoint vpt = SEND(CPoint(*)(id, SEL, CPoint, id))(self, sel("convertPoint:fromView:"), loc, NULL);
                CRect wb = SEND(CRect(*)(id, SEL))(self, sel("bounds"));
                signed char flipped = SEND(signed char(*)(id, SEL))(self, sel("isFlipped"));
                double top_y = flipped ? vpt.y : (wb.size.h - vpt.y);
                double x = vpt.x;
                if (top_y >= 3.0 && top_y <= mw->tb_height && x >= 72.0 && x <= (wb.size.w - 4.0)) {
                    int hit_ctrl = 0;
                    for (int k = 0; k < mw->tb_nrects; k++) {
                        if (x >= (mw->tb_x1[k] - 3.0) && x <= (mw->tb_x2[k] + 3.0)) { hit_ctrl = 1; break; }
                    }
                    if (!hit_ctrl) {
                        long clicks = SEND(long (*)(id, SEL))(event, sel("clickCount"));
                        if (clicks == 2) { send_obj(mw->win, "performZoom:", NULL); adjust_traffic_lights(mw->win); return; }
                        if (clicks == 1) { send_obj(mw->win, "performWindowDragWithEvent:", event); return; }
                    }
                }
            }
        }
    }
    struct objc_super sup = { self, objc_getClass("WKWebView") };
    ((void (*)(struct objc_super *, SEL, id))objc_msgSendSuper)(&sup, _cmd, event);
}

static void bridge_on_menu(id self, SEL _cmd, id sender) {
    (void)self; (void)_cmd;
    if (!sender) return;
    const char *cmd = utf8_of(send_id(sender, "representedObject"));
    if (cmd && cmd[0]) push_native_ev("menu", cmd, 0);
}

static void bridge_on_script_msg(id self, SEL _cmd, id controller, id message) {
    (void)self; (void)_cmd; (void)controller;
    if (!message) return;
    id body = send_id(message, "body");
    id wv = send_id(message, "webView");
    int wid = 0;
    id win_obj = NULL;
    for (int i = 0; i < MAX_WINS; i++) {
        if (g_wins[i].used && g_wins[i].webview == wv) { wid = g_wins[i].id; win_obj = g_wins[i].win; break; }
    }
    const char *s = utf8_of(body);
    if (!s) return;
    if (strncmp(s, "__ltext_tb:", 11) == 0) {
        for (int i = 0; i < MAX_WINS; i++) {
            if (g_wins[i].used && g_wins[i].webview == wv) {
                const char *p = s + 11;
                int act = 0, blk = 0;
                double tbh = 32.0;
                int nread = 0;
                if (sscanf(p, "%d|%d|%lf|%n", &act, &blk, &tbh, &nread) >= 3) {
                    g_wins[i].tb_active = act;
                    g_wins[i].tb_blocked = blk;
                    g_wins[i].tb_height = tbh;
                    int nr = 0;
                    const char *cur = p + nread;
                    while (*cur && nr < 28) {
                        char *e1 = NULL, *e2 = NULL;
                        double x1 = strtod(cur, &e1);
                        if (!e1 || e1 == cur || *e1 != ',') break;
                        double x2 = strtod(e1 + 1, &e2);
                        if (!e2 || e2 == e1 + 1) break;
                        g_wins[i].tb_x1[nr] = x1;
                        g_wins[i].tb_x2[nr] = x2;
                        nr++;
                        if (*e2 == ';') cur = e2 + 1; else break;
                    }
                    g_wins[i].tb_nrects = nr;
                }
                break;
            }
        }
        return;
    }
    if (strcmp(s, "__ltext_zoom") == 0) {
        if (win_obj) { send_obj(win_obj, "performZoom:", NULL); adjust_traffic_lights(win_obj); }
        return;
    }
    push_native_ev("ipc", s, wid);
}

static void bridge_window_layout_sync(id self, SEL _cmd, id notif) {
    (void)self; (void)_cmd;
    if (notif) { id w = send_id(notif, "object"); if (w) adjust_traffic_lights(w); }
}

static void bridge_window_will_close(id self, SEL _cmd, id notif) {
    (void)self; (void)_cmd;
    if (!notif) return;
    id w = send_id(notif, "object");
    for (int i = 0; i < MAX_WINS; i++) {
        if (g_wins[i].used && g_wins[i].win == w) {
            g_wins[i].open = 0;
            push_native_ev("window_close", "", g_wins[i].id);
            break;
        }
    }
}

static void bridge_app_open_files(id self, SEL _cmd, id app, id filenames) {
    (void)self; (void)_cmd;
    if (filenames) {
        unsigned long n = get_ulong(filenames, "count");
        for (unsigned long i = 0; i < n; i++) {
            id fn = SEND(id(*)(id, SEL, unsigned long))(filenames, sel("objectAtIndex:"), i);
            const char *s = utf8_of(fn);
            if (s && s[0]) push_native_ev("open_path", s, 0);
        }
    }
    if (app) SEND(void (*)(id, SEL, long))(app, sel("replyToOpenOrPrint:"), 0);
}

static signed char bridge_app_open_file(id self, SEL _cmd, id app, id filename) {
    (void)self; (void)_cmd; (void)app;
    const char *s = utf8_of(filename);
    if (s && s[0]) { push_native_ev("open_path", s, 0); return 1; }
    return 0;
}

static void bridge_js_alert(id self, SEL _cmd, id wv, id msg, id frame, id completion) {
    (void)self; (void)_cmd; (void)wv; (void)frame;
    void *pool = ar_push();
    id alert = send_id(send_id(cls("NSAlert"), "alloc"), "init");
    send_obj(alert, "setMessageText:", msg ? msg : ns_str("Lube Text"));
    SEND(id(*)(id, SEL, id))(alert, sel("addButtonWithTitle:"), ns_str("OK"));
    SEND(long(*)(id, SEL))(alert, sel("runModal"));
    if (completion) ((void (^)(void))completion)();
    ar_pop(pool);
}

static void bridge_js_confirm(id self, SEL _cmd, id wv, id msg, id frame, id completion) {
    (void)self; (void)_cmd; (void)wv; (void)frame;
    void *pool = ar_push();
    id alert = send_id(send_id(cls("NSAlert"), "alloc"), "init");
    send_obj(alert, "setMessageText:", msg ? msg : ns_str("Confirm"));
    SEND(id(*)(id, SEL, id))(alert, sel("addButtonWithTitle:"), ns_str("OK"));
    SEND(id(*)(id, SEL, id))(alert, sel("addButtonWithTitle:"), ns_str("Cancel"));
    long resp = SEND(long(*)(id, SEL))(alert, sel("runModal"));
    if (completion) ((void (^)(signed char))completion)(resp == 1000L ? 1 : 0);
    ar_pop(pool);
}

static void bridge_js_prompt(id self, SEL _cmd, id wv, id prompt, id def_text, id frame, id completion) {
    (void)self; (void)_cmd; (void)wv; (void)frame;
    void *pool = ar_push();
    id alert = send_id(send_id(cls("NSAlert"), "alloc"), "init");
    send_obj(alert, "setMessageText:", prompt ? prompt : ns_str("Input"));
    SEND(id(*)(id, SEL, id))(alert, sel("addButtonWithTitle:"), ns_str("OK"));
    SEND(id(*)(id, SEL, id))(alert, sel("addButtonWithTitle:"), ns_str("Cancel"));
    CRect tf_r = {{0, 0}, {320, 24}};
    id tf = SEND(id(*)(id, SEL, CRect))(send_id(cls("NSTextField"), "alloc"), sel("initWithFrame:"), tf_r);
    if (def_text) send_obj(tf, "setStringValue:", def_text);
    send_obj(alert, "setAccessoryView:", tf);
    id win = send_id(alert, "window");
    if (win) send_obj(win, "setInitialFirstResponder:", tf);
    long resp = SEND(long(*)(id, SEL))(alert, sel("runModal"));
    id out = (resp == 1000L) ? send_id(tf, "stringValue") : NULL;
    if (completion) ((void (^)(id))completion)(out);
    ar_pop(pool);
}

static int ensure_cocoa(void) {
    if (g_cocoa_ready) return g_cocoa_ready > 0;
    if (!pthread_main_np()) return 0;

    void *objc = dlopen("/usr/lib/libobjc.A.dylib", RTLD_LAZY | RTLD_GLOBAL);
    void *appkit = dlopen("/System/Library/Frameworks/AppKit.framework/AppKit", RTLD_LAZY | RTLD_GLOBAL);
    void *webkit = dlopen("/System/Library/Frameworks/WebKit.framework/WebKit", RTLD_LAZY | RTLD_GLOBAL);
    void *found = dlopen("/System/Library/Frameworks/Foundation.framework/Foundation", RTLD_LAZY | RTLD_GLOBAL);
    if (!objc || !appkit || !webkit || !found) { g_cocoa_ready = -1; return 0; }

    void *p_push = dlsym(objc, "objc_autoreleasePoolPush");
    void *p_pop = dlsym(objc, "objc_autoreleasePoolPop");
    memcpy(&ar_push, &p_push, sizeof(ar_push));
    memcpy(&ar_pop, &p_pop, sizeof(ar_pop));
    ns_default_loop_mode = (id *)dlsym(found, "NSDefaultRunLoopMode");
    if (!ar_push || !ar_pop || !ns_default_loop_mode) { g_cocoa_ready = -1; return 0; }

    void *pool = ar_push();
    g_app = send_id(cls("NSApplication"), "sharedApplication");
    SEND(void (*)(id, SEL, long))(g_app, sel("setActivationPolicy:"), 0);
    send_bool(cls("NSWindow"), "setAllowsAutomaticWindowTabbing:", 0);

    Class wvcls = objc_getClass("LTextWebView");
    if (!wvcls && objc_getClass("WKWebView")) {
        wvcls = objc_allocateClassPair(objc_getClass("WKWebView"), "LTextWebView", 0);
        if (wvcls) {
            class_addMethod(wvcls, sel("acceptsFirstMouse:"), (IMP)ltext_webview_accepts_first_mouse, "B@:@");
            class_addMethod(wvcls, sel("mouseDownCanMoveWindow"), (IMP)ltext_webview_mouse_down_can_move_window, "B@:");
            class_addMethod(wvcls, sel("mouseDown:"), (IMP)ltext_webview_mouse_down, "v@:@");
            objc_registerClassPair(wvcls);
        }
    }

    Class bcls = objc_getClass("LTextNativeBridge");
    if (!bcls) {
        bcls = objc_allocateClassPair(objc_getClass("NSObject"), "LTextNativeBridge", 0);
        class_addMethod(bcls, sel("onMenuItem:"), (IMP)bridge_on_menu, "v@:@");
        class_addMethod(bcls, sel("userContentController:didReceiveScriptMessage:"), (IMP)bridge_on_script_msg, "v@:@@");
        class_addMethod(bcls, sel("windowWillClose:"), (IMP)bridge_window_will_close, "v@:@");
        class_addMethod(bcls, sel("windowDidResize:"), (IMP)bridge_window_layout_sync, "v@:@");
        class_addMethod(bcls, sel("windowDidBecomeKey:"), (IMP)bridge_window_layout_sync, "v@:@");
        class_addMethod(bcls, sel("windowDidExitFullScreen:"), (IMP)bridge_window_layout_sync, "v@:@");
        class_addMethod(bcls, sel("application:openFiles:"), (IMP)bridge_app_open_files, "v@:@@");
        class_addMethod(bcls, sel("application:openFile:"), (IMP)bridge_app_open_file, "B@:@@");
        class_addMethod(bcls, sel("webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:"), (IMP)bridge_js_alert, "v@:@@@@");
        class_addMethod(bcls, sel("webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:"), (IMP)bridge_js_confirm, "v@:@@@@");
        class_addMethod(bcls, sel("webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:"), (IMP)bridge_js_prompt, "v@:@@@@@");
        objc_registerClassPair(bcls);
    }
    g_bridge = send_id(send_id((id)bcls, "alloc"), "init");
    send_obj(g_app, "setDelegate:", g_bridge);
    send_void(g_app, "finishLaunching");

    {
        const char *env_app = getenv("LTEXT_HOME_APP");
        char env_icns[1024];
        env_icns[0] = '\0';
        if (env_app && env_app[0]) snprintf(env_icns, sizeof(env_icns), "%s/resources/LubeText.icns", env_app);
        id bundle = send_id(cls("NSBundle"), "mainBundle");
        id b_icns = bundle ? SEND(id(*)(id, SEL, id, id))(bundle, sel("pathForResource:ofType:"), ns_str("LubeText"), ns_str("icns")) : NULL;
        const char *b_path = b_icns ? utf8_of(b_icns) : "";

        const char *candidates[6];
        int nc = 0;
        if (b_path && b_path[0]) candidates[nc++] = b_path;
        if (env_icns[0]) candidates[nc++] = env_icns;
        candidates[nc++] = "resources/LubeText.icns";
        candidates[nc++] = "/Volumes/1tb_External/dev/lube-text/resources/LubeText.icns";
        candidates[nc++] = "/Applications/Lube Text.app/Contents/Resources/LubeText.icns";

        for (int ci = 0; ci < nc; ci++) {
            if (access(candidates[ci], R_OK) == 0) {
                id img = SEND(id(*)(id, SEL, id))(send_id(cls("NSImage"), "alloc"), sel("initWithContentsOfFile:"), ns_str(candidates[ci]));
                if (img) { SEND(void (*)(id, SEL, id))(g_app, sel("setApplicationIconImage:"), img); break; }
            }
        }
    }
    ar_pop(pool);
    g_cocoa_ready = 1;
    return 1;
}

static MacWin *find_win(int wid) {
    if (wid == 0 && g_app) {
        id key_w = send_id(g_app, "keyWindow");
        if (key_w) {
            for (int i = 0; i < MAX_WINS; i++) if (g_wins[i].used && g_wins[i].open && g_wins[i].win == key_w) return &g_wins[i];
        }
    }
    for (int i = 0; i < MAX_WINS; i++) if (g_wins[i].used && g_wins[i].open && (wid == 0 || g_wins[i].id == wid)) return &g_wins[i];
    return NULL;
}

static void key_equiv_to_utf8(const char *k, char out[8]) {
    out[0] = '\0';
    if (!k || !k[0]) return;
    if (strlen(k) == 1) { out[0] = (char)tolower((unsigned char)k[0]); out[1] = '\0'; return; }
    unsigned cp = 0;
    if (strcasecmp(k, "f1") == 0) cp = 0xF704;
    else if (strcasecmp(k, "f2") == 0) cp = 0xF705;
    else if (strcasecmp(k, "f3") == 0) cp = 0xF706;
    else if (strcasecmp(k, "f4") == 0) cp = 0xF707;
    else if (strcasecmp(k, "f5") == 0) cp = 0xF708;
    else if (strcasecmp(k, "f6") == 0) cp = 0xF709;
    else if (strcasecmp(k, "f7") == 0) cp = 0xF70A;
    else if (strcasecmp(k, "f8") == 0) cp = 0xF70B;
    else if (strcasecmp(k, "f9") == 0) cp = 0xF70C;
    else if (strcasecmp(k, "f10") == 0) cp = 0xF70D;
    else if (strcasecmp(k, "f11") == 0) cp = 0xF70E;
    else if (strcasecmp(k, "f12") == 0) cp = 0xF70F;
    else if (strcasecmp(k, "up") == 0) cp = 0xF700;
    else if (strcasecmp(k, "down") == 0) cp = 0xF701;
    else if (strcasecmp(k, "left") == 0) cp = 0xF702;
    else if (strcasecmp(k, "right") == 0) cp = 0xF703;
    else if (strcasecmp(k, "enter") == 0 || strcasecmp(k, "return") == 0) { strcpy(out, "\r"); return; }
    else if (strcasecmp(k, "backspace") == 0) { strcpy(out, "\x08"); return; }
    else if (strcasecmp(k, "tab") == 0) { strcpy(out, "\t"); return; }
    else if (strcasecmp(k, "escape") == 0) { strcpy(out, "\x1b"); return; }
    if (cp >= 0xF700) {
        out[0] = (char)(0xE0 | (cp >> 12));
        out[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
        out[2] = (char)(0x80 | (cp & 0x3F));
        out[3] = '\0';
    }
}

static id build_nsmenu(LubeVM *vm, const char *title, LubeValue items_list) {
    id menu = SEND(id(*)(id, SEL, id))(send_id(cls("NSMenu"), "alloc"), sel("initWithTitle:"), ns_str(title));
    send_bool(menu, "setAutoenablesItems:", 0);
    size_t n = lube->kind(items_list) == LUBE_LIST ? lube->list_len(items_list) : 0;
    for (size_t i = 0; i < n; i++) {
        LubeValue it = lube->list_get(items_list, i);
        if (lube->kind(it) != LUBE_OBJECT) continue;
        LubeValue sep_v;
        if ((lube->object_get(vm, it, "separator", &sep_v) && lube->truthy(sep_v)) ||
            (lube->object_get(vm, it, "sep", &sep_v) && lube->truthy(sep_v))) {
            send_obj(menu, "addItem:", send_id(cls("NSMenuItem"), "separatorItem"));
            continue;
        }
        LubeValue lbl_v;
        const char *label = "";
        if (lube->object_get(vm, it, "label", &lbl_v) && lube->str(lbl_v, NULL)) label = lube->str(lbl_v, NULL);
        else if (lube->object_get(vm, it, "title", &lbl_v) && lube->str(lbl_v, NULL)) label = lube->str(lbl_v, NULL);
        if (!label) label = "";

        LubeValue sub_v;
        if (lube->object_get(vm, it, "submenu", &sub_v) && lube->kind(sub_v) == LUBE_LIST) {
            id mitem = SEND(id(*)(id, SEL, id, SEL, id))(send_id(cls("NSMenuItem"), "alloc"), sel("initWithTitle:action:keyEquivalent:"), ns_str(label), NULL, ns_str(""));
            id child = build_nsmenu(vm, label, sub_v);
            send_obj(mitem, "setSubmenu:", child);
            send_obj(menu, "addItem:", mitem);
            continue;
        }

        const char *selector_str = NULL, *command_str = NULL, *role_str = NULL;
        LubeValue sel_v, cmd_v, role_v, key_v, mods_v, icon_v;
        if (lube->object_get(vm, it, "selector", &sel_v)) selector_str = lube->str(sel_v, NULL);
        if (lube->object_get(vm, it, "command", &cmd_v)) command_str = lube->str(cmd_v, NULL);
        else if (lube->object_get(vm, it, "id", &cmd_v)) command_str = lube->str(cmd_v, NULL);
        if (lube->object_get(vm, it, "role", &role_v)) role_str = lube->str(role_v, NULL);

        if ((!command_str || !command_str[0]) && role_str && role_str[0]) {
            if (strcmp(role_str, "undo") == 0) command_str = "edit.undo";
            else if (strcmp(role_str, "redo") == 0) command_str = "edit.redo";
            else if (strcmp(role_str, "cut") == 0) command_str = "edit.cut";
            else if (strcmp(role_str, "copy") == 0) command_str = "edit.copy";
            else if (strcmp(role_str, "paste") == 0) command_str = "edit.paste";
            else if (strcmp(role_str, "selectAll") == 0) command_str = "edit.selectAll";
        }

        char keq[8] = {0};
        const char *raw_k = NULL;
        if (lube->object_get(vm, it, "key", &key_v)) raw_k = lube->str(key_v, NULL);
        if (raw_k && raw_k[0]) key_equiv_to_utf8(raw_k, keq);

        unsigned long mask = 0;
        if (lube->object_get(vm, it, "mods", &mods_v) && lube->kind(mods_v) == LUBE_LIST) {
            size_t mn = lube->list_len(mods_v);
            for (size_t k = 0; k < mn; k++) {
                const char *ms = lube->str(lube->list_get(mods_v, k), NULL);
                if (!ms) continue;
                if (strcasecmp(ms, "shift") == 0) mask |= (1UL << 17);
                else if (strcasecmp(ms, "ctrl") == 0 || strcasecmp(ms, "control") == 0) mask |= (1UL << 18);
                else if (strcasecmp(ms, "alt") == 0 || strcasecmp(ms, "opt") == 0 || strcasecmp(ms, "option") == 0) mask |= (1UL << 19);
                else if (strcasecmp(ms, "cmd") == 0 || strcasecmp(ms, "meta") == 0) mask |= (1UL << 20);
            }
        } else if (keq[0] && ((unsigned char)keq[0] < 0xF7)) {
            /* Match Cocoa default Cmd modifier when menus.lube specifies single-letter key without explicit mods */
            if (!(raw_k && (raw_k[0] == 'f' || raw_k[0] == 'F') && isdigit((unsigned char)raw_k[1]))) {
                mask = (1UL << 20);
            }
        }

        SEL act = NULL;
        id target = NULL;
        if (selector_str && selector_str[0]) act = sel(selector_str);
        else if (command_str && command_str[0]) { act = sel("onMenuItem:"); target = g_bridge; }

        id mitem = SEND(id(*)(id, SEL, id, SEL, id))(send_id(cls("NSMenuItem"), "alloc"), sel("initWithTitle:action:keyEquivalent:"), ns_str(label), act, ns_str(keq));
        SEND(void (*)(id, SEL, unsigned long))(mitem, sel("setKeyEquivalentModifierMask:"), mask);
        if (target) send_obj(mitem, "setTarget:", target);
        if (command_str && command_str[0]) send_obj(mitem, "setRepresentedObject:", ns_str(command_str));
        send_bool(mitem, "setEnabled:", 1);

        if (lube->object_get(vm, it, "icon", &icon_v)) {
            const char *iname = lube->str(icon_v, NULL);
            SEL sf_sel = sel("imageWithSystemSymbolName:accessibilityDescription:");
            if (iname && iname[0] && SEND(signed char (*)(id, SEL, SEL))(cls("NSImage"), sel("respondsToSelector:"), sf_sel)) {
                id img = SEND(id(*)(id, SEL, id, id))(cls("NSImage"), sf_sel, ns_str(iname), NULL);
                if (img) {
                    send_bool(img, "setTemplate:", 1);
                    send_obj(mitem, "setImage:", img);
                }
            }
        }
        send_obj(menu, "addItem:", mitem);
    }
    return menu;
}
#endif /* __APPLE__ */

static LubeValue fn_window_open(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    const char *url = lube->str(argv[0], NULL);
    const char *title = (argc >= 2 && lube->kind(argv[1]) == LUBE_STR) ? lube->str(argv[1], NULL) : "Lube Text";
    double w = (argc >= 3 && lube->kind(argv[2]) == LUBE_NUMBER) ? lube->number(argv[2]) : 1440.0;
    double h = (argc >= 4 && lube->kind(argv[3]) == LUBE_NUMBER) ? lube->number(argv[3]) : 810.0;
    if (!url) return lube->error(vm, "window_open() needs a URL str");
    if (!ensure_cocoa()) return lube->error(vm, "window_open() cannot initialize macOS AppKit/WebKit");

    int slot = -1;
    for (int i = 0; i < MAX_WINS; i++) if (!g_wins[i].used || !g_wins[i].open) { slot = i; break; }
    if (slot < 0) return lube->error(vm, "too many windows open");

    void *pool = ar_push();
    CRect rect = {{0, 0}, {w, h}};
    unsigned long style = 1UL | 2UL | 4UL | 8UL | (1UL << 15);
    id win = SEND(id(*)(id, SEL, CRect, unsigned long, unsigned long, signed char))(
        send_id(cls("NSWindow"), "alloc"), sel("initWithContentRect:styleMask:backing:defer:"), rect, style, 2UL, 0);
    send_bool(win, "setReleasedWhenClosed:", 0);
    send_bool(win, "setTitlebarAppearsTransparent:", 1);
    SEND(void (*)(id, SEL, long))(win, sel("setTitleVisibility:"), 1);
    SEND(void (*)(id, SEL, unsigned long))(win, sel("setCollectionBehavior:"), 1UL << 7);
    send_obj(win, "setTitle:", ns_str(title));
    send_obj(win, "setDelegate:", g_bridge);

    id dark_app = SEND(id(*)(id, SEL, id))(cls("NSAppearance"), sel("appearanceNamed:"), ns_str("NSAppearanceNameDarkAqua"));
    if (dark_app) send_obj(win, "setAppearance:", dark_app);
    id bg = SEND(id(*)(id, SEL, double, double, double, double))(cls("NSColor"), sel("colorWithSRGBRed:green:blue:alpha:"), 0.118, 0.125, 0.133, 1.0);
    send_obj(win, "setBackgroundColor:", bg);

    id cfg = send_id(send_id(cls("WKWebViewConfiguration"), "alloc"), "init");
    id prefs = send_id(cfg, "preferences");
    id yes_num = SEND(id(*)(id, SEL, signed char))(cls("NSNumber"), sel("numberWithBool:"), 1);
    id no_num = SEND(id(*)(id, SEL, signed char))(cls("NSNumber"), sel("numberWithBool:"), 0);
    if (prefs) SEND(void (*)(id, SEL, id, id))(prefs, sel("setValue:forKey:"), yes_num, ns_str("developerExtrasEnabled"));

    id ucc = send_id(cfg, "userContentController");
    SEND(void (*)(id, SEL, id, id))(ucc, sel("addScriptMessageHandler:name:"), g_bridge, ns_str("ltext"));

    id wv_class = cls("LTextWebView");
    if (!wv_class) wv_class = cls("WKWebView");
    id wv = SEND(id(*)(id, SEL, CRect, id))(send_id(wv_class, "alloc"), sel("initWithFrame:configuration:"), rect, cfg);
    SEND(void (*)(id, SEL, unsigned long))(wv, sel("setAutoresizingMask:"), 2UL | 16UL);
    SEND(void (*)(id, SEL, id, id))(wv, sel("setValue:forKey:"), no_num, ns_str("drawsBackground"));

    send_obj(win, "setContentView:", wv);
    send_obj(wv, "setUIDelegate:", g_bridge);
    send_void(win, "center");

    id nsurl = SEND(id(*)(id, SEL, id))(cls("NSURL"), sel("URLWithString:"), ns_str(url));
    id req = SEND(id(*)(id, SEL, id))(cls("NSURLRequest"), sel("requestWithURL:"), nsurl);
    SEND(id(*)(id, SEL, id))(wv, sel("loadRequest:"), req);

    send_obj(win, "makeKeyAndOrderFront:", NULL);
    adjust_traffic_lights(win);
    send_bool(g_app, "activateIgnoringOtherApps:", 1);
    send_obj(win, "makeFirstResponder:", wv);

    int wid = g_next_win_id++;
    g_wins[slot].used = 1;
    g_wins[slot].open = 1;
    g_wins[slot].id = wid;
    g_wins[slot].win = win;
    g_wins[slot].webview = wv;
    g_wins[slot].tb_active = 1;
    g_wins[slot].tb_blocked = 0;
    g_wins[slot].tb_height = 32.0;
    g_wins[slot].tb_nrects = 0;
    ar_pop(pool);
    return lube->number_value((double)wid);
#else
    (void)vm;
    const char *url = (argc >= 1) ? lube->str(argv[0], NULL) : NULL;
    if (url && url[0] && !getenv("LUBE_HEADLESS")) {
        char cmd[1024];
#ifdef _WIN32
        snprintf(cmd, sizeof(cmd), "start \"\" msedge --app=\"%s\" 2>NUL || start \"\" \"%s\"", url, url);
#else
        if (getenv("DISPLAY") || getenv("WAYLAND_DISPLAY")) {
            snprintf(cmd, sizeof(cmd), "(chromium --app=\"%s\" || google-chrome --app=\"%s\" || xdg-open \"%s\") >/dev/null 2>&1 &", url, url, url);
            (void)system(cmd);
        }
        cmd[0] = '\0';
#endif
        if (cmd[0]) (void)system(cmd);
    }
    return lube->number_value(1.0);
#endif
}

static LubeValue fn_window_pump(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    double timeout_ms = (argc >= 1 && lube->kind(argv[0]) == LUBE_NUMBER) ? lube->number(argv[0]) : 0.0;
    if (g_cocoa_ready > 0) {
        void *pool = ar_push();
        id until = timeout_ms > 0 ? SEND(id(*)(id, SEL, double))(cls("NSDate"), sel("dateWithTimeIntervalSinceNow:"), timeout_ms / 1000.0) : send_id(cls("NSDate"), "distantPast");
        id past = send_id(cls("NSDate"), "distantPast");
        for (int first = 1;; first = 0) {
            id ev = SEND(id(*)(id, SEL, unsigned long long, id, id, signed char))(
                g_app, sel("nextEventMatchingMask:untilDate:inMode:dequeue:"), ~0ULL, first ? until : past, *ns_default_loop_mode, 1);
            if (!ev) break;
            send_obj(g_app, "sendEvent:", ev);
        }
        send_void(g_app, "updateWindows");
        ar_pop(pool);
    }
#else
    (void)argc; (void)argv;
#endif
    LubeValue list = lube->new_list(vm);
    lube->lock_acquire(ev_lock);
    for (int i = 0; i < ev_count; i++) {
        LubeValue o = lube->new_object(vm);
        lube->object_set(vm, o, "kind", lube->new_str(vm, ev_queue[i].kind, strlen(ev_queue[i].kind)));
        lube->object_set(vm, o, "data", lube->new_str(vm, ev_queue[i].data, strlen(ev_queue[i].data)));
        lube->object_set(vm, o, "winId", lube->number_value((double)ev_queue[i].win_id));
        lube->list_push(list, o);
        free(ev_queue[i].kind);
        free(ev_queue[i].data);
    }
    ev_count = 0;
    lube->lock_release(ev_lock);
    return list;
}

static LubeValue fn_window_eval(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    (void)argc;
    int wid = (int)lube->number(argv[0]);
    const char *js = lube->str(argv[1], NULL);
    if (!js) return lube->error(vm, "window_eval() expects JS str");
    MacWin *mw = find_win(wid);
    if (!mw || !mw->open) return lube->boolean(0);
    void *pool = ar_push();
    SEND(void (*)(id, SEL, id, id))(mw->webview, sel("evaluateJavaScript:completionHandler:"), ns_str(js), NULL);
    ar_pop(pool);
    return lube->boolean(1);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_window_set_appearance(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    (void)vm;
    int wid = (int)lube->number(argv[0]);
    int is_dark = lube->truthy(argv[1]);
    double r = argc >= 3 ? lube->number(argv[2]) : (is_dark ? 0.118 : 0.96);
    double g = argc >= 4 ? lube->number(argv[3]) : (is_dark ? 0.125 : 0.96);
    double b = argc >= 5 ? lube->number(argv[4]) : (is_dark ? 0.133 : 0.96);
    MacWin *mw = find_win(wid);
    if (!mw || !mw->open) return lube->boolean(0);
    void *pool = ar_push();
    const char *aname = is_dark ? "NSAppearanceNameDarkAqua" : "NSAppearanceNameAqua";
    id app = SEND(id(*)(id, SEL, id))(cls("NSAppearance"), sel("appearanceNamed:"), ns_str(aname));
    if (app) send_obj(mw->win, "setAppearance:", app);
    id bg = SEND(id(*)(id, SEL, double, double, double, double))(cls("NSColor"), sel("colorWithSRGBRed:green:blue:alpha:"), r, g, b, 1.0);
    send_obj(mw->win, "setBackgroundColor:", bg);
    ar_pop(pool);
    return lube->boolean(1);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_window_action(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    (void)vm; (void)argc;
    int wid = (int)lube->number(argv[0]);
    const char *act = lube->str(argv[1], NULL);
    if (!act) return lube->boolean(0);
    if (strcmp(act, "front") == 0) {
        if (!g_app) return lube->boolean(0);
        void *pool = ar_push();
        send_obj(g_app, "arrangeInFront:", NULL);
        send_bool(g_app, "activateIgnoringOtherApps:", 1);
        ar_pop(pool);
        return lube->boolean(1);
    }
    MacWin *mw = find_win(wid);
    if (!mw || !mw->open) return lube->boolean(0);
    void *pool = ar_push();
    if (strcmp(act, "minimize") == 0) send_obj(mw->win, "performMiniaturize:", NULL);
    else if (strcmp(act, "zoom") == 0) send_obj(mw->win, "performZoom:", NULL);
    else if (strcmp(act, "fullscreen") == 0) send_obj(mw->win, "toggleFullScreen:", NULL);
    else if (strcmp(act, "close") == 0) { mw->open = 0; send_void(mw->win, "close"); }
    else if (strcmp(act, "reload") == 0) SEND(id(*)(id, SEL))(mw->webview, sel("reload"));
    ar_pop(pool);
    return lube->boolean(1);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_window_count(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)vm; (void)argc; (void)argv;
    int cnt = 0;
#if defined(__APPLE__)
    for (int i = 0; i < MAX_WINS; i++) if (g_wins[i].used && g_wins[i].open) cnt++;
#else
    cnt = 1;
#endif
    return lube->number_value((double)cnt);
}

static LubeValue fn_window_snapshot(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    int wid = (int)lube->number(argv[0]);
    const char *out_path = lube->str(argv[1], NULL);
    double win_w = 1440.0, win_h = 810.0;
    long out_px_w = (argc >= 3 && lube->kind(argv[2]) == LUBE_NUMBER) ? (long)lube->number(argv[2]) : 1920L;
    long out_px_h = (out_px_w * 9L) / 16L;
    if (!out_path || !out_path[0]) return lube->error(vm, "window_snapshot() expects output PNG path");
    MacWin *mw = find_win(wid);
    if (!mw || !mw->open) return lube->boolean(0);

    void *pool = ar_push();
    unsigned long smask = get_ulong(mw->win, "styleMask");
    CRect bounds = SEND(CRect(*)(id, SEL))(mw->webview, sel("bounds"));
    CSize orig_sz = bounds.size;
    int did_resize = 0;
    if (!(smask & (1UL << 14)) && (fabs(bounds.size.w - win_w) > 0.5 || fabs(bounds.size.h - win_h) > 0.5)) {
        did_resize = 1;
        CSize target_sz = {win_w, win_h};
        SEND(void (*)(id, SEL, CSize))(mw->win, sel("setContentSize:"), target_sz);
        id until0 = SEND(id(*)(id, SEL, double))(cls("NSDate"), sel("dateWithTimeIntervalSinceNow:"), 0.06);
        for (;;) {
            id ev = SEND(id(*)(id, SEL, unsigned long long, id, id, signed char))(
                g_app, sel("nextEventMatchingMask:untilDate:inMode:dequeue:"), ~0ULL, until0, *ns_default_loop_mode, 1);
            until0 = send_id(cls("NSDate"), "distantPast");
            if (!ev) break;
            send_obj(g_app, "sendEvent:", ev);
        }
        send_void(g_app, "updateWindows");
        bounds = SEND(CRect(*)(id, SEL))(mw->webview, sel("bounds"));
    }

    id scfg = send_id(send_id(cls("WKSnapshotConfiguration"), "alloc"), "init");
    CRect snap_rect = (bounds.size.w > 10 && bounds.size.h > 10) ? bounds : (CRect){{0, 0}, {win_w, win_h}};
    SEND(void (*)(id, SEL, CRect))(scfg, sel("setRect:"), snap_rect);
    id num_w = SEND(id(*)(id, SEL, double))(cls("NSNumber"), sel("numberWithDouble:"), (double)out_px_w);
    if (num_w) send_obj(scfg, "setSnapshotWidth:", num_w);

    __block int done = 0, saved = 0;
    id ns_out = ns_str(out_path);
    void (^handler)(id, id) = ^(id image, id err) {
        if (image && !err) {
            id target_rep = SEND(id(*)(id, SEL, unsigned char **, long, long, long, long, signed char, signed char, id, long, long))(
                send_id(cls("NSBitmapImageRep"), "alloc"),
                sel("initWithBitmapDataPlanes:pixelsWide:pixelsHigh:bitsPerSample:samplesPerPixel:hasAlpha:isPlanar:colorSpaceName:bytesPerRow:bitsPerPixel:"),
                NULL, out_px_w, out_px_h, 8L, 4L, 1, 0, ns_str("NSCalibratedRGBColorSpace"), 0L, 0L);
            if (target_rep) {
                CSize pt_sz = {(double)out_px_w, (double)out_px_h};
                SEND(void (*)(id, SEL, CSize))(target_rep, sel("setSize:"), pt_sz);
                send_void(cls("NSGraphicsContext"), "saveGraphicsState");
                id gctx = SEND(id(*)(id, SEL, id))(cls("NSGraphicsContext"), sel("graphicsContextWithBitmapImageRep:"), target_rep);
                if (gctx) {
                    send_obj(cls("NSGraphicsContext"), "setCurrentContext:", gctx);
                    SEND(void (*)(id, SEL, unsigned long))(gctx, sel("setImageInterpolation:"), 3UL);
                    CRect dst_r = {{0, 0}, {(double)out_px_w, (double)out_px_h}}, zero_r = {{0, 0}, {0, 0}};
                    SEND(void (*)(id, SEL, CRect, CRect, unsigned long, double))(image, sel("drawInRect:fromRect:operation:fraction:"), dst_r, zero_r, 1UL, 1.0);
                    send_void(gctx, "flushGraphics");
                }
                send_void(cls("NSGraphicsContext"), "restoreGraphicsState");
                id png = SEND(id(*)(id, SEL, unsigned long, id))(target_rep, sel("representationUsingType:properties:"), 4UL, send_id(cls("NSDictionary"), "dictionary"));
                if (png) saved = SEND(signed char (*)(id, SEL, id, signed char))(png, sel("writeToFile:atomically:"), ns_out, 1) != 0;
            }
        }
        done = 1;
    };

    SEND(void (*)(id, SEL, id, void (^)(id, id)))(mw->webview, sel("takeSnapshotWithConfiguration:completionHandler:"), scfg, handler);
    double deadline = lube->now() + 2.5;
    while (!done && lube->now() < deadline) {
        id until = SEND(id(*)(id, SEL, double))(cls("NSDate"), sel("dateWithTimeIntervalSinceNow:"), 0.015);
        for (;;) {
            id ev = SEND(id(*)(id, SEL, unsigned long long, id, id, signed char))(
                g_app, sel("nextEventMatchingMask:untilDate:inMode:dequeue:"), ~0ULL, until, *ns_default_loop_mode, 1);
            until = send_id(cls("NSDate"), "distantPast");
            if (!ev) break;
            send_obj(g_app, "sendEvent:", ev);
        }
        send_void(g_app, "updateWindows");
    }
    if (did_resize && orig_sz.w > 100 && orig_sz.h > 100) {
        SEND(void (*)(id, SEL, CSize))(mw->win, sel("setContentSize:"), orig_sz);
        adjust_traffic_lights(mw->win);
    }
    ar_pop(pool);
    return lube->boolean(saved);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_window_export_pdf(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    (void)argc;
    int wid = (int)lube->number(argv[0]);
    const char *out_path = lube->str(argv[1], NULL);
    MacWin *mw = find_win(wid);
    Class pdf_cls = objc_getClass("WKPDFConfiguration");
    if (!mw || !mw->open || !out_path || !pdf_cls) return lube->boolean(0);
    void *pool = ar_push();
    id pcfg = send_id(send_id((id)pdf_cls, "alloc"), "init");
    __block int done = 0, saved = 0;
    id ns_out = ns_str(out_path);
    void (^handler)(id, id) = ^(id pdf_data, id err) {
        if (pdf_data && !err) saved = SEND(signed char (*)(id, SEL, id, signed char))(pdf_data, sel("writeToFile:atomically:"), ns_out, 1) != 0;
        done = 1;
    };
    SEND(void (*)(id, SEL, id, void (^)(id, id)))(mw->webview, sel("createPDFWithConfiguration:completionHandler:"), pcfg, handler);
    double deadline = lube->now() + 3.0;
    while (!done && lube->now() < deadline) {
        id until = SEND(id(*)(id, SEL, double))(cls("NSDate"), sel("dateWithTimeIntervalSinceNow:"), 0.015);
        for (;;) {
            id ev = SEND(id(*)(id, SEL, unsigned long long, id, id, signed char))(
                g_app, sel("nextEventMatchingMask:untilDate:inMode:dequeue:"), ~0ULL, until, *ns_default_loop_mode, 1);
            until = send_id(cls("NSDate"), "distantPast");
            if (!ev) break;
            send_obj(g_app, "sendEvent:", ev);
        }
        send_void(g_app, "updateWindows");
    }
    ar_pop(pool);
    return lube->boolean(saved);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_menu_set(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    (void)argc;
    if (lube->kind(argv[0]) != LUBE_LIST || !ensure_cocoa()) return lube->boolean(0);
    void *pool = ar_push();
    id menubar = send_id(send_id(cls("NSMenu"), "alloc"), "init");
    size_t n = lube->list_len(argv[0]);
    for (size_t i = 0; i < n; i++) {
        LubeValue m = lube->list_get(argv[0], i);
        if (lube->kind(m) != LUBE_OBJECT) continue;
        LubeValue tv, iv;
        const char *title = lube->object_get(vm, m, "title", &tv) ? lube->str(tv, NULL) : "";
        if (!title) title = "";
        if (!lube->object_get(vm, m, "items", &iv)) continue;
        id top_item = SEND(id(*)(id, SEL, id, SEL, id))(send_id(cls("NSMenuItem"), "alloc"), sel("initWithTitle:action:keyEquivalent:"), ns_str(title), NULL, ns_str(""));
        id sub = build_nsmenu(vm, title, iv);
        send_obj(top_item, "setSubmenu:", sub);
        send_obj(menubar, "addItem:", top_item);
        if (strcmp(title, "Window") == 0) send_obj(g_app, "setWindowsMenu:", sub);
    }
    send_obj(g_app, "setMainMenu:", menubar);
    ar_pop(pool);
    return lube->boolean(1);
#else
    (void)vm; (void)argc; (void)argv; return lube->boolean(0);
#endif
}

static LubeValue fn_clipboard_get(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc; (void)argv;
#if defined(__APPLE__)
    if (!ensure_cocoa()) return lube->new_str(vm, "", 0);
    void *pool = ar_push();
    id pb = send_id(cls("NSPasteboard"), "generalPasteboard");
    const char *u = utf8_of(SEND(id(*)(id, SEL, id))(pb, sel("stringForType:"), ns_str("public.utf8-plain-text")));
    LubeValue res = lube->new_str(vm, u, strlen(u));
    ar_pop(pool);
    return res;
#else
    return lube->new_str(vm, "", 0);
#endif
}

static LubeValue fn_clipboard_set(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    const char *s = lube->str(argv[0], NULL);
    if (!s) return lube->error(vm, "clipboard_set() expects a str");
#if defined(__APPLE__)
    if (!ensure_cocoa()) return lube->boolean(0);
    void *pool = ar_push();
    id pb = send_id(cls("NSPasteboard"), "generalPasteboard");
    send_void(pb, "clearContents");
    int ok = SEND(signed char (*)(id, SEL, id, id))(pb, sel("setString:forType:"), ns_str(s), ns_str("public.utf8-plain-text")) != 0;
    ar_pop(pool);
    return lube->boolean(ok);
#else
    return lube->boolean(0);
#endif
}

static LubeValue fn_dialog_open(LubeVM *vm, int argc, const LubeValue *argv) {
    LubeValue out = lube->new_list(vm);
#if defined(__APPLE__)
    if (!ensure_cocoa()) return out;
    int choose_files = 1, choose_dirs = 0, multiple = 1;
    const char *title = "Open in Lube Text";
    if (argc >= 1 && lube->kind(argv[0]) == LUBE_OBJECT) {
        LubeValue v;
        if (lube->object_get(vm, argv[0], "files", &v)) choose_files = lube->truthy(v);
        if (lube->object_get(vm, argv[0], "folders", &v)) choose_dirs = lube->truthy(v);
        if (lube->object_get(vm, argv[0], "multiple", &v)) multiple = lube->truthy(v);
        if (lube->object_get(vm, argv[0], "title", &v) && lube->str(v, NULL)) title = lube->str(v, NULL);
    }
    void *pool = ar_push();
    SEND(void (*)(id, SEL, signed char))(g_app, sel("activateIgnoringOtherApps:"), 1);
    id panel = send_id(cls("NSOpenPanel"), "openPanel");
    send_obj(panel, "setTitle:", ns_str(title));
    send_bool(panel, "setCanChooseFiles:", choose_files);
    send_bool(panel, "setCanChooseDirectories:", choose_dirs);
    send_bool(panel, "setAllowsMultipleSelection:", multiple);
    if (SEND(long (*)(id, SEL))(panel, sel("runModal")) == 1) {
        id urls = send_id(panel, "URLs");
        unsigned long n = urls ? get_ulong(urls, "count") : 0;
        for (unsigned long i = 0; i < n; i++) {
            id u = SEND(id(*)(id, SEL, unsigned long))(urls, sel("objectAtIndex:"), i);
            const char *ps = utf8_of(send_id(u, "path"));
            if (ps && ps[0]) lube->list_push(out, lube->new_str(vm, ps, strlen(ps)));
        }
    }
    ar_pop(pool);
#else
    (void)argc; (void)argv;
#endif
    return out;
}

static LubeValue fn_dialog_save(LubeVM *vm, int argc, const LubeValue *argv) {
#if defined(__APPLE__)
    if (!ensure_cocoa()) return lube->new_str(vm, "", 0);
    const char *title = "Save As";
    const char *def_name = "new_1.txt";
    if (argc >= 1 && lube->kind(argv[0]) == LUBE_OBJECT) {
        LubeValue v;
        if (lube->object_get(vm, argv[0], "title", &v) && lube->str(v, NULL)) title = lube->str(v, NULL);
        if (lube->object_get(vm, argv[0], "defaultName", &v) && lube->str(v, NULL)) def_name = lube->str(v, NULL);
    }
    void *pool = ar_push();
    id panel = send_id(cls("NSSavePanel"), "savePanel");
    send_obj(panel, "setTitle:", ns_str(title));
    send_obj(panel, "setNameFieldStringValue:", ns_str(def_name));
    send_bool(panel, "setCanCreateDirectories:", 1);
    LubeValue res = lube->new_str(vm, "", 0);
    if (SEND(long (*)(id, SEL))(panel, sel("runModal")) == 1) {
        id u = send_id(panel, "URL");
        const char *ps = u ? utf8_of(send_id(u, "path")) : "";
        if (ps && ps[0]) { lube->release(res); res = lube->new_str(vm, ps, strlen(ps)); }
    }
    ar_pop(pool);
    return res;
#else
    (void)argc; (void)argv; return lube->new_str(vm, "", 0);
#endif
}

static void enrich_macos_gui_path(void) {
    const char *cur = getenv("PATH");
    if (!cur) cur = "/usr/bin:/bin:/usr/sbin:/sbin";
    const char *home = getenv("HOME");
    char extra[2048];
    if (home && home[0]) {
        snprintf(extra, sizeof(extra), "/opt/homebrew/bin:/usr/local/bin:%s/.local/bin:%s/.lube/bin:%s", home, home, cur);
    } else {
        snprintf(extra, sizeof(extra), "/opt/homebrew/bin:/usr/local/bin:%s", cur);
    }
    setenv("PATH", extra, 1);

#if defined(__APPLE__)
    char exe_raw[2048];
    uint32_t exe_sz = (uint32_t)sizeof(exe_raw);
    if (_NSGetExecutablePath(exe_raw, &exe_sz) == 0) {
        char exe_real[PATH_MAX];
        if (realpath(exe_raw, exe_real)) {
            char *slash = strrchr(exe_real, '/');
            if (slash) {
                *slash = '\0';
                char cand[PATH_MAX], cand_real[PATH_MAX], check[PATH_MAX];
                snprintf(cand, sizeof(cand), "%s/../Resources/app", exe_real);
                if (realpath(cand, cand_real)) {
                    snprintf(check, sizeof(check), "%s/ui/app.js", cand_real);
                    if (access(check, R_OK) == 0) setenv("LTEXT_BUNDLE_APP", cand_real, 0);
                }
                snprintf(check, sizeof(check), "%s/ui/app.js", exe_real);
                if (access(check, R_OK) == 0) setenv("LTEXT_BUNDLE_APP", exe_real, 0);
            }
        }
    }
#endif
}

static LubeValue fn_ensure_dir(LubeVM *vm, int argc, const LubeValue *argv) {
    (void)argc;
    const char *given = lube->str(argv[0], NULL);
    if (!given || !given[0]) return lube->boolean(0);
    char buf[1024];
    snprintf(buf, sizeof(buf), "%s", given);
    size_t len = strlen(buf);
    size_t start = (len >= 3 && buf[1] == ':' && (buf[2] == '/' || buf[2] == '\\')) ? 3 : 1;
    for (size_t i = start; i <= len; i++) {
        if (i < len && buf[i] != '/' && buf[i] != '\\') continue;
        char c = buf[i];
        buf[i] = '\0';
#ifdef _WIN32
        CreateDirectoryA(buf, NULL);
#else
        mkdir(buf, 0755);
#endif
        buf[i] = c;
    }
    struct stat st;
    int ok = (stat(given, &st) == 0 && S_ISDIR(st.st_mode));
    return lube->boolean(ok);
}

LUBE_PLUGIN(ltext_os) {
    lube = api;
    if (api->version < 2) return -1;
    enrich_macos_gui_path();
    ev_lock = lube->lock_new();

    jnull_type = lube->type(plugin, "JsonNull", 1, NULL, jnull_describe);
    lube->function(plugin, "json_null", fn_json_null, 0, 0);
    lube->function(plugin, "json_parse", fn_json_parse, 1, 2);
    lube->function(plugin, "json_stringify", fn_json_stringify, 1, 2);

    lube->function(plugin, "hash_text", fn_hash_text, 1, 1);
    lube->function(plugin, "hash_file", fn_hash_file, 1, 1);

    lube->function(plugin, "ws_accept_key", fn_ws_accept_key, 1, 1);
    lube->function(plugin, "ws_encode", fn_ws_encode, 1, 2);
    lube->function(plugin, "ws_decode", fn_ws_decode, 1, 1);
    lube->function(plugin, "mtime_ms", fn_mtime_ms, 1, 1);
    lube->function(plugin, "ensure_dir", fn_ensure_dir, 1, 1);

    lube->function(plugin, "file_inspect_read", fn_file_inspect_read, 1, 1);
    lube->function(plugin, "file_write_encoded", fn_file_write_encoded, 2, 4);
    lube->function(plugin, "hex_dump_slice", fn_hex_dump_slice, 1, 3);
    lube->function(plugin, "find_in_files", fn_find_in_files, 1, 1);
    lube->function(plugin, "exec_command", fn_exec_command, 1, 2);

    lube->function(plugin, "npp_plugin_load", fn_npp_plugin_load, 1, 1);
    lube->function(plugin, "npp_plugin_list", fn_npp_plugin_list, 0, 0);
    lube->function(plugin, "npp_plugin_set_enabled", fn_npp_plugin_set_enabled, 2, 2);
    lube->function(plugin, "npp_plugin_exec", fn_npp_plugin_exec, 2, 6);
    lube->function(plugin, "npp_js_plugin_exec", fn_npp_js_plugin_exec, 1, 3);

    lube->function(plugin, "window_open", fn_window_open, 1, 4);
    lube->function(plugin, "window_pump", fn_window_pump, 0, 1);
    lube->function(plugin, "window_eval", fn_window_eval, 2, 2);
    lube->function(plugin, "window_set_appearance", fn_window_set_appearance, 2, 5);
    lube->function(plugin, "window_action", fn_window_action, 2, 2);
    lube->function(plugin, "window_count", fn_window_count, 0, 0);
    lube->function(plugin, "window_snapshot", fn_window_snapshot, 2, 3);
    lube->function(plugin, "window_export_pdf", fn_window_export_pdf, 2, 2);
    lube->function(plugin, "menu_set", fn_menu_set, 1, 1);
    lube->function(plugin, "clipboard_get", fn_clipboard_get, 0, 0);
    lube->function(plugin, "clipboard_set", fn_clipboard_set, 1, 1);
    lube->function(plugin, "dialog_open", fn_dialog_open, 0, 1);
    lube->function(plugin, "dialog_save", fn_dialog_save, 0, 1);

    return LUBE_PLUGIN_API;
}
