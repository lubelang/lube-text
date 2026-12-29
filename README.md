# Lube Text (`ltext`)

**Lube Text (`ltext`)** is an ultra-fast, native macOS **100% Notepad++ feature-parity port** with a dual **Native C99 `dlopen()` + JavaScriptCore Plugin Engine**, built in [Lube](https://lubecode.org) and `-O3` C99 — zero Electron, zero Node.js, instant cold boot.

![Lube Text Hero Workbench](docs/screenshots/hero_workbench.png)

## Measured Speed Benchmarks (Apple Silicon M-Series)

| Subsystem | Workload | Measured Time |
|---|---|---|
| **C99 Multi-Encoding File Reader** | **100,000 lines (`8.54 MB`)** UTF-8 + EOL detect | **`~7.87 ms`** |
| **Virtualized Scintilla Viewport** | **100,000+ lines** scrolling & editing | **`60 FPS` (`O(visible)` ~48 DOM rows)** |
| **Multi-Threaded C99 `Find in Files`** | 6-thread `pthread` + POSIX ERE regex scan | **`~1.03 ms`** |
| **Native C99 `dlopen` Plugin (`MIME Tools`)** | Base64 encode `~86 KB` buffer | **`~0.032 ms` (32 µs)** |
| **Zero-Copy Hex-Editor Slice** | 16-byte canonical hex + ASCII slice (`5,338` rows) | **`~0.010 ms` (10 µs)** |

## 100% Notepad++ Feature Parity

- **Virtualized Scintilla-Grade Viewport**: Renders only visible viewport rows so 100,000+ line logs and source files scroll and edit at locked 60 FPS; line numbers, code folding (`[-]`/`[+]`), 3D blue-sphere Bookmarks (`Ctrl+F2`, `F2`/`Shift+F2`, Cut/Copy/Remove Bookmarked or Unmarked Lines, Inverse Bookmark), Scintilla Change History margin (orange modified / green saved), `Show All Characters` (`CR`/`LF` badges, `·` spaces, `→` tabs), Indent Guides, Smart Highlighting, Balanced Brace Matching, and Multi-Caret editing.
- **Column Mode & Column Editor (`Alt+C`)**: Rectangular block selection (`Alt+Shift+Drag` / `Alt+Shift+Arrows`) with simultaneous block typing + **Column Editor** inserting text or auto-incrementing number sequences (`Decimal`, `Hexadecimal`, `Octal`, `Binary` with leading zeros).
- **Zero-Save Automatic Session Persistence**: Open tabs — including dirty and untitled scratchpads (`new 1`, `new 2`) — persist automatically in `~/.ltext/session.json` and `~/.ltext/backup/*.bak` across restarts without nagging save prompts.
- **Dual Split View**: `Move / Clone to Other View` with independent or **Synchronized Vertical & Horizontal Scrolling**.
- **4-Tab Search & Replace (`Find`, `Replace`, `Find in Files`, `Mark`)**: `Normal`, `Extended (\n, \r, \t, \0, \xHH)`, and `Regular expression` modes; multi-threaded C99 `Find in Files` & `Replace in Files`; bottom **Search Results Dock**; 5 `Mark` token highlight styles.
- **Complete Text, Line, Sort, Case, Blank, Encoding & EOL Operations**: Duplicate/Join/Move/Reverse/Remove-Empty/Remove-Duplicate lines; Lexicographical & Integer Ascending/Descending sorts; `UPPERCASE`, `lowercase`, `Proper Case`, `Sentence case`, `iNVERT cASE`; `UTF-8`, `UTF-8-BOM`, `UTF-16 LE BOM`, `UTF-16 BE BOM`, `ANSI` lossless transcoding; `Unix (LF)`, `Windows (CR LF)`, `Macintosh (CR)` line-ending conversion.
- **Signature Notepad++ Docks & Tools**: `Folder as Workspace`, `Document Map` (HiDPI canvas minimap with orange viewport lens), `Function List`, `Document List`, `Clipboard History`, `Character Panel` (ASCII table), `Monitoring (tail -f)`, `Summary...`, and CommonCrypto `MD5 / SHA-1 / SHA-256 / SHA-512` generators.
- **Macro System & Style Configurator**: Record, Stop, Playback, `Run a Macro Multiple Times...` (`N` times or until EOF); **12 Classic Notepad++ Themes** (`DarkModeDefault`, `Classic Light`, `Obsidian`, `Monokai`, `Dracula`, `Solarized Dark`, `Solarized Light`, `Nord`, `Zenburn`, `Bespin`, `Twilight`, `Ruby Blue`); **52+ Languages + User Defined Language (`UDL`)** editor.

## Dual High-Speed Plugin Architecture + `Plugins Admin`

1. **Native C99 Shared Library Plugins (`.dylib` / `.so` via `dlopen` + `src/c/ltext_plugin_sdk.h`)**:
   - **MIME Tools (`npp_mimetools.dylib`)**: Base64, Base64 Unix-76c, URL, Full URL, Quoted-Printable, and SAML (`zlib` Deflate + Base64) encode/decode.
   - **Converter (`npp_converter.dylib`)**: `ASCII -> HEX`, `HEX -> ASCII`, and `ASCII / DEC / HEX / OCT / BIN` Radix Inspector Dock.
   - **Hex-Editor (`npp_hextools.dylib`)**: Interactive 16-Byte Hex+ASCII view, Canonical Hex Dump to New Buffer, Reverse Hex Parser, and Shannon Entropy & Byte-Frequency Histogram.
2. **JavaScriptCore Scripted Plugins (`.js` via macOS `JavaScriptCore.framework`)**:
   - **JSON Viewer (`json_viewer.js`)**: Pretty-print, minify, deep key sort, and interactive JSON Tree Dock.
   - **XML Tools (`xml_tools.js`)**: Well-formedness syntax checker, pretty-print, linearize, and entity escape/unescape.
   - **JSTool / Code Formatter (`code_formatter.js`)**: C/JS/Lube brace formatter, comment stripper, and SQL keyword uppercaser.
   - **MarkdownViewer++ (`markdown_viewer.js`)**: Live GFM Markdown preview dock and HTML exporter.
3. **Built-in Ecosystem Engines**: **ComparePlus** (side-by-side Myers/LCS diff) and **NppExec** (interactive subprocess runner with `$(FULL_CURRENT_PATH)` expansion).

## Quick Install (macOS & POSIX)

```bash
curl -fsSL https://lubelang.org/install-ltext.sh | sh
```

Or download the signed macOS `.dmg` (`3.1 MB`) directly from [GitHub Releases](https://github.com/lubelang/lube-text/releases/tag/v0.1.0) or explore the live 27-step timelapse at [https://lubelang.org/lube-text](https://lubelang.org/lube-text).

## Build, Run & CLI Usage

```bash
make                # Build ltext_os.dylib, native C99 plugins, and standalone ./ltext binary
make app install    # Package & codesign /Applications/Lube Text.app + install ltext CLI
make hot            # Launch live < 50 ms hot-reload development workbench
make test           # Run 25-check E2E & speed benchmark suite
make timelapse      # Render 1080p H.264 MP4 & GIF timelapse from timelapse/frame_*.png

# Headless CLI tools
./ltext -n42 src/main.lube
./ltext find "LtextPlugin" src --filter "*.c;*.h"
./ltext hash src/c/ltext_os.c
./ltext plugins
./ltext bench
```
