import { Effect } from "effect";
import { proveCollisionObservation } from "./collision-observation.rapier-proof";
import { proveRapierQueries } from "./collision-query.rapier-proof";
import { openRapierCollisionQueries, type RapierQueryModule } from "./collision-query";
import { proveBlockingMotion } from "./motion-blocking.rapier-proof";

const pin = "@dimforge/rapier2d-deterministic-compat@0.21.0";
const url = `https://unpkg.com/${pin}/dist/rapier.mjs`;
const sha256 = "3cdab94005c1c90f18579715e14747982271ca50c3caa2ee6c996b4e2874d0c8";

async function acquire(path?: string) {
  if (path !== undefined) return Bun.file(path).arrayBuffer();
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Pinned Rapier download failed: HTTP ${response.status}.`);
  return response.arrayBuffer();
}

function isRapier(value: unknown): value is RapierQueryModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "init" in value &&
    typeof value.init === "function" &&
    "Ball" in value &&
    typeof value.Ball === "function" &&
    "Cuboid" in value &&
    typeof value.Cuboid === "function" &&
    "Ray" in value &&
    typeof value.Ray === "function"
  );
}

async function verify(args: readonly string[]) {
  if (args.length > 1) throw new Error("Usage: bun run verify:collision [path/to/rapier.mjs]");
  const bytes = await acquire(args[0]);
  const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (actual !== sha256) {
    throw new Error(`Rapier checksum mismatch: expected ${sha256}, got ${actual}.`);
  }
  // The audited compat ESM embeds the WASM and has no relative imports. Import exactly the
  // bytes checked above, not the original path, so a replaced file cannot skip verification.
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(bytes).toString("base64")}`;
  const rapier: unknown = await import(moduleUrl);
  if (!isRapier(rapier)) throw new Error("Verified Rapier is missing required query exports.");
  const queries = await Effect.runPromise(openRapierCollisionQueries(rapier));
  console.log(
    JSON.stringify(
      {
        artifact: pin,
        sha256: actual,
        queries: proveRapierQueries(queries),
        blocking: await proveBlockingMotion(queries),
        observation: await proveCollisionObservation(queries),
      },
      null,
      2,
    ),
  );
}

try {
  await verify(Bun.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Collision verification failed.");
  process.exitCode = 1;
}
