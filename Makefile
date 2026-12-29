# Lube Text (ltext) - Ultra-Fast 100% Notepad++ Port with Native C99 & JS Plugin Engine in Lube
VERSION  := 0.1.1
LUBE_DIR ?= /Volumes/1tb_External/dev/lube
LUBE      = $(LUBE_DIR)/lube$(EXE)
CC       ?= cc
CFLAGS   ?= -O3 -std=c99 -Wall -Wextra -Wno-unused-parameter

APP_BUNDLE ?= /Applications/Lube Text.app
LSREGISTER := /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
REQ_PLUGINS := fs net sys ltext_os
NPP_C_PLUGINS := npp_mimetools npp_converter npp_hextools

UNAME := $(shell uname -s 2>/dev/null)
ARCH  := $(shell uname -m 2>/dev/null)
EXE   :=
NPP_LIBS := -lz
ifeq ($(UNAME),Darwin)
  CFLAGS       += -fblocks
  PLUGIN_EXT   := .dylib
  PLUGIN_FLAGS := -dynamiclib -Wl,-undefined,dynamic_lookup
  OS_LIBS      := -framework AppKit -framework WebKit -framework Foundation -framework JavaScriptCore -lz
else ifneq (,$(filter MINGW% MSYS% CYGWIN%,$(UNAME)))
  EXE          := .exe
  PLUGIN_EXT   := .dll
  PLUGIN_FLAGS := -shared -static-libgcc
  OS_LIBS      := -lz -lsystre -ltre -lintl -liconv -lpthread
  NPP_LIBS     := -lz
else
  PLUGIN_EXT   := .so
  PLUGIN_FLAGS := -shared -fPIC
  OS_LIBS      := -lz -lpthread -ldl -lm
  NPP_LIBS     := -lz -lm
endif

NPP_PLUGIN_TARGETS := $(patsubst %,plugins_npp/%$(PLUGIN_EXT),$(NPP_C_PLUGINS))

.PHONY: all plugin npp-plugins sync-plugins build app dist install uninstall hot test timelapse clean

all: plugin npp-plugins sync-plugins build

plugins:
	mkdir -p plugins plugins_npp

sync-plugins: | plugins
	@for name in fs net sys; do \
		if [ -f "$(LUBE_DIR)/plugins/$${name}$(PLUGIN_EXT)" ]; then \
			cp -f "$(LUBE_DIR)/plugins/$${name}$(PLUGIN_EXT)" plugins/; \
		fi; \
	done

plugin: plugins/ltext_os$(PLUGIN_EXT)

plugins/ltext_os$(PLUGIN_EXT): src/c/ltext_os.c src/c/ltext_plugin_sdk.h | plugins
	$(CC) $(CFLAGS) $(PLUGIN_FLAGS) -I$(LUBE_DIR)/src -Isrc/c -o $@ src/c/ltext_os.c $(OS_LIBS)

npp-plugins: $(NPP_PLUGIN_TARGETS)

plugins_npp/%$(PLUGIN_EXT): plugins_npp/%.c src/c/ltext_plugin_sdk.h | plugins
	$(CC) $(CFLAGS) $(PLUGIN_FLAGS) -Isrc/c -o $@ $< $(NPP_LIBS)

