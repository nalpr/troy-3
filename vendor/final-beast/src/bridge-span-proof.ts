import { Effect } from "effect";
import { Container, Graphics, Text } from "pixi.js";
import {
  adjustBridgeRun,
  bankSockets,
  BRIDGE_CLAMP,
  BRIDGE_ID,
  BRIDGE_REFERENCE,
  bridgeCommand,
  bridgeGrant,
  bridgeLive,
  bridgeSpan,
  clampBridge,
  extendBridge,
  linkBridge,
  setBridgeEnd,
} from "./bridge-span";
import { ConstructionOperations } from "./construction-operation";
import { pathControlPoint } from "./path-geometry";
import { applyAffine, invertAffine, zero } from "./spatial-affine";
import { openSpatialTool } from "./spatial-tool";
import { editWorld, requestEdit, type WorldActor } from "./world";
import { constructionPoint, type Construction, type ConstructionEdit } from "./world-construction";
import { WorldRejected } from "./world-document";
import { worldDocumentControls } from "./world-document-controls";
import { WorldExecution } from "./world-execution";

export function mountBridgeSpan(world: WorldActor) {
  return Effect.gen(function* () {
    const execution = WorldExecution.open([bridgeSpan()]);
    if (execution instanceof WorldRejected) return yield* Effect.fail(execution);
    const operations = new ConstructionOperations(execution);
    const positioning = operations.compile(setBridgeEnd, bridgeGrant());
    if (positioning instanceof WorldRejected) return yield* positioning;
    const snapshot = () => execution.read(BRIDGE_ID)!;
    const graphics = new Container();
    const scale = 13;
    const x = (value: number) => value * scale - 140;
    const banks = new Graphics({ eventMode: "none" })
      .roundRect(x(0), -42, 22 * scale, 84, 7)
      .fill(0x183542)
      .roundRect(x(0) - 32, -51, 34, 102, 8)
      .fill(0x405b49)
      .roundRect(x(22), -51, 34, 102, 8)
      .fill(0x405b49);
    const sockets = new Graphics({ eventMode: "none" });
    const deck = new Graphics();
    const lamp = new Graphics().circle(0, 0, 7).fill(0xffd166);
    const referenceDeck = new Graphics();
    const referenceLamp = new Graphics().circle(0, 0, 6).fill(0xb9c2ec);
    const referenceLabel = new Text({
      text: "PINNED COMPARISON",
      position: { x: -140, y: 130 },
      style: { fontFamily: "monospace", fontSize: 12, fill: 0xb9c2ec },
    });
    const clamp = new Graphics()
      .roundRect(-11, -11, 22, 22, 2)
      .stroke({ width: 3, color: 0xfa976f });
    const grip = new Graphics({ label: "bridge-end-grip" })
      .roundRect(-8, -9, 16, 18, 4)
      .fill(0x18352d)
      .stroke({ width: 2, color: 0x85ead6 });
    graphics.addChild(
      new Text({
        text: "BUILD A BRIDGE · LAND ON THE FAR BANK",
        position: { x: -150, y: -110 },
        style: { fontFamily: "monospace", fontSize: 16, fill: 0xe7e0c2 },
      }),
      banks,
      sockets,
      deck,
      lamp,
      grip,
      referenceDeck,
      referenceLamp,
      referenceLabel,
      clamp,
    );
    yield* editWorld(world, (space) => space.mount(() => graphics));
    const space = world.getSnapshot().context.live!.space;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const panel = document.createElement("section");
        panel.id = "garden-controls";
        panel.setAttribute("aria-label", "Bridge construction");
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        const apply = document.createElement("button");
        apply.type = "button";
        apply.textContent = "Extend and group the span";
        const controls = [
          "Compare live and pinned spans",
          "Apply next span definition",
          "Set live extent to 18",
          "Clamp the lamp",
        ].map((label) => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          return button;
        });
        const [compare, update, extent, lock] = controls as [
          HTMLButtonElement,
          HTMLButtonElement,
          HTMLButtonElement,
          HTMLButtonElement,
        ];
        const draw = (
          view: Construction,
          frame: string,
          marker: string,
          line: Graphics,
          light: Graphics,
          color: number,
        ) => {
          const path = view.document.paths.find((item) => item.frame === frame);
          line.clear();
          light.visible = Boolean(path);
          if (!path) return;
          const tip = pathControlPoint(path.spec, { kind: "end" })!;
          const to = constructionPoint(view, frame, tip)!;
          const start = constructionPoint(view, frame, path.spec.start)!;
          const position = constructionPoint(view, marker, zero)!;
          line
            .moveTo(x(start.x), start.y * scale)
            .lineTo(x(to.x), to.y * scale)
            .stroke({ width: 13, color })
            .moveTo(x(start.x), start.y * scale)
            .lineTo(x(to.x), to.y * scale)
            .stroke({ width: 2, color: 0xadced0 });
          light.position.set(x(position.x), position.y * scale);
          return {
            to,
            position,
            extent: Math.hypot(tip.x - path.spec.start.x, tip.y - path.spec.start.y),
          };
        };
        const paint = (view?: Construction, snapped?: string, failed?: WorldRejected) => {
          const committed = snapshot();
          const current = view ?? committed;
          const {
            extent: length,
            to,
            position,
          } = draw(current, "beam", "lamp", deck, lamp, 0x426e72)!;
          const pinned = draw(
            current,
            BRIDGE_REFERENCE,
            "reference-lamp",
            referenceDeck,
            referenceLamp,
            0x4c5479,
          );
          referenceLabel.visible = Boolean(pinned);
          const live = bridgeLive(current.document);
          const post = constructionPoint(current, BRIDGE_CLAMP, zero);
          clamp.visible = Boolean(post);
          if (post) clamp.position.set(x(post.x), post.y * scale);
          sockets.clear();
          for (const guide of bankSockets.guides) {
            sockets
              .roundRect(x(guide.at.x) - 8, guide.at.y * scale - 16, 16, 32, 5)
              .stroke({ color: guide.id === snapped ? 0x85ead6 : 0x668779, width: 2 });
          }
          grip.position.set(x(to.x), to.y * scale);
          const nested = current.document.nodes.some(({ id }) => id === "overpass");
          status.dataset.preview = view ? "true" : "false";
          status.dataset.snap = snapped ?? "";
          status.textContent =
            `Span ${Math.round(length)} · lamp ${Math.round(position.x)} · revision ${committed.revision}` +
            (live
              ? ` · live v${live.resolved}${live.extent === undefined ? "" : ` · extent ${live.extent}`} · pinned v1`
              : "") +
            (failed
              ? ` · Rejected: ${failed.reason}`
              : view
                ? ` · Preview${snapped ? ` · ${snapped}` : ""}`
                : to.x === 22 && to.y === 0
                  ? " · Far bank reached!"
                  : "");
          apply.disabled = nested || Boolean(live);
          compare.hidden = Boolean(live);
          update.hidden = extent.hidden = lock.hidden = !live;
          update.disabled = !live || live.resolved >= 3;
          lock.disabled = Boolean(post);
        };
        const unbind = space.bindProjectedGrab(grip, () => {
          const base = snapshot();
          const tip = pathControlPoint(
            base.document.paths.find(({ frame }) => frame === "beam")!.spec,
            { kind: "end" },
          )!;
          const origin = constructionPoint(base, "beam", tip)!;
          // Committed construction preflights invertibility for the frame.
          const inverse = invertAffine(base.poses.find(({ id }) => id === "beam")!.matrix)!;
          return openSpatialTool({
            operations,
            operation: positioning,
            base,
            read: snapshot,
            origin,
            rules: bankSockets,
            mapDelta: (delta) => ({ x: delta.x / scale, y: 0 }),
            bind: (at) => bridgeCommand(BRIDGE_ID, applyAffine(inverse, at)),
            paint: (view, guide, failed) => paint(view, guide?.id, failed),
          });
        });
        const run = (action: () => Effect.Effect<void, unknown>) =>
          requestEdit(
            world,
            () =>
              Effect.matchEffect(action(), {
                onSuccess: () => Effect.sync(() => paint()),
                onFailure: (failure) =>
                  Effect.sync(() => {
                    if (failure instanceof WorldRejected) paint(undefined, undefined, failure);
                    else status.textContent = "Rejected.";
                  }),
              }),
            () => {
              status.textContent = "Finish the current gesture and try again.";
            },
          );
        apply.addEventListener("click", () =>
          run(() =>
            operations.execute(extendBridge, bridgeCommand(), bridgeGrant()).pipe(Effect.asVoid),
          ),
        );
        const applyChanges = (
          make: (current: Construction) => readonly ConstructionEdit[] | WorldRejected,
        ) =>
          run(() =>
            Effect.suspend(() => {
              const edits = make(snapshot());
              if (edits instanceof WorldRejected) return Effect.fail(edits);
              const token = execution.prepare([{ world: BRIDGE_ID, edits }]);
              const result = token instanceof WorldRejected ? token : execution.commit(token);
              return result instanceof WorldRejected ? Effect.fail(result) : Effect.void;
            }),
          );
        compare.addEventListener("click", () =>
          applyChanges(({ document }) => linkBridge(document)),
        );
        update.addEventListener("click", () =>
          applyChanges(({ document }) => adjustBridgeRun(document, "version")),
        );
        extent.addEventListener("click", () =>
          applyChanges(({ document }) => adjustBridgeRun(document, "extent")),
        );
        lock.addEventListener("click", () => applyChanges(clampBridge));
        const { details } = worldDocumentControls({
          title: "Bridge",
          world: BRIDGE_ID,
          execution,
          run,
          restore: (source) => {
            const token = execution.prepareRestore(BRIDGE_ID, source);
            if (token instanceof WorldRejected) return token;
            const { document } = token.preview(BRIDGE_ID)!;
            const working = document.paths.find(({ frame }) => frame === "beam");
            const reference = document.paths.find(({ frame }) => frame === BRIDGE_REFERENCE);
            const live = bridgeLive(document);
            if (
              !working ||
              document.paths.length !== (reference ? 2 : 1) ||
              document.paths.some(
                ({ spec }) =>
                  spec.closed || spec.segments.length !== 1 || spec.segments[0]?.kind !== "line",
              ) ||
              !document.nodes.some(({ id }) => id === "lamp") ||
              Boolean(live) !== Boolean(reference) ||
              (reference &&
                (!document.nodes.some(({ id }) => id === "reference-lamp") ||
                  !document.pathRuns?.instances.some(
                    ({ frame, link, resolved }) =>
                      frame === BRIDGE_REFERENCE && link === "pinned" && resolved === 1,
                  )))
            ) {
              execution.discard(token);
              return new WorldRejected({
                world: BRIDGE_ID,
                reason: "document",
                detail: "unsupported bridge construction",
              });
            }
            const result = execution.commit(token);
            if (result instanceof WorldRejected) return result;
          },
        });
        panel.append(status, apply, ...controls, details);
        document.body.append(panel);
        paint();
        return () => {
          unbind();
          panel.remove();
        };
      }),
      (dispose) => Effect.sync(dispose),
    );
  });
}
