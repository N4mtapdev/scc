// Bộ regression test cho engine (roadmap 1.1): input và output mong đợi cố định.
// Thêm một ca vào bảng bên dưới mỗi khi sửa một lỗi mới.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { stripComments } from "../src/strip.mjs";
import { verifyJs, readTextSafe, writeAtomic } from "../src/safety.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const CLI = path.join(ROOT, "bin", "cli.mjs");

// [tên, ngôn ngữ, input, output mong đợi, tùy chọn]
const CASES = [
  // ── Chuỗi chứa ký tự comment
  ["chuỗi chứa // và /* */", "js", 'const a = "// x"; const b = \'/* y */\'; const c = "*/";\n', null],
  ["chuỗi có escape trước dấu nháy", "js", 'const a = "he said \\"//\\" ok"; // c\n', 'const a = "he said \\"//\\" ok";\n'],
  // ── Regex
  ["regex chứa // và /*", "js", "const r = /\\/\\/|\\/\\*/; // c\n", "const r = /\\/\\/|\\/\\*/;\n"],
  ["regex sau if (...)", "js", "if (x) /a\\/\\//.test(y); // c\n", "if (x) /a\\/\\//.test(y);\n"],
  ["regex sau while (...)", "js", "while (x) /\\/\\*/.test(y); // c\n", "while (x) /\\/\\*/.test(y);\n"],
  ["regex sau return", "js", "return /\\/\\//.test(s); // c\n", "return /\\/\\//.test(s);\n"],
  ["regex có ký tự lớp [/]", "js", "const r = /[/]\\/\\//; // c\n", "const r = /[/]\\/\\//;\n"],
  ["phép chia không phải regex", "js", "let r = a / b / c; // c\n", "let r = a / b / c;\n"],
  ["chia sau dấu ngoặc", "js", "let r = (a + b) / 2 / 3; /* c */\n", "let r = (a + b) / 2 / 3;\n"],
  // ── Template literal
  ["template có // bên trong", "js", "const s = `a // b`; // c\n", "const s = `a // b`;\n"],
  ["template lồng nhau", "js", "const s = `a ${ `b ${ c /* z */ }` } // d`; // e\n", "const s = `a ${ `b ${ c  }` } // d`;\n"],
  ["template nhiều dòng", "js", "const s = `l1\n// l2\nl3`; // c\n", "const s = `l1\n// l2\nl3`;\n"],
  // ── Comment cạnh code
  ["comment cuối dòng", "js", "let a = 1; // c\nlet b = 2;\n", "let a = 1;\nlet b = 2;\n"],
  ["comment giữa dòng", "js", "let a = 1; /* c */ let b = 2;\n", "let a = 1;  let b = 2;\n"],
  ["comment dính hai định danh", "js", "a/**/b\n", "a b\n"],
  ["comment nhiều dòng", "js", "a;\n/*\n * x\n */\nb;\n", "a;\nb;\n"],
  ["comment đầu file", "js", "// header\ncode();\n", "code();\n"],
  ["comment cuối file không xuống dòng", "js", "code(); // end", "code();"],
  ["chỉ có comment", "js", "// c", ""],
  ["comment khối rỗng /**/", "js", "x/**/;\n", "x;\n"],
  // ── Unicode
  ["tiếng Việt trong chuỗi và comment", "js", "// chú thích\nconst a = 'xin chào // ừ'; /* ghi chú */\n", "const a = 'xin chào // ừ';\n"],
  ["emoji", "js", "// 😀\nconst a = '🙂 // 🙂'; // 🎉\n", "const a = '🙂 // 🙂';\n"],
  ["CSS unicode", "css", "/* màu */ a{content:'é//ü'}\n", " a{content:'é//ü'}\n"],
  // ── BOM, xuống dòng, rỗng
  ["BOM + comment đầu file", "js", "\uFEFF// c\nlet a;\n", "\uFEFFlet a;\n"],
  ["BOM + code", "js", "\uFEFFlet a; // c\n", "\uFEFFlet a;\n"],
  ["CRLF comment cuối dòng", "js", "let a; // c\r\nlet b;\r\n", "let a;\r\nlet b;\r\n"],
  ["CRLF dòng chỉ có comment", "js", "// c\r\nlet b;\r\n", "let b;\r\n"],
  ["CRLF comment nhiều dòng", "js", "a;/* x\r\ny */b;\r\n", "a;b;\r\n"],
  ["CRLF + removeBlankLines giữ CRLF", "js", "a;\r\n\r\n// c\r\nb;\r\n", "a;\r\nb;\r\n", { removeBlankLines: true }],
  ["CRLF + removeBlankLines không dính dòng (lỗi \\r lẻ)", "js", "a;\r\n\r\n\r\nb;\r\n", "a;\r\nb;\r\n", { removeBlankLines: true }],
  ["CRLF + removeBlankLines nhiều dòng trống cuối file", "js", "a;\r\n\r\n\r\n", "a;\r\n", { removeBlankLines: true }],
  ["LF vẫn là LF", "js", "a; // c\nb;\n", "a;\nb;\n"],
  ["file rỗng", "js", "", ""],
  ["chỉ có khoảng trắng", "js", "  \n\t\n", "\n\n"],
  // ── Tùy chọn
  ["giữ comment bản quyền", "js", "/*! MIT */\n// x\nlet a;\n", "/*! MIT */\nlet a;\n", { keepLicense: true }],
  ["giữ @license", "js", "/** @license X */\n// x\nlet a;\n", "/** @license X */\nlet a;\n", { keepLicense: true }],
  ["xóa mọi dòng trống", "js", "a;\n\n\n// c\n\nb;\n", "a;\nb;\n", { removeBlankLines: true }],
  ["preserveLines giữ số dòng", "js", "// a\nlet x; /* b\nc */ let y;\n", "\nlet x;\n let y;\n", { preserveLines: true }],
  ["preserveColumns giữ vị trí cột", "js", "const a = 1; /* abc */ const b = 2;\n", "const a = 1;           const b = 2;\n", { preserveColumns: true }],
  // ── CSS / SCSS
  ["CSS: chuỗi chứa /* */ (khoảng trắng cuối dòng được cắt)", "css", 'a::after{content:"/* k */"} /* c */\n', 'a::after{content:"/* k */"}\n'],
  ["CSS: url(//...)", "css", "a{background:url(//cdn/x.png); /* c */}\n", "a{background:url(//cdn/x.png); }\n"],
  ["CSS: comment trong selector", "css", "a /* x */ , b{color:red}\n", "a  , b{color:red}\n"],
  ["SCSS: // và url(//)", "scss", ".a{background:url(//cdn/x.png); // i\n}\n", ".a{background:url(//cdn/x.png);\n}\n"],
  ["SCSS: // trong chuỗi", "scss", '.a{content:"http://x"; // c\n}\n', '.a{content:"http://x";\n}\n'],
  // ── HTML
  ["HTML: hai comment cùng dòng giữ thẻ ở giữa", "html", "<!-- a --><p>x</p><!-- b -->\n", "<p>x</p>\n"],
  ["HTML: comment điều kiện được giữ", "html", "<!--[if IE]><p>ie</p><![endif]-->\n<!-- x -->\n", "<!--[if IE]><p>ie</p><![endif]-->\n"],
  ["HTML: script và style bên trong", "html", "<style>/* s */a{b:c}</style><script>// z\nlet q=1; /* y */</script>\n", "<style>a{b:c}</style><script>let q=1;</script>\n"],
  ["HTML: JSON-LD không bị đụng", "html", '<script type="application/ld+json">{"u":"http://a//b"}</script><!-- c -->\n', '<script type="application/ld+json">{"u":"http://a//b"}</script>\n'],
  ["HTML: preserveLines", "html", "<!-- a\nb -->\n<p>x</p>\n", "\n\n<p>x</p>\n", { preserveLines: true }],
];

