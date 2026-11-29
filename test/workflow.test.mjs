// Test cho Phase 2-3: ignore, cấu hình dự án, preset, pipeline, --check, ngưỡng an toàn.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { IgnoreSet, parseIgnore } from "../src/ignore.mjs";
import { validateConfig, expandPreset, PRESETS, loadProjectConfig } from "../src/config.mjs";
import { stripComments } from "../src/strip.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const CLI = path.join(ROOT, "bin", "cli.mjs");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "scc-home-"));
const run = (args, cwd, input) =>
  spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd, input, env: { ...process.env, HOME, NO_COLOR: "1" } });
const proj = (files) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "scc-p-"));
  for (const [name, content] of Object.entries(files)) {
    const p = path.join(d, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return d;
};
const paths = (json) => JSON.parse(json).files.map((f) => f.path).sort();

// ── Luật ignore kiểu .gitignore
const ign = (rules, p, isDir = false) => { const s = new IgnoreSet(); s.add("", parseIgnore(rules)); return s.ignored(p, isDir); };

test("ignore: tên đơn khớp ở mọi độ sâu", () => {
  assert.equal(ign("node_modules", "a/b/node_modules", true), true);
  assert.equal(ign("node_modules", "node_modules", true), true);
  assert.equal(ign("node_modules", "src/app.js"), false);
});
test("ignore: glob *.min.js, ?, [abc]", () => {
  assert.equal(ign("*.min.js", "a/x.min.js"), true);
  assert.equal(ign("*.min.js", "a/x.js"), false);
  assert.equal(ign("a?.js", "ab.js"), true);
  assert.equal(ign("[xy].js", "y.js"), true);
  assert.equal(ign("[xy].js", "z.js"), false);
});
test("ignore: dấu / đầu neo vào gốc, / cuối chỉ áp dụng cho thư mục", () => {
  assert.equal(ign("/dist", "dist", true), true);
  assert.equal(ign("/dist", "src/dist", true), false);
  assert.equal(ign("build/", "build", true), true);
  assert.equal(ign("build/", "build"), false);
});
test("ignore: ** khớp nhiều cấp thư mục", () => {
  assert.equal(ign("src/**/*.test.js", "src/a/b/x.test.js"), true);
  assert.equal(ign("src/**/*.test.js", "lib/x.test.js"), false);
  assert.equal(ign("**/gen", "a/b/gen", true), true);
});
test("ignore: phủ định ! và thứ tự, dòng # là chú thích", () => {
  assert.equal(ign("*.js\n!keep.js", "a.js"), true);
  assert.equal(ign("*.js\n!keep.js", "keep.js"), false);
  assert.equal(ign("# chú thích\n\nfoo", "foo"), true);
});
test("ignore: file ignore lồng nhau chỉ áp dụng cho thư mục của nó", () => {
  const s = new IgnoreSet();
  s.add("pkg", parseIgnore("secret.js"));
  assert.equal(s.ignored("pkg/secret.js", false), true);
  assert.equal(s.ignored("other/secret.js", false), false);
});

// ── Cấu hình
test("config: giá trị hợp lệ được giữ, khóa lạ và sai kiểu được báo lỗi", () => {
  const ok = validateConfig({ keepLicense: true, exclude: ["a"], preserve: ["TODO"], verify: "full" });
  assert.deepEqual(ok.errors, []);
  const bad = validateConfig({ foo: 1, maxMB: "x", verify: "zzz", exclude: "a", shrinkWarn: 2 });
  assert.equal(bad.errors.length, 5);
  assert.deepEqual(bad.values, {});
});
test("config: preset đặt nền, khóa khác ghi đè", () => {
  assert.equal(expandPreset({ preset: "safe" }).safeMode, true);
  const v = expandPreset({ preset: "safe", verify: "off" });
  assert.equal(v.verify, "off");
  assert.equal(v.safeMode, true);
  assert.deepEqual(Object.keys(PRESETS).sort(), ["aggressive", "balanced", "minimal", "safe"]);
});
test("config: .sccrc.json được tìm từ thư mục con đi lên", () => {
  const d = proj({ ".sccrc.json": '{"keepLicense":true}', "a/b/c.js": "x" });
  const r = loadProjectConfig(path.join(d, "a", "b"));
  assert.equal(r.file, path.join(d, ".sccrc.json"));
  assert.equal(r.values.keepLicense, true);
});
test("config: JSON hỏng được báo lỗi rõ ràng", () => {
  const d = proj({ ".sccrc.json": "{oops" });
  assert.match(loadProjectConfig(d).errors[0], /JSON không hợp lệ/);
});

// ── Giữ comment theo mẫu (preserve)
test("preserve: giữ comment chứa chuỗi, bỏ comment còn lại", () => {
  const out = stripComments("// TODO: a\n// bỏ\nlet a; /* FIXME b */ /* bỏ */\n", { language: "js", preserve: ["TODO", "FIXME"] });
  assert.equal(out, "// TODO: a\nlet a; /* FIXME b */\n");
});
test("preserve: dạng /regex/ và comment HTML", () => {
  assert.equal(stripComments("// @keep x\n// no\n", { language: "js", preserve: ["/@keep/"] }), "// @keep x\n");
  assert.equal(stripComments("<!-- TODO a --><!-- b -->\n", { language: "html", preserve: ["TODO"] }), "<!-- TODO a -->\n");
});

// ── CLI: quét thư mục
const tree = () => proj({
  ".gitignore": "vendor/\n", ".sccignore": "*.skip.js\n",
  "src/a.js": "// c\nlet a;\n", "src/x.skip.js": "// s\n", "vendor/v.js": "// v\n", "legacy/l.js": "// l\n",
});

test("CLI: thư mục tôn trọng .gitignore và .sccignore", () => {
  const d = tree();
  assert.deepEqual(paths(run([".", "--dry-run", "--json"], d).stdout), ["legacy/l.js", "src/a.js"]);
});
test("CLI: --no-gitignore đọc lại thư mục bị .gitignore loại, --ignore thêm luật", () => {
  const d = tree();
  assert.deepEqual(paths(run([".", "--dry-run", "--json", "--no-gitignore"], d).stdout), ["legacy/l.js", "src/a.js", "vendor/v.js"]);
  assert.deepEqual(paths(run([".", "--dry-run", "--json", "--ignore", "legacy/"], d).stdout), ["src/a.js"]);
});
test("CLI: file chỉ định trực tiếp không bị ignore (luật chỉ áp dụng khi quét thư mục)", () => {
  const d = proj({ ".gitignore": "vendor/\n", "vendor/v.js": "// v\nlet v;\n" });
  assert.equal(run(["vendor/v.js"], d).stdout, "let v;\n");
});

// ── CLI: cấu hình dự án và ưu tiên
test("CLI: .sccrc.json áp dụng, cờ dòng lệnh ghi đè", () => {
  const d = proj({ ".sccrc.json": '{"preset":"minimal","preserve":["TODO"]}', "a.js": "// TODO: x\n// bỏ\nlet a; /* y */\n" });
  assert.equal(run(["a.js"], d).stdout, "// TODO: x\n\nlet a;\n");
  assert.equal(run(["a.js", "--preset", "aggressive"], d).stdout, "// TODO: x\nlet a;\n");
});
test("CLI: .sccrc.json sai thì dừng với mã 1 và nói rõ lý do", () => {
  const d = proj({ ".sccrc.json": '{"foo":1}', "a.js": "// c\n" });
  const r = run(["a.js"], d);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /khóa không hợp lệ "foo"/);
});
test("CLI: tùy chọn lạ, thiếu giá trị và preset sai đều mã 1", () => {
  const d = proj({ "a.js": "x" });
  assert.equal(run(["--bogus"], d).status, 1);
  assert.equal(run(["a.js", "--max-mb"], d).status, 1);
  assert.equal(run(["a.js", "--preset", "xyz"], d).status, 1);
});

