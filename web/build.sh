#!/bin/bash
# Compiles the C in src/ to WebAssembly for the site in docs/.
# Needs a clang with the wasm32 target (Apple's has it) and wasm-ld (ships with Rust, or `brew install lld`).
# Override with CLANG=... and WASM_LD=...
set -euo pipefail
cd "$(dirname "$0")/.."
CLANG=${CLANG:-clang}
WASM_LD=${WASM_LD:-$(command -v wasm-ld || ls ~/.rustup/toolchains/*/lib/rustlib/*/bin/gcc-ld/wasm-ld | head -1)}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cp src/*.c src/*.h "$tmp"

# The only change to idc: rename two definitions, so that the lex() and evaluate() in web/shim.c
# can report to the page and then call the originals.
sed -i.bak -E 's/^    lex\(FILE \*file\)$/    idc_lex(FILE *file)/' "$tmp/lex.c"
sed -i.bak -E 's/^    evaluate\(lexeme \*t, lexeme \*env\)$/    idc_evaluate(lexeme *t, lexeme *env)/' "$tmp/eval.c"
grep -q '^    idc_lex(' "$tmp/lex.c" && grep -q '^    idc_evaluate(' "$tmp/eval.c"

# -fsanitize=null: following an empty pointer stops the program, as it does natively.
flags=(--target=wasm32 -std=c99 -O2 -ffreestanding -fno-builtin -nostdinc -Iweb/include -Dmain=idc_main -w)
for f in lex parser eval env pretty interpreter; do
  "$CLANG" "${flags[@]}" -fsanitize=null -fsanitize-trap=null -c "$tmp/$f.c" -o "$tmp/$f.o"
done
"$CLANG" "${flags[@]}" -c web/shim.c -o "$tmp/shim.o"
"$WASM_LD" --no-entry --strip-all -z stack-size=8388608 --max-memory=536870912 --export-memory "$tmp"/*.o -o "$tmp/idc.wasm" 2> >(grep -v 'signature mismatch\|defined as\|^$' >&2 || true)

{ echo '// Built by web/build.sh from src/*.c. Do not edit.'
  echo "window.IDC_WASM = '$(base64 < "$tmp/idc.wasm" | tr -d '\n')';"; } > docs/idc-wasm.js
node web/examples.mjs
echo "idc.wasm: $(wc -c < "$tmp/idc.wasm") bytes"
