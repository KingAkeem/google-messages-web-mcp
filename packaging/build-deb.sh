#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
version=${1:-0.2.0}
python=${PYTHON:-python3.12}
dpkg --validate-version "$version"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
app="$stage/usr/lib/google-messages-web-mcp"
mkdir -p "$app" "$stage/DEBIAN" dist
# Install CPython 3.12 amd64 wheels compatible with the Ubuntu target.
"$python" -m pip install --disable-pip-version-check --no-compile --only-binary=:all: \
    --platform manylinux_2_34_x86_64 --platform manylinux_2_28_x86_64 \
    --platform manylinux_2_17_x86_64 --platform manylinux2014_x86_64 \
    --implementation cp --python-version 3.12 --abi cp312 \
    --target "$app" -r requirements.txt
install -m644 approval.py check_inbox.py inbox.js messages_web.py setup_codex.py web_client.py web_inbox.py "$app/"
# The pip-generated command wrappers reference the build machine's interpreter.
if [ -d "$app/bin" ]; then
    rm -rf -- "$app/bin"
fi
install -Dm755 packaging/google-messages-web-mcp "$stage/usr/bin/google-messages-web-mcp"
install -Dm644 packaging/google-messages-web-mcp.desktop "$stage/usr/share/applications/google-messages-web-mcp.desktop"
install -Dm644 LICENSE "$stage/usr/share/doc/google-messages-web-mcp/copyright"
cat > "$stage/DEBIAN/control" <<EOF
Package: google-messages-web-mcp
Version: $version
Architecture: amd64
Maintainer: Akeem King <13573860+KingAkeem@users.noreply.github.com>
Depends: ca-certificates, python3, python3.12, python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, zenity
Section: net
Priority: optional
Description: Google Messages for Web connector for graphical Linux desktops
 Reads Google Messages through a private WebKit window and provides stdio
 MCP tools. Sending is off by default and requires local approval.
EOF
dpkg-deb --root-owner-group --build "$stage" "dist/google-messages-web-mcp_${version}_amd64.deb"
