#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
UI_DIR="$ROOT_DIR/src/ui"
MAC_DIR="$ROOT_DIR/src/Plastinka.Mac"
APP_BUNDLE="$ROOT_DIR/dist/Plastinka.app"

echo "==> Building React UI..."
cd "$UI_DIR"
pnpm install --frozen-lockfile || npm ci
pnpm build || npm run build

echo "==> Building PlastinkaMac (Swift Release)..."
cd "$MAC_DIR"
swift build -c release

BIN_PATH="$MAC_DIR/.build/release/PlastinkaMac"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/ui_dist"
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Plastinka"
cp -R "$UI_DIR/dist/." "$APP_BUNDLE/Contents/Resources/ui_dist/"

cat > "$APP_BUNDLE/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Plastinka</string>
  <key>CFBundleDisplayName</key><string>Plastinka</string>
  <key>CFBundleIdentifier</key><string>app.plastinka.desktop</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundleExecutable</key><string>Plastinka</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>Plastinka reads the currently playing track from Apple Music and Spotify.</string>
</dict>
</plist>
EOF

echo "==> Packaged $APP_BUNDLE"
