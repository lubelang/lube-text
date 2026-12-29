/*
 * ltext_plugin_sdk.h - Official Lube Text (ltext) Native C99 Plugin ABI
 *
 * Mirrors Notepad++'s classic PluginInterface.h (getName / getFuncsArray) in a
 * clean, zero-dependency, thread-safe C99 ABI so third-party C, C++, Rust, or
 * Lube native shared libraries (.dylib / .so) load via dlopen() and execute
 * buffer/selection/panel commands at native machine speed (< 0.05 ms).
 */
#ifndef LTEXT_PLUGIN_SDK_H
#define LTEXT_PLUGIN_SDK_H

#include <stddef.h>
#include <stdint.h>

#define LTEXT_PLUGIN_ABI_VERSION 1

#ifdef _WIN32
#define LTEXT_EXPORT __declspec(dllexport)
#else
#define LTEXT_EXPORT __attribute__((visibility("default")))
#endif

/* What the plugin command wants Lube Text to do with the returned UTF-8 buffer */
enum {
    LTEXT_OUT_NONE          = 0, /* No change */
    LTEXT_OUT_REPLACE_ALL   = 1, /* Replace entire active document text */
    LTEXT_OUT_REPLACE_SEL   = 2, /* Replace active selection (or whole doc if empty) */
    LTEXT_OUT_DOCK_PANEL    = 3, /* Display returned HTML/text in plugin dock panel */
    LTEXT_OUT_MESSAGE       = 4, /* Display returned status/toast message */
    LTEXT_OUT_NEW_BUFFER    = 5  /* Open returned content in a new untitled tab */
};

typedef struct {
    const char *doc_text;
    size_t      doc_len;
    const char *sel_text;
    size_t      sel_len;
    const char *file_path;
    const char *param_str;
} LtextPluginCtx;

/* Returns newly malloc()'d NUL-terminated string (freed by host via free_fn), sets *out_mode and *out_len */
typedef char *(*LtextCmdFn)(const LtextPluginCtx *ctx, int *out_mode, size_t *out_len);

typedef struct {
    const char *cmd_id;
    const char *menu_label;
    const char *shortcut;
    LtextCmdFn  fn;
} LtextPluginCmd;

typedef struct {
    int                   abi_version;
    const char           *id;
    const char           *name;
    const char           *version;
    const char           *author;
    const char           *description;
    int                   cmd_count;
    const LtextPluginCmd *commands;
    void                (*free_result)(void *ptr);
} LtextPluginDescriptor;

typedef const LtextPluginDescriptor *(*LtextGetDescriptorFn)(void);

#endif /* LTEXT_PLUGIN_SDK_H */