for (const [name, lang, input, expected, opts] of CASES) {
  test(`engine: ${name}`, () => {
    const out = stripComments(input, { language: lang, ...(opts || {}) });
    assert.equal(out, expected === null ? input : expected);
  });
}

test("preserveLines: số dòng đầu ra bằng số dòng đầu vào", () => {
  const src = "// a\nlet x; /* b\n c\n d */ let y;\n<!-- nope -->\n// z\n";
  const out = stripComments(src, { language: "js", preserveLines: true });
  assert.equal(out.split("\n").length, src.split("\n").length);
});

test("preserveColumns: code giữ nguyên vị trí cột", () => {
  const src = "const a = 1; /* abc */ const b = 2; // tail\nfoo(/* x */ y);\n";
  const out = stripComments(src, { language: "js", preserveColumns: true }).split("\n");
  const orig = src.split("\n");
  assert.equal(out.length, orig.length);
  assert.equal(out[0].indexOf("const b"), orig[0].indexOf("const b"));
  assert.equal(out[1].indexOf("y)"), orig[1].indexOf("y)"));
});

test("xử lý hai lần cho cùng kết quả (idempotent)", () => {
  const src = "// a\nlet x = '//'; /* b */\nconst r = /\\/\\//; // c\n";
  const once = stripComments(src, { language: "js" });
  assert.equal(stripComments(once, { language: "js" }), once);
});

