import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.argv[2];
const markers = /googletagmanager\.com|google-analytics\.com|rebaseraven\.analytics|open_diagnostic_issues|VITE_GA_(?:WEBSITE|APP)_MEASUREMENT_ID/i;
for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !/\.(?:[cm]?js|html|css|svg)$/i.test(file.name)) continue;
  const filename = path.join(file.parentPath, file.name);
  if (filename === path.join(root, "analytics", "index.html") || markers.test(await readFile(filename, "utf8"))) {
    throw new Error("Unexpected analytics or diagnostic reporting code in " + filename);
  }
}