// ── CLI: pipeline
test("CLI: --stdin đọc stdin và ghi stdout", () => {
  const r = run(["--stdin", "--lang", "js"], os.tmpdir(), "// a\nlet x = 1; // b\n");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "let x = 1;\n");
});
test("CLI: --stdin từ chối comment không đóng với mã 2", () => {
  const r = run(["--stdin", "--lang", "js"], os.tmpdir(), "/* oops\nlet y");
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
});
test("CLI: --stdin --json trả JSON có output", () => {
  const j = JSON.parse(run(["--stdin", "--filename", "t.js", "--json"], os.tmpdir(), "// a\nlet z;\n").stdout);
  assert.equal(j.status, "ok");
  assert.equal(j.output, "let z;\n");
  assert.equal(j.comments, 1);
});
test("CLI: --json cho thư mục có cấu trúc ổn định, --dry-run không ghi file", () => {
  const d = proj({ "a.js": "// c\nlet a;\n", "b.js": "let ok;\n/* oops\n" });
  const r = run([".", "--dry-run", "--json"], d);
  const j = JSON.parse(r.stdout);
  assert.equal(j.summary.files, 2);
  assert.equal(j.summary.unsafe, 1);
  assert.equal(j.exitCode, 2);
  assert.equal(r.status, 2);
  assert.deepEqual(j.files.map((f) => f.status).sort(), ["ok", "skipped"]);
  assert.deepEqual(fs.readdirSync(d).sort(), ["a.js", "b.js"]);
});
test("CLI: --quiet không in báo cáo nhưng vẫn in lỗi và trả mã thoát", () => {
  const d = proj({ "a.js": "// c\nlet a;\n", "b.js": "/* oops\n" });
  const r = run([".", "--quiet"], d);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /b\.js/);
  assert.equal(r.status, 2);
  assert.ok(fs.existsSync(path.join(d, "a.clean.js")));
});

