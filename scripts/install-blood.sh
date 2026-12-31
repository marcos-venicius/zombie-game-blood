#!/bin/sh
# Installs one Blood release for Linux x86-64, after checking its checksum. Used by the GitHub Pages workflow.
set -eu
file="blood-$BLOOD_VERSION-linux-x86_64.tar.gz"
target="$HOME/.blood/toolchains/v$BLOOD_VERSION"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT

curl -fsSL --retry 3 -o "$temp/$file" "https://github.com/anomalyco/blood/releases/download/v$BLOOD_VERSION/$file"
echo "$BLOOD_SHA256  $temp/$file" | sha256sum -c -
mkdir -p "$target" "$HOME/.blood/bin"
tar -xzf "$temp/$file" -C "$target"
ln -sfn "toolchains/v$BLOOD_VERSION" "$HOME/.blood/default"
ln -sf ../default/blood "$HOME/.blood/bin/blood"
"$HOME/.blood/bin/blood" --version
