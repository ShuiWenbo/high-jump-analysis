import { build } from "vite";
import { mkdir, copyFile, writeFile, readdir } from "node:fs/promises";
await build({ mode: "online", base: "./", build: { outDir: "site-dist" } });
const dir = "site-dist/runtime";
await mkdir(dir, { recursive: true });
const wasm = "node_modules/@mediapipe/tasks-vision/wasm";
for (const name of await readdir(wasm))
  if (name.startsWith("vision_"))
    await copyFile(wasm + "/" + name, dir + "/" + name);
await copyFile("models/pose.task", dir + "/pose.task");
await writeFile("site-dist/.nojekyll", "");
