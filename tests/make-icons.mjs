// Draws the app icons (icons/*.png) from icons/icon.svg. Run after changing the SVG:
//   node make-icons.mjs   (from tests/)
import fs from "node:fs";
import { chromium } from "playwright";
const dir = new URL("../icons/", import.meta.url);
const svg = fs.readFileSync(new URL("icon.svg", dir), "utf8");
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  fs.writeFileSync(new URL(name, dir), await page.screenshot({ type: "png" }));
}
await browser.close();
console.log("Icons written to icons/");
