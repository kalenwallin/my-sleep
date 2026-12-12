// Run with node scripts/icons.mjs and librsvg (rsvg-convert) installed.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync("web/public/moon.svg", "utf8");
const render = (source, size) =>
  execFileSync("rsvg-convert", ["-w", String(size)], { input: source });

writeFileSync("mobile/assets/moon.png", render(svg, 1024));

// Keep the entire illustration inside the adaptive icon's central safe zone.
const foreground = svg
  .replace(/<rect[^>]+\/>/, "")
  .replace('id="moon"', 'transform="translate(21 21) scale(.672)"')
  // Tuck the Zs inside round launcher masks.
  .replace('stroke="#a8caff"', 'transform="translate(14 11) scale(.79)" stroke="#a8caff"');
writeFileSync("mobile/assets/android-icon-foreground.png", render(foreground, 1024));
const mono = foreground
  .replace(/ +<path fill="#(d3d3ff|a0a5e5|ff9fb0)"[^>]+\/>/g, "")
  .replace(
    /(<path fill="#edecff"[^>]+\/>)([\s\S]*?)(?=<path fill="none" transform=)/,
    '<mask id="face"><rect width="128" height="128" fill="white"/>$2</mask><g mask="url(#face)">$1</g>',
  )
  .replaceAll("#405363", "black")
  .replace(/#(edecff|a8caff)/g, "white");
writeFileSync("mobile/assets/android-icon-monochrome.png", render(mono, 1024));

const favicon = svg
  .replace('viewBox="0 0 128 128"', 'viewBox="6 6 116 116"')
  .replace("<rect ", '<rect x="6" y="6" rx="22" ')
  .replace('width="128" height="128"', 'width="116" height="116"');
writeFileSync("mobile/assets/favicon.png", render(favicon, 48));

// Browsers request /favicon.ico automatically even without a link tag.
const sizes = [16, 32, 48, 64];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const images = sizes.map((size, i) => {
  const png = render(favicon, size);
  const entry = 6 + 16 * i;
  header[entry] = header[entry + 1] = size;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
  return png;
});
writeFileSync("web/public/favicon.ico", Buffer.concat([header, ...images]));