// ── File hỏng / bất thường
test("comment /* không đóng: sinh cảnh báo nghiêm trọng", () => {
  const warnings = [];
  stripComments("let a;\n/* oops\nlet b;\n", { language: "js", warnings });
  assert.deepEqual(warnings.map((w) => w.code), ["unterminated-comment"]);
  assert.equal(warnings[0].line, 2);
});

test("chuỗi không đóng: cảnh báo và không thêm ký tự lạ", () => {
  const warnings = [];
  const src = 'let a = "abc // x\nlet b; // c\n';
  assert.equal(stripComments(src, { language: "js", warnings }), src);
  assert.equal(warnings[0].code, "unterminated-string");
});

test("template không đóng: không tự thêm dấu backtick", () => {
  const warnings = [];
  const src = "let a = `abc // x\nlet b;\n";
  assert.equal(stripComments(src, { language: "js", warnings }), src);
  assert.equal(warnings[0].code, "unterminated-template");
});

test("comment HTML không đóng được giữ nguyên và cảnh báo", () => {
  const warnings = [];
  const src = "<p>a</p><!-- oops <p>b</p>";
  assert.equal(stripComments(src, { language: "html", warnings }), src);
  assert.equal(warnings[0].code, "unterminated-html-comment");
});

test("comment chứa thẻ đóng (nghi JSX) sinh cảnh báo", () => {
  const warnings = [];
  stripComments('const e = <a href="x">link // not comment</a>;\n', { language: "js", warnings });
  assert.equal(warnings[0].code, "markup-in-comment");
});

test("đầu vào bất thường không làm engine ném lỗi", () => {
  for (const src of ["/*", "//", "`", "${", '"', "'", "<!--", "/", "\\", "\0", "a".repeat(10000)]) {
    for (const lang of ["js", "css", "scss", "html"]) {
      assert.doesNotThrow(() => stripComments(src, { language: lang }), `${lang}: ${JSON.stringify(src.slice(0, 20))}`);
    }
  }
});

// ── Hiệu năng (regression cho lỗi bậc hai trước đây)
test("tuyến tính: 3 MB trên một dòng minified", () => {
  let src = "";
  for (let i = 0; i < 40000; i++) src += `var a${i}=${i};/* c${i} */function f${i}(){return a${i}}/*! k */`;
  const t0 = performance.now();
  const out = stripComments(src, { language: "js" });
  assert.ok(performance.now() - t0 < 4000);
  assert.ok(!out.includes("/*"));
});

// ── Lớp an toàn
test("verifyJs: phát hiện kết quả làm hỏng cú pháp", () => {
  assert.equal(verifyJs("let a=1;\n", "let a=(;\n", "a.js").ok, false);
  assert.equal(verifyJs("let a=1; // c\n", "let a=1;\n", "a.js").ok, true);
  assert.equal(verifyJs("let a:number=1;", "let a:number=1;", "a.ts").checked, false);
});

test("readTextSafe: từ chối nhị phân, UTF-16; giữ BOM", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-s-"));
  const w = (n, b) => { const p = path.join(dir, n); fs.writeFileSync(p, b); return p; };
  assert.ok(readTextSafe(w("bin.js", Buffer.from([0x61, 0, 0x62]))).error);
  assert.ok(readTextSafe(w("u16.js", Buffer.from([0xff, 0xfe, 0x61, 0, 0x62, 0]))).error);
  assert.ok(readTextSafe(w("latin1.js", Buffer.from([0x63, 0xe9, 0x20, 0x61]))).error);
  assert.equal(readTextSafe(w("bom.js", "\uFEFFlet a;")).text.charCodeAt(0), 0xfeff);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("writeAtomic: không để lại file tạm, giữ quyền file, lỗi thì không đụng file cũ", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scc-w-"));
  const f = path.join(dir, "a.js");
  fs.writeFileSync(f, "old", { mode: 0o755 });
  writeAtomic(f, "new");
  assert.equal(fs.readFileSync(f, "utf8"), "new");
  assert.equal(fs.statSync(f).mode & 0o777, 0o755);
  assert.deepEqual(fs.readdirSync(dir), ["a.js"]);
  assert.throws(() => writeAtomic(path.join(dir, "no-such-dir", "x.js"), "x"));
  assert.equal(fs.readFileSync(f, "utf8"), "new");
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── CLI: an toàn, mã thoát, cờ bố cục
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd, env: { ...process.env, HOME: os.tmpdir(), NO_COLOR: "1" } });
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), "scc-c-"));