// ── CLI: --check
test("CLI: --check trả 3 khi còn comment và không sửa file", () => {
  const d = proj({ "a.js": "// c\nlet a;\n" });
  const r = run(["--check", "."], d);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /a\.js {2}1 comment/);
  assert.deepEqual(fs.readdirSync(d), ["a.js"]);
});
test("CLI: --check trả 0 khi sạch, 2 khi có file không an toàn", () => {
  assert.equal(run(["--check", "."], proj({ "a.js": "let a;\n" })).status, 0);
  assert.equal(run(["--check", "."], proj({ "a.js": "// c\n", "b.js": "/* oops\n" })).status, 2);
});
test("CLI: --check --json có exitCode", () => {
  const j = JSON.parse(run(["--check", "--json", "."], proj({ "a.js": "// c\n" })).stdout);
  assert.equal(j.check, true);
  assert.equal(j.exitCode, 3);
});

// ── Ngưỡng an toàn
const bigComment = () => "/*" + "x".repeat(6000) + "*/\nlet a;\n";
test("an toàn: file bị xóa gần hết nội dung bị cảnh báo large-shrink", () => {
  const d = proj({ "big.js": bigComment() });
  const j = JSON.parse(run([".", "--dry-run", "--json"], d).stdout);
  assert.equal(j.files[0].warnings[0].code, "large-shrink");
  assert.equal(j.files[0].status, "ok"); // cảnh báo, chưa chặn
});
test("an toàn: --safe chặn file có cảnh báo, --safe-threshold nới ngưỡng, --shrink-warn 0 tắt cảnh báo", () => {
  const d = proj({ "big.js": bigComment() });
  assert.equal(run([".", "--dry-run", "--safe"], d).status, 2);
  assert.equal(run([".", "--dry-run", "--safe", "--safe-threshold", "1"], d).status, 0);
  assert.equal(run([".", "--dry-run", "--safe", "--shrink-warn", "0"], d).status, 0);
});

test("CLI: --stdout in ra màn hình dù .sccrc.json đặt chế độ ghi đè", () => {
  const d = proj({ ".sccrc.json": '{"output":"overwrite"}', "a.js": "// c\nlet a;\n" });
  assert.equal(run(["a.js", "--stdout"], d).stdout, "let a;\n");
  assert.equal(fs.readFileSync(path.join(d, "a.js"), "utf8"), "// c\nlet a;\n"); // không bị ghi đè
  run(["a.js"], d);
  assert.equal(fs.readFileSync(path.join(d, "a.js"), "utf8"), "let a;\n"); // không có --stdout thì ghi đè theo cấu hình
});

test("script cài đặt và cập nhật liệt kê đủ mọi module trong src/ (tránh cài thiếu file)", () => {
  const mods = fs.readdirSync(path.join(ROOT, "src")).filter((f) => f.endsWith(".mjs"));
  for (const file of ["install.sh", "install-local.sh", "bin/cli.mjs"]) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const m of mods) {
      assert.ok(text.includes(m) || text.includes(m.replace(/\.mjs$/, " mjs")), `${file} thiếu ${m}`);
    }
  }
});
