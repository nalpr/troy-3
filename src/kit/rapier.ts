/**
 * The documented final-beast collision adapter, host side: fetch the ONE pinned Rapier compat
 * build (never vendored, never installed), check its SHA-256, import exactly those bytes, and
 * hand `init/Ball/Cuboid/Ray` to `openRapierCollisionQueries`. Same pin and checksum as
 * vendor/final-beast/src/verify-collision.ts.
 */
import { Effect } from "effect";
import { CollisionRejected, openRapierCollisionQueries, type CollisionQueries, type RapierQueryModule } from "../engine";

export const RAPIER_URL = "https://unpkg.com/@dimforge/rapier2d-deterministic-compat@0.21.0/dist/rapier.mjs";
export const RAPIER_SHA256 = "3cdab94005c1c90f18579715e14747982271ca50c3caa2ee6c996b4e2874d0c8";

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

function isRapier(value: unknown): value is RapierQueryModule {
  const v = value as Record<string, unknown> | null;
  return !!v && ["init", "Ball", "Cuboid", "Ray"].every((k) => typeof v[k] === "function");
}

/** bytes → checked module → engine queries. `bytes` lets tests pass a local copy of the same pin. */
export function openCollision(bytes?: () => Promise<ArrayBuffer>): Effect.Effect<CollisionQueries, CollisionRejected> {
  return Effect.tryPromise({
    try: async () => {
      const data = bytes ? await bytes() : await (await fetch(RAPIER_URL, { redirect: "error" })).arrayBuffer();
      const actual = hex(await crypto.subtle.digest("SHA-256", data));
      if (actual !== RAPIER_SHA256) throw new Error(`rapier checksum ${actual}`);
      const url = typeof Blob !== "undefined" && typeof URL.createObjectURL === "function" && typeof window !== "undefined"
        ? URL.createObjectURL(new Blob([data], { type: "text/javascript" }))
        : `data:text/javascript;base64,${Buffer.from(data).toString("base64")}`;
      try {
        const mod: unknown = await import(/* @vite-ignore */ url);
        if (!isRapier(mod)) throw new Error("rapier exports");
        return mod;
      } finally {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      }
    },
    catch: (cause) => new CollisionRejected({ reason: "backend", detail: String(cause) }),
  }).pipe(Effect.flatMap(openRapierCollisionQueries));
}
