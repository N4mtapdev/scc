// Test cho phiên chạy: backup không bị ghi đè, khôi phục an toàn theo mã băm, tiếp tục lần chạy dở.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildTextDiff } from "../src/diff.mjs";
import { probeFile } from "../src/safety.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const CLI = path.join(ROOT, "bin", "cli.mjs");
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "scc-s-"));
const proj = (files) => {
  const d = mk();
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(d, n), c);
  return d;
};
// Mỗi bài test dùng một HOME riêng để nhật ký phiên không lẫn nhau
const runIn = (home) => (args, cwd) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd, env: { ...process.env, HOME: home, NO_COLOR: "1" } });
const sessions = (run, cwd) => JSON.parse(run(["--sessions", "--json"], cwd).stdout);
const read = (d, n) => fs.readFileSync(path.join(d, n), "utf8");

test("ghi đè tạo backup và ghi nhật ký phiên có mã băm", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c\nlet a;\n" });
  assert.equal(run([".", "--overwrite", "--quiet"], d).status, 0);
  assert.equal(read(d, "a.js"), "let a;\n");
  assert.equal(read(d, "a.js.bak"), "// c\nlet a;\n");
  const [s] = sessions(run, d);
  assert.equal(s.status, "done");
  assert.equal(s.files, 1);
  assert.equal(s.restorable, 1);
});

test("chạy ghi đè lần hai KHÔNG làm mất backup gốc (lỗi cũ)", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c1\nlet a;\n" });
  run([".", "--overwrite", "--quiet"], d);
  fs.writeFileSync(path.join(d, "a.js"), "// c2\nlet a;\n");
  run(["a.js", "--overwrite", "--quiet"], d);
  assert.equal(read(d, "a.js.bak"), "// c1\nlet a;\n");   // backup gốc còn nguyên
  assert.equal(read(d, "a.js.1.bak"), "// c2\nlet a;\n");  // lần hai dùng tên mới
});

test("file không có comment: không ghi lại, không tạo backup thừa", () => {
  const run = runIn(mk()), d = proj({ "a.js": "let a;\n" });
  run([".", "--overwrite", "--quiet"], d);
  assert.deepEqual(fs.readdirSync(d), ["a.js"]);
});

test("--dry-run và --check không tạo phiên chạy", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c\nlet a;\n" });
  run([".", "--overwrite", "--dry-run", "--quiet"], d);
  run([".", "--check", "--quiet"], d);
  assert.deepEqual(sessions(run, d), []);
});

test("--restore: khôi phục file chưa đổi, chặn file đã sửa sau khi xử lý (mã 2)", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c1\nlet a;\n", "b.js": "// c2\nlet b;\n" });
  run([".", "--overwrite", "--quiet"], d);
  fs.writeFileSync(path.join(d, "b.js"), "let b; // tôi sửa\n");
  const r = run(["--restore"], d);
  assert.equal(r.status, 2);
  assert.equal(read(d, "a.js"), "// c1\nlet a;\n");            // đã khôi phục
  assert.equal(read(d, "b.js"), "let b; // tôi sửa\n");         // bản của người dùng được bảo vệ
  assert.match(r.stdout, /ĐÃ SỬA sau khi xử lý/);
});

test("--restore --force khôi phục cả file đã sửa", () => {
  const run = runIn(mk()), d = proj({ "b.js": "// c2\nlet b;\n" });
  run([".", "--overwrite", "--quiet"], d);
  fs.writeFileSync(path.join(d, "b.js"), "let b; // tôi sửa\n");
  assert.equal(run(["--restore", "--force"], d).status, 0);
  assert.equal(read(d, "b.js"), "// c2\nlet b;\n");
});

test("--restore từ chối khi backup bị sửa hoặc mất", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c\nlet a;\n" });
  run([".", "--overwrite", "--quiet"], d);
  fs.writeFileSync(path.join(d, "a.js.bak"), "bị sửa");
  const r = run(["--restore", "--force"], d);
  assert.equal(r.status, 2);
  assert.equal(read(d, "a.js"), "let a;\n"); // không bị thay bằng backup hỏng
  fs.rmSync(path.join(d, "a.js.bak"));
  assert.equal(run(["--restore"], d).status, 2);
});

test("--restore: không có phiên hoặc mã sai thì báo lỗi mã 1", () => {
  const run = runIn(mk()), d = mk();
  assert.equal(run(["--restore"], d).status, 1);
  assert.equal(run(["--restore", "khong-co"], d).status, 1);
});

test("--restore --json cho kết quả có cấu trúc", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c\nlet a;\n" });
  run([".", "--overwrite", "--quiet"], d);
  const j = JSON.parse(run(["--restore", "--json"], d).stdout);
  assert.equal(j.restored, 1);
  assert.equal(j.files[0].status, "restored");
});

test("--resume tiếp tục phiên bị hủy: chỉ xử lý file còn lại, dùng cấu hình của phiên", () => {
  const home = mk(), run = runIn(home), d = proj({ "a.js": "// done\nlet a;\n", "b.js": "// todo\nlet b;\n" });
  const dir = path.join(home, ".strip-comments", "sessions");
  fs.mkdirSync(dir, { recursive: true });
  const A = path.join(d, "a.js"), B = path.join(d, "b.js");
  fs.writeFileSync(path.join(dir, "20260101-000000-abcd.json"), JSON.stringify({
    id: "20260101-000000-abcd", t: Date.now(), root: d, status: "cancelled",
    cfg: { output: "overwrite", backup: true }, files: [A, B],
    done: [{ f: A, status: "ok", dest: A }], restored: [],
  }));
  const r = run(["--resume", "--quiet"], d);
  assert.equal(r.status, 0);
  assert.equal(read(d, "a.js"), "// done\nlet a;\n");   // đã được ghi nhận là xong, không đụng lại
  assert.equal(read(d, "b.js"), "let b;\n");            // file còn lại được xử lý theo chế độ ghi đè của phiên
  assert.equal(read(d, "b.js.bak"), "// todo\nlet b;\n");
  assert.equal(sessions(run, d)[0].status, "done");
  assert.match(run(["--resume"], d).stdout, /Không có lần chạy dở dang/);
});

test("--sessions liệt kê phiên gần đây", () => {
  const run = runIn(mk()), d = proj({ "a.js": "// c\nlet a;\n" });
  run([".", "--overwrite", "--quiet"], d);
  assert.match(run(["--sessions"], d).stdout, /done/);
});

test("probeFile dò file nhị phân và không phải UTF-8", () => {
  const d = mk();
  const w = (n, b) => { const p = path.join(d, n); fs.writeFileSync(p, b); return p; };
  assert.equal(probeFile(w("bin.js", Buffer.from([0x61, 0, 0x62]))).risky, "nhị phân");
  assert.equal(probeFile(w("l1.js", Buffer.from([0x63, 0xe9, 0x20]))).risky, "không phải UTF-8");
  assert.equal(probeFile(w("ok.js", "xin chào")).risky, null);
  // ký tự UTF-8 nhiều byte bị cắt đúng ở ranh giới 8 KB không bị báo nhầm
  assert.equal(probeFile(w("edge.js", "a".repeat(8191) + "ầ" + "z")).risky, null);
});

test("buildTextDiff so sánh hai bản bất kỳ", () => {
  const d = buildTextDiff("a\nb\nc\n", "a\nB\nc\nd\n");
  assert.equal(d.modified, 1);
  assert.deepEqual(d.rows.filter((r) => r.k === "+").map((r) => r.text), ["B", "d"]);
});
