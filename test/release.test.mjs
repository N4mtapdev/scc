// Test cho script phát hành: gói tạo ra phải đúng, đọc lại được và an toàn khi thiếu điều kiện.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { makeZip, verifyZip, crc32, changelogSection } from "../scripts/release.mjs";

const ROOT = new URL("..", import.meta.url).pathname;

// Sao chép dự án ra thư mục tạm (không có git, không có release/) để chạy script thật
function copyProject() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "scc-rel-"));
  fs.cpSync(ROOT, d, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules|release)([\\/]|$)/.test(s) });
  return d;
}
const release = (d, ...extra) => spawnSync(process.execPath, [path.join(d, "scripts", "release.mjs"), "--skip-tests", ...extra], { cwd: d, encoding: "utf8" });

test("ZIP: tạo rồi đọc lại đúng CRC, tên Unicode và quyền thực thi", () => {
  const now = new Date();
  const buf = makeZip([
    { name: "p/a.txt", data: Buffer.from("xin chào ".repeat(200)), mode: 0o644, mtime: now },
    { name: "p/chạy.sh", data: Buffer.from("#!/bin/sh\n"), mode: 0o755, mtime: now },
    { name: "p/rỗng.txt", data: Buffer.alloc(0), mode: 0o644, mtime: now },
  ]);
  const v = verifyZip(buf);
  assert.equal(v.ok, true);
  assert.deepEqual(v.entries.map((e) => e.name), ["p/a.txt", "p/chạy.sh", "p/rỗng.txt"]);
  assert.equal(v.entries[1].mode, 0o755);
  assert.equal(v.entries[0].size, Buffer.byteLength("xin chào ".repeat(200))); // đếm byte UTF-8, không đếm ký tự
});

test("ZIP: phát hiện dữ liệu bị hỏng", () => {
  const buf = Buffer.from(makeZip([{ name: "a.txt", data: Buffer.from("hello world hello world"), mode: 0o644, mtime: new Date() }]));
  buf[40] ^= 0xff; // làm hỏng phần dữ liệu nén
  assert.equal(verifyZip(buf).ok, false);
});

test("crc32 khớp giá trị chuẩn", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("changelogSection lấy đúng mục của phiên bản", () => {
  const text = "# Changelog\n\n## 2.0.0\n\nMới A\n\n## 1.0.0\n\nCũ B\n";
  assert.equal(changelogSection(text, "2.0.0"), "Mới A");
  assert.equal(changelogSection(text, "1.0.0"), "Cũ B");
  assert.equal(changelogSection(text, "3.0.0"), null);
});

test("release: tạo đủ file, SHA256SUMS khớp, ghi chú lấy từ CHANGELOG", () => {
  const d = copyProject(), out = path.join(d, "out");
  const r = release(d, "--out", out);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const pkg = JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8"));
  const names = fs.readdirSync(out);
  const tag = `v${pkg.version}`;
  for (const n of [`scc-${tag}.zip`, `scc-${tag}.mjs`, `SHA256SUMS-${tag}.txt`, `RELEASE_NOTES-${tag}.md`]) assert.ok(names.includes(n), `thiếu ${n}`);
  for (const line of fs.readFileSync(path.join(out, `SHA256SUMS-${tag}.txt`), "utf8").trim().split("\n")) {
    const [hash, name] = line.split(/\s{2}/);
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(out, name))).digest("hex"), hash, name);
  }
  assert.match(fs.readFileSync(path.join(out, `RELEASE_NOTES-${tag}.md`), "utf8"), new RegExp(`# Strip Comments v${pkg.version.replace(/\./g, "\\.")}`));
  assert.equal(fs.readFileSync(path.join(out, `scc-${tag}.mjs`), "utf8"), fs.readFileSync(path.join(d, "dist", "scc.mjs"), "utf8"));
});

test("release: ZIP chứa mã nguồn, giữ quyền thực thi, không chứa file rác", () => {
  const d = copyProject(), out = path.join(d, "out");
  fs.writeFileSync(path.join(d, "a.clean.js"), "x");
  fs.writeFileSync(path.join(d, "x.bak"), "x");
  fs.mkdirSync(path.join(d, "stripped"), { recursive: true });
  fs.writeFileSync(path.join(d, "stripped", "y.js"), "x");
  assert.equal(release(d, "--out", out).status, 0);
  const zip = fs.readdirSync(out).find((n) => n.endsWith(".zip"));
  const v = verifyZip(fs.readFileSync(path.join(out, zip)));
  assert.equal(v.ok, true);
  const names = v.entries.map((e) => e.name.split("/").slice(1).join("/"));
  for (const must of ["bin/cli.mjs", "dist/scc.mjs", "src/strip.mjs", "src/session.mjs", "README.md", "LICENSE", "install.sh", "run.sh"]) assert.ok(names.includes(must), `thiếu ${must}`);
  for (const bad of ["a.clean.js", "x.bak", "stripped/y.js"]) assert.ok(!names.includes(bad), `không được có ${bad}`);
  assert.ok(!names.some((n) => n.startsWith("release/") || n.startsWith("out/") === false && false));
  assert.equal(v.entries.find((e) => e.name.endsWith("/bin/cli.mjs")).mode, 0o755);
  assert.equal(v.entries.find((e) => e.name.endsWith("/README.md")).mode, 0o644);
});

