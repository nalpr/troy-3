import { $ } from "bun";
import { cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Outside the repo, so troy-3's own ignore files cannot hide engine sources from its lint/format.
const dir = join(tmpdir(), "troy-3-final-beast-verify");

/**
 * Proves the vendored engine is the real, unmodified final-beast and that its own
 * `bun run verify` (typecheck, lint, format, bundle) still passes.
 */
await $`sha256sum --quiet -c ../final-beast.sha256`.cwd("vendor/final-beast");
console.log("vendor/final-beast matches nalpr/final-beast@9023e16 (vendor/final-beast.sha256)");
rmSync(dir, { recursive: true, force: true });
cpSync("vendor/final-beast", dir, { recursive: true });
await $`bun install --frozen-lockfile`.cwd(dir);
await $`bun run verify`.cwd(dir);
console.log("final-beast `bun run verify` passed");