test("CLI: file có comment không đóng bị từ chối (mã 2, không in gì), --force vẫn xử lý", () => {
  const d = tmpdir(), f = path.join(d, "b.js");
  fs.writeFileSync(f, "let ok = 1;\n/* oops\nlet lost = 2;\n");
  const r = run([f]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /không đóng/);
  const forced = run([f, "--force"]);
  assert.equal(forced.status, 0);
  assert.equal(forced.stdout, "let ok = 1;\n");
});

test("CLI: giữ CRLF, hỗ trợ --preserve-lines và --preserve-columns", () => {
  const d = tmpdir(), f = path.join(d, "a.js");
  fs.writeFileSync(f, "let a; // c\r\nlet b; /* x */ let c;\r\n");
  assert.equal(run([f]).stdout, "let a;\r\nlet b;  let c;\r\n");
  assert.equal(run([f, "--preserve-columns"]).stdout, "let a;\r\nlet b;         let c;\r\n");
  assert.equal(run([f, "--preserve-lines"]).stdout.split("\n").length, 3);
});

test("CLI: thư mục chạy thử không ghi file, chạy thật ghi file và không để file tạm", () => {
  const d = tmpdir();
  fs.writeFileSync(path.join(d, "a.js"), "// c\nlet a;\n");
  fs.writeFileSync(path.join(d, "b.css"), "/* c */ a{b:c}\n");
  run([d, "--dry-run"]);
  assert.deepEqual(fs.readdirSync(d).sort(), ["a.js", "b.css"]);
  const r = run([d]);
  assert.equal(r.status, 0);
  assert.deepEqual(fs.readdirSync(d).sort(), ["a.clean.js", "a.js", "b.clean.css", "b.css"]);
  assert.equal(fs.readFileSync(path.join(d, "a.clean.js"), "utf8"), "let a;\n");
});

test("CLI: thư mục có file không an toàn trả mã thoát 2 nhưng vẫn xử lý file còn lại", () => {
  const d = tmpdir();
  fs.writeFileSync(path.join(d, "ok.js"), "// c\nlet a;\n");
  fs.writeFileSync(path.join(d, "bad.js"), "let x;\n/* oops\n");
  const r = run([d]);
  assert.equal(r.status, 2);
  assert.ok(fs.existsSync(path.join(d, "ok.clean.js")));
  assert.ok(!fs.existsSync(path.join(d, "bad.clean.js")));
});

test("CLI: chế độ --safe bỏ qua file có cảnh báo", () => {
  const d = tmpdir(), f = path.join(d, "s.js");
  fs.writeFileSync(f, 'let a = "abc\nlet b; // c\n');
  assert.equal(run([f]).status, 0);
  assert.equal(run([f, "--safe"]).status, 2);
});

test("CLI: ghi đè tạo backup và khôi phục nội dung gốc từ .bak", () => {
  const d = tmpdir(), f = path.join(d, "a.js");
  fs.writeFileSync(f, "// c\nlet a;\n");
  run([f, "--overwrite"]);
  assert.equal(fs.readFileSync(f, "utf8"), "let a;\n");
  assert.equal(fs.readFileSync(f + ".bak", "utf8"), "// c\nlet a;\n");
});

// ── Giới hạn đã biết (đánh dấu todo: chưa hỗ trợ, ghi lại để không quên)
test("JSX: // trong văn bản JSX không bị nhận nhầm là comment", { todo: "cần parser JSX" }, () => {
  const src = 'const e = <a href="x">link // not comment</a>; // c\n';
  assert.equal(stripComments(src, { language: "js" }), 'const e = <a href="x">link // not comment</a>;\n');
});

test("HTML: <!-- --> nằm trong giá trị thuộc tính không bị xóa", { todo: "cần tokenizer HTML" }, () => {
  const src = '<a title="<!-- x -->">t</a>\n';
  assert.equal(stripComments(src, { language: "html" }), src);
});
