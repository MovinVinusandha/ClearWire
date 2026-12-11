import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import ts from "typescript";

const root = new URL("./", import.meta.url);
const dest = resolve(process.argv[2] ?? fileURLToPath(new URL("../target/gnome-extensions/clearwire-panel@traffic-monitor", root)));
await mkdir(dest, { recursive: true });
await cp(new URL("gnome-panel/", root), dest, { recursive: true });
for (const name of ["calendar", "timeRange", "trafficBytes"]) {
  const source = await readFile(new URL(`src/${name}.ts`, root), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  await writeFile(resolve(dest, `${name}.js`), outputText);
}
console.log(dest);
