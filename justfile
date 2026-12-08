# forum: threads between people and oracles for arra. `just` lists the recipes. The same recipe names in every plugin repo.
# ARRA_DIR: a checkout of Soul-Brews-Studio/arra-oracle-v3 with node_modules, new enough to have plugin-owned tables (#3132).
# ARRA_PLUGINS: where `install` copies; default ~/.arra/plugins.
export ARRA_DIR := env_var_or_default("ARRA_DIR", justfile_directory() + "/../arra-oracle-v3")
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse the server files, check plugin.json is JSON, and fail when a file imports arra's source
check:
    bun build --no-bundle index.ts forum-*.ts ui/forum-model.ts ui/forum.page.tsx --outdir /tmp/arra-forum-check >/dev/null
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))'
    ! rg -n "from ['\"](@/|@tools/)" --glob '!tests/**' --glob '*.{ts,mjs}' . || { echo "a plugin never imports arra's source"; exit 1; }
    @echo "ok: files parse, plugin.json is JSON, no core imports"

# hygiene, manifest, loader contract, adoption of core's tables, the golden replay of core's routes and tools, tenant isolation, the arra-cli commands, the page bundle (needs ARRA_DIR)
test:
    bun test --isolate tests/

# copy this checkout into arra's plugin folder (a no-op when it already is that folder); arra picks it up without a restart
install:
    #!/usr/bin/env bash
    set -euo pipefail
    dest="{{plugins}}/forum"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude .github --exclude scripts ./ "$dest/"
    echo "installed: $dest (a copy: the loader skips a symlink that leaves the plugins folder)"

# rebuild forum.page.mjs from ui/ (the committed bundle must equal this; tests/page.test.ts checks it)
build:
    bun scripts/build-page.ts

# a real arra server on a free port (E2E_PORT), temp HOME and data dir, asked the same requests with the plugin installed and without it
e2e:
    scripts/e2e.sh

# record tests/golden from a core that STILL has its own forum (arra-oracle-v3 at or before the phase B change): history, not routine
golden:
    bun scripts/record-golden.ts

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
