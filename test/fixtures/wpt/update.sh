#!/bin/sh
# Fetch every file in this folder again, from this commit of
# https://github.com/web-platform-tests/wpt:
commit=2aa891eb3024f058cba64dd21b947b49320ecafd

cd "$(dirname "$0")" || exit
for file in $(find . -type f ! -name update.sh); do
    curl --fail --no-progress-meter -o "$file" \
        "https://raw.githubusercontent.com/web-platform-tests/wpt/$commit/$file" || exit
done