build: plugin npp-plugins sync-plugins
	rm -rf .build_plugins && mkdir -p .build_plugins
	cp -f plugins/*$(PLUGIN_EXT) .build_plugins/
	rm -f plugins/ltext_os$(PLUGIN_EXT)
	LUBE_PLUGINS=".build_plugins" LUBE_SRC="$(LUBE_DIR)/src" $(LUBE) --build --small src/main.lube -o ltext$(EXE)
	cp -f .build_plugins/ltext_os$(PLUGIN_EXT) plugins/
	rm -rf .build_plugins
	chmod +x ltext$(EXE)

app: build
ifeq ($(UNAME),Darwin)
	rm -rf "$(APP_BUNDLE)"
	mkdir -p "$(APP_BUNDLE)/Contents/MacOS"
	mkdir -p "$(APP_BUNDLE)/Contents/lib/lube/plugins"
	mkdir -p "$(APP_BUNDLE)/Contents/Resources/app/bin"
	mkdir -p "$(APP_BUNDLE)/Contents/Resources/app/plugins_npp"
	cp -f ltext "$(APP_BUNDLE)/Contents/MacOS/LubeText"
	chmod +x "$(APP_BUNDLE)/Contents/MacOS/LubeText"
	@for name in $(REQ_PLUGINS); do \
		cp -f "plugins/$${name}$(PLUGIN_EXT)" "$(APP_BUNDLE)/Contents/lib/lube/plugins/"; \
	done
	cp -f plugins_npp/* "$(APP_BUNDLE)/Contents/Resources/app/plugins_npp/"
	if [ -f resources/LubeText.icns ]; then cp -f resources/LubeText.icns "$(APP_BUNDLE)/Contents/Resources/LubeText.icns"; fi
	rsync -a --delete ui "$(APP_BUNDLE)/Contents/Resources/app/"
	if [ -d resources ]; then rsync -a --delete --exclude='*.icns' resources "$(APP_BUNDLE)/Contents/Resources/app/" && ln -sf ../../LubeText.icns "$(APP_BUNDLE)/Contents/Resources/app/resources/LubeText.icns"; fi
	@printf '%s\n' \
		'#!/bin/sh' \
		'set -e' \
		'SELF="$$0"' \
		'if [ -L "$$SELF" ]; then SELF="$$(readlink "$$SELF")"; fi' \
		'BIN_DIR="$$(CDPATH= cd -- "$$(dirname -- "$$SELF")" && pwd)"' \
		'APP_RES="$$(CDPATH= cd -- "$$BIN_DIR/.." && pwd)"' \
		'APP_BIN="$$(CDPATH= cd -- "$$APP_RES/../../MacOS" && pwd)/LubeText"' \
		'if [ -z "$$LTEXT_HOME_APP" ]; then' \
		'  export LTEXT_HOME_APP="$$APP_RES"' \
		'fi' \
		'SYNC=0' \
		'for arg in "$$@"; do' \
		'  case "$$arg" in' \
		'    find|hash|plugins|bench|-v|--version|-h|--help|-s|--status|--dev|--hot|--web)' \
		'      SYNC=1 ;;' \
		'  esac' \
		'done' \
		'if [ "$$SYNC" = "1" ]; then' \
		'  exec "$$APP_BIN" "$$@"' \
		'fi' \
		'nohup "$$APP_BIN" "$$@" </dev/null >/dev/null 2>&1 &' \
		'exit 0' \
		> "$(APP_BUNDLE)/Contents/Resources/app/bin/ltext"
	chmod +x "$(APP_BUNDLE)/Contents/Resources/app/bin/ltext"
	@printf '%s\n' \
		'<?xml version="1.0" encoding="UTF-8"?>' \
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
		'<plist version="1.0">' \
		'<dict>' \
		'  <key>CFBundleDevelopmentRegion</key><string>en</string>' \
		'  <key>CFBundleDisplayName</key><string>Lube Text</string>' \
		'  <key>CFBundleName</key><string>Lube Text</string>' \
		'  <key>CFBundleExecutable</key><string>LubeText</string>' \
		'  <key>CFBundleIconFile</key><string>LubeText</string>' \
		'  <key>CFBundleIdentifier</key><string>dev.lube.text</string>' \
		'  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>' \
		'  <key>CFBundlePackageType</key><string>APPL</string>' \
		'  <key>CFBundleShortVersionString</key><string>$(VERSION)</string>' \
		'  <key>CFBundleVersion</key><string>$(VERSION)</string>' \
		'  <key>LSMinimumSystemVersion</key><string>12.0</string>' \
		'  <key>NSHighResolutionCapable</key><true/>' \
		'  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>' \
		'  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>' \
		'  <key>NSRemovableVolumesUsageDescription</key><string>Lube Text edits source code and log files on external volumes.</string>' \
		'  <key>NSDocumentsFolderUsageDescription</key><string>Lube Text edits files in your Documents folder.</string>' \
		'  <key>NSDesktopFolderUsageDescription</key><string>Lube Text edits files on your Desktop.</string>' \
		'  <key>NSDownloadsFolderUsageDescription</key><string>Lube Text edits files in your Downloads folder.</string>' \
		'  <key>CFBundleDocumentTypes</key>' \
		'  <array>' \
		'    <dict>' \
		'      <key>CFBundleTypeName</key><string>Source Code, Text &amp; Log File</string>' \
		'      <key>CFBundleTypeRole</key><string>Editor</string>' \
		'      <key>LSHandlerRank</key><string>Alternate</string>' \
		'      <key>LSItemContentTypes</key>' \
		'      <array>' \
		'        <string>public.plain-text</string>' \
		'        <string>public.source-code</string>' \
		'        <string>public.json</string>' \
		'        <string>public.xml</string>' \
		'        <string>public.data</string>' \
		'      </array>' \
		'    </dict>' \
		'  </array>' \
		'</dict>' \
		'</plist>' \
		> "$(APP_BUNDLE)/Contents/Info.plist"
	@codesign --force --sign - "$(APP_BUNDLE)/Contents/lib/lube/plugins/"*$(PLUGIN_EXT)
	@codesign --force --sign - "$(APP_BUNDLE)/Contents/Resources/app/plugins_npp/"*$(PLUGIN_EXT)
	@codesign --force --deep --sign - --identifier dev.lube.text "$(APP_BUNDLE)"
	touch "$(APP_BUNDLE)"
	@if [ -x "$(LSREGISTER)" ]; then "$(LSREGISTER)" -f "$(APP_BUNDLE)" >/dev/null 2>&1 || true; fi
endif

install: build app
	@mkdir -p "$(HOME)/.local/bin"
	ln -sf "$(APP_BUNDLE)/Contents/Resources/app/bin/ltext" "$(HOME)/.local/bin/ltext"
	@if [ -d "$(HOME)/.lube/bin" ] && [ -w "$(HOME)/.lube/bin" ]; then \
		ln -sf "$(APP_BUNDLE)/Contents/Resources/app/bin/ltext" "$(HOME)/.lube/bin/ltext"; \
		echo "Installed ltext -> $(HOME)/.lube/bin/ltext"; \
	fi
	@if [ -d "/opt/homebrew/bin" ] && [ -w "/opt/homebrew/bin" ]; then \
		ln -sf "$(APP_BUNDLE)/Contents/Resources/app/bin/ltext" "/opt/homebrew/bin/ltext"; \
		echo "Installed ltext -> /opt/homebrew/bin/ltext"; \
	fi
	@echo "Installed ltext -> $(HOME)/.local/bin/ltext"
	@echo "Installed macOS app -> $(APP_BUNDLE)"

dist: app
	mkdir -p dist
	rm -rf /tmp/ltext_dmg_stage /tmp/ltext_tar_stage
	mkdir -p /tmp/ltext_dmg_stage "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/plugins" "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/plugins_npp"
	cp -R "$(APP_BUNDLE)" /tmp/ltext_dmg_stage/
	ln -s /Applications /tmp/ltext_dmg_stage/Applications
	hdiutil create -volname "Lube Text" -srcfolder /tmp/ltext_dmg_stage -ov -format UDZO "dist/LubeText-$(VERSION)-macos-$(ARCH).dmg" >/dev/null
	cp -f ltext "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/"
	@for name in $(REQ_PLUGINS); do \
		cp -f "plugins/$${name}$(PLUGIN_EXT)" "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/plugins/"; \
	done
	cp -R plugins_npp/* "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/plugins_npp/"
	cp -R ui resources README.md "/tmp/ltext_tar_stage/ltext-$(VERSION)-macos-$(ARCH)/"
	tar -C /tmp/ltext_tar_stage -czf "dist/ltext-$(VERSION)-macos-$(ARCH).tar.gz" "ltext-$(VERSION)-macos-$(ARCH)"
	cd dist && shasum -a 256 "LubeText-$(VERSION)-macos-$(ARCH).dmg" "ltext-$(VERSION)-macos-$(ARCH).tar.gz" > SHA256SUMS.txt
	rm -rf /tmp/ltext_dmg_stage /tmp/ltext_tar_stage

hot: plugin npp-plugins sync-plugins
	LUBE_PLUGINS="plugins" $(LUBE) --hot src/main.lube --dev

test: plugin npp-plugins sync-plugins
	LUBE_PLUGINS="plugins" $(LUBE) tests/run_e2e_tests.lube

timelapse:
	@if ls timelapse/frame_*.png >/dev/null 2>&1; then \
		ffmpeg -y -framerate 1.4 -pattern_type glob -i 'timelapse/frame_*.png' -vf "scale=1920:1080,fps=30,format=yuv420p" -c:v libx264 -preset slow -crf 18 timelapse/ltext_timelapse.mp4; \
		ffmpeg -y -framerate 1.4 -pattern_type glob -i 'timelapse/frame_*.png' -vf "fps=7,scale=960:540:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=256[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5" timelapse/ltext_timelapse.gif; \
		echo "Rendered timelapse/ltext_timelapse.mp4 & timelapse/ltext_timelapse.gif"; \
	else \
		echo "No timelapse/frame_*.png files found"; \
	fi

uninstall:
	rm -f "/opt/homebrew/bin/ltext" "$(HOME)/.local/bin/ltext" "$(HOME)/.lube/bin/ltext"
	rm -rf "$(APP_BUNDLE)"

clean:
	rm -rf plugins/*$(PLUGIN_EXT) plugins_npp/*$(PLUGIN_EXT) ltext dist
