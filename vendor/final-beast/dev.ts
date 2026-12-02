import page from "./index.html";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 3500,
  routes: { "/": page },
  development: { hmr: true },
});

console.log(`Final Beast: ${server.url}`);