test("release: dừng khi CHANGELOG thiếu mục phiên bản", () => {
  const d = copyProject();
  const f = path.join(d, "CHANGELOG.md");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/^## \d+\.\d+\.\d+$/m, "## 0.0.1"));
  const r = release(d, "--out", path.join(d, "out"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /CHANGELOG\.md chưa có mục/);
});

test("release: dừng khi bản gộp dist/scc.mjs cũ", () => {
  const d = copyProject();
  fs.appendFileSync(path.join(d, "dist", "scc.mjs"), "\n// cũ\n");
  const r = release(d, "--out", path.join(d, "out"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /dist\/scc\.mjs chưa mới nhất/);
});

test("release: dừng khi VERSION trong cli.mjs lệch package.json", () => {
  const d = copyProject();
  const f = path.join(d, "bin", "cli.mjs");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/const VERSION = "[^"]+"/, 'const VERSION = "9.9.9"'));
  // dist cũng phải khớp nguồn để vượt qua bước đầu và chạm đúng kiểm tra phiên bản
  spawnSync(process.execPath, [path.join(d, "scripts", "build.mjs")], { cwd: d });
  const r = release(d, "--out", path.join(d, "out"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /VERSION trong bin\/cli\.mjs không khớp/);
});

test("release --root --as-released: đóng gói lại một cây mã nguồn đã phát hành", () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), "scc-old-"));
  fs.cpSync(ROOT, old, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules|release)([\\/]|$)/.test(s) });
  const out = path.join(old, "out");
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "release.mjs"), "--root", old, "--as-released", "--out", out], { cwd: old, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(fs.readdirSync(out).some((n) => n.endsWith(".zip")));
  assert.match(r.stdout, /bỏ qua kiểm tra bản gộp/);
});

test("release: bản không có bản gộp thì ghi chú hướng dẫn giải nén, không nhắc file .mjs hay link raw", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "scc-nb-"));
  fs.cpSync(ROOT, d, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules|release|dist)([\\/]|$)/.test(s) });
  for (const f of ["run.sh", "install.sh"]) fs.rmSync(path.join(d, f));
  const out = path.join(d, "out");
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "release.mjs"), "--root", d, "--as-released", "--out", out], { cwd: d, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!fs.readdirSync(out).some((n) => n.endsWith(".mjs")));
  const notes = fs.readFileSync(path.join(out, fs.readdirSync(out).find((n) => n.startsWith("RELEASE_NOTES"))), "utf8");
  assert.match(notes, /node bin\/cli\.mjs/);
  assert.ok(!/\.mjs`? bên dưới/.test(notes), "không được bảo tải file .mjs không tồn tại");
  assert.ok(!/raw\.githubusercontent\.com/.test(notes), "không được trỏ tới run.sh/install.sh không có trong gói");
});

test("changelogSection không lẫn chú thích cuối tài liệu của CHANGELOG", () => {
  const text = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
  const first = changelogSection(text, "1.0.0");
  assert.ok(first && first.includes("phát hành đầu tiên"));
  assert.ok(!/ghi lại từ lịch sử/.test(first));
});

test("release: ghi chú viết tay docs/releases/<tag>.md được ưu tiên hơn CHANGELOG", () => {
  const d = copyProject(), out = path.join(d, "out");
  const tag = `v${JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8")).version}`;
  fs.mkdirSync(path.join(d, "docs", "releases"), { recursive: true });
  fs.writeFileSync(path.join(d, "docs", "releases", `${tag}.md`), "DẤU-HIỆU-GHI-CHÚ-VIẾT-TAY\n");
  assert.equal(release(d, "--out", out).status, 0);
  const notes = fs.readFileSync(path.join(out, `RELEASE_NOTES-${tag}.md`), "utf8");
  assert.match(notes, /DẤU-HIỆU-GHI-CHÚ-VIẾT-TAY/);
  assert.match(notes, /## Cài đặt/); // phần cài đặt vẫn được nối thêm
});

test("ghi chú phát hành viết tay của phiên bản hiện tại tồn tại và không nhắc tới bản nội bộ", () => {
  const tag = `v${JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version}`;
  const f = path.join(ROOT, "docs", "releases", `${tag}.md`);
  assert.ok(fs.existsSync(f), `thiếu docs/releases/${tag}.md`);
  assert.ok(!/tái tạo|backup lại/i.test(fs.readFileSync(f, "utf8")));
});

test("release: ghi chú trỏ tới nhánh theo phiên bản và nhánh main, --ref đổi được nhánh", () => {
  const d = copyProject();
  const pkg = JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8"));
  const slug = /github\.com[/:]([^/]+\/[^/.]+)/.exec(pkg.repository.url)[1];
  const read = (out) => fs.readFileSync(path.join(out, `RELEASE_NOTES-v${pkg.version}.md`), "utf8");
  const o1 = path.join(d, "o1"), o2 = path.join(d, "o2");
  assert.equal(release(d, "--out", o1).status, 0);
  const n1 = read(o1);
  assert.ok(n1.includes(`raw.githubusercontent.com/${slug}/${pkg.version}/run.sh`), "thiếu link nhánh phiên bản");
  assert.ok(n1.includes(`raw.githubusercontent.com/${slug}/main/run.sh`), "thiếu link nhánh main");
  assert.ok(n1.includes(`SCC_BRANCH=${pkg.version} bash`), "thiếu biến SCC_BRANCH chọn đúng phiên bản");
  assert.equal(release(d, "--out", o2, "--ref", "release-x").status, 0);
  assert.ok(read(o2).includes(`/${slug}/release-x/run.sh`));
});
