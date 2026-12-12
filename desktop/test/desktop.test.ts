import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

test("desktop UI preserves light-only Brand Navy Mirror of Events 5-Quest HUD and public OSS boundary", () => {
  const html = readFileSync(path.join(ROOT, "desktop", "ui", "index.html"), "utf8");
  const css = readFileSync(path.join(ROOT, "desktop", "ui", "styles.css"), "utf8");
  const mirrorJs = readFileSync(path.join(ROOT, "desktop", "ui", "mirror.js"), "utf8");
  const approve = readFileSync(path.join(ROOT, "desktop", "ui", "approve.html"), "utf8");

  assert.match(css, /color-scheme:\s*light only/);
  assert.match(css, /#001970/);
  assert.match(css, /#FFD100/);
  assert.match(html, /150 \/ 750 XP/);
  assert.match(html, /Constellation Fog Map/);
  assert.match(html, /Noise Shield Card Boss/);
  assert.match(approve, /Mirror Seal Confirmation/);
  assert.ok(!/KEY_/.test(mirrorJs));

  const commercialBanned = /\b(calendriel-pro|App Store|Microsoft Store|\$99)\b/i;
  for (const content of [html, css, mirrorJs, approve]) {
    assert.ok(!commercialBanned.test(content), "commercial store term leaked into public OSS desktop UI");
    assert.ok(!content.includes("\u2014") && !content.includes("\u2013"));
  }
});

test("desktop Rust crate has locked Cargo.lock, Tauri 2 CSP, icons, and Flatpak manifest", () => {
  const conf = JSON.parse(readFileSync(path.join(ROOT, "desktop", "src-tauri", "tauri.conf.json"), "utf8")) as {
    identifier: string;
    app: { withGlobalTauri: boolean; security: { csp: string } };
  };
  assert.equal(conf.identifier, "org.coloradostartups.calendriel");
  assert.equal(conf.app.withGlobalTauri, true);
  assert.match(conf.app.security.csp, /script-src 'self'/);
  assert.ok(existsSync(path.join(ROOT, "desktop", "src-tauri", "Cargo.lock")));
  assert.ok(existsSync(path.join(ROOT, "desktop", "src-tauri", "icons", "icon.icns")));
  assert.ok(existsSync(path.join(ROOT, "desktop", "src-tauri", "icons", "icon.ico")));
  assert.ok(existsSync(path.join(ROOT, "desktop", "flatpak", "org.coloradostartups.Calendriel.yml")));
});
