# Final Beast

Nima owns the project. Follow the [Environment engineering baseline](/home/nima/Environment/docs/engineering.md).

- Begin with an actual spatial construction. Use native Pixi geometry and containers, and factor out a capability only after the construction shows a need.
- Keep authored geometry in ordinary TypeScript functions that construct fresh Pixi instances. Keep renderer lifetimes at the Effect entry point.
- Run `bun run verify` and inspect the rendered canvas when changing a construction.
