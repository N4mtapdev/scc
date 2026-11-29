#!/usr/bin/env node
// Tạo gói phát hành: zip, tar.gz, bản gộp scc.mjs, SHA256SUMS và ghi chú phát hành (từ CHANGELOG.md).
//   node scripts/release.mjs                chỉ tạo file trong thư mục release/
//   node scripts/release.mjs --publish      thêm: tạo GitHub Release bằng gh (cần gh và đã git push)
//   --skip-tests                            bỏ qua bước chạy test
//   --root <thư mục>                        đóng gói một cây mã nguồn khác (kèm --as-released)
//   --as-released                           bỏ qua kiểm tra dist/phiên bản/test, dùng để đóng gói lại bản đã phát hành
//   --notes-from <file>                     lấy ghi chú từ CHANGELOG ở nơi khác (không đưa vào gói)
//   --note <chữ>                            thêm một dòng lưu ý ở đầu ghi chú phát hành
//   --ref <nhánh>                           nhánh ghi trong link cài đặt của ghi chú (mặc định: số phiên bản, vd 1.0.0)
//   --out <thư mục>                         nơi ghi file (mặc định release/)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundle } from "./build.mjs";

let ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/* ───────────── ZIP viết tay (deflate, giữ quyền thực thi, tên UTF-8) ───────────── */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

// entries: [{ name, data: Buffer, mode, mtime: Date }]
export function makeZip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const deflated = zlib.deflateRawSync(e.data, { level: 9 });
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(e.data), t = dosTime(e.mtime), d = dosDate(e.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8); local.writeUInt16LE(t, 10); local.writeUInt16LE(d, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    central.push({ name, method, t, d, crc, csize: body.length, usize: e.data.length, mode: e.mode, offset });
    offset += local.length + name.length + body.length;
  }
  const cdStart = offset;
  for (const c of central) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE((3 << 8) | 20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8);
    h.writeUInt16LE(c.method, 10); h.writeUInt16LE(c.t, 12); h.writeUInt16LE(c.d, 14);
    h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.usize, 24);
    h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE(((0o100000 | (c.mode & 0o777)) << 16) >>> 0, 38);
    h.writeUInt32LE(c.offset, 42);
    parts.push(h, c.name);
    offset += h.length + c.name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(offset - cdStart, 12); end.writeUInt32LE(cdStart, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

// Đọc lại ZIP và kiểm tra CRC từng mục. Trả về { ok, entries: [{ name, mode, size, crcOk }] }
export function verifyZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { ok: false, entries: [] };
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return { ok: false, entries };
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const mode = (buf.readUInt32LE(p + 38) >>> 16) & 0o777, offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(offset + 26), lExtraLen = buf.readUInt16LE(offset + 28);
    const start = offset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + csize);
    let data;
    try { data = method === 8 ? zlib.inflateRawSync(raw) : raw; } catch { data = null; }
    entries.push({ name, mode, size: data ? data.length : 0, crcOk: !!data && crc32(data) === crc });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: entries.length > 0 && entries.every((e) => e.crcOk), entries };
}

/* ───────────── thu thập file ───────────── */
const SKIP_DIR = new Set([".git", "node_modules", "release", "stripped"]);
const SKIP_FILE = /(\.clean\.|\.bak$|^\.scc-test-|\.DS_Store$)/;

function listFiles(root) {
  const g = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8" });
  if (g.status === 0 && g.stdout) {
    const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim() !== "";
    return { files: g.stdout.split("\0").filter(Boolean).filter((f) => fs.existsSync(path.join(root, f))).sort(), source: dirty ? "git (có thay đổi chưa commit)" : "git", dirty };
  }
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name); }
      else if (e.isFile() && !SKIP_FILE.test(e.name)) out.push(rel ? `${rel}/${e.name}` : e.name);
    }
  };
  walk(root, "");
  return { files: out.sort(), source: "thư mục làm việc", dirty: false };
}

/* ───────────── ghi chú phát hành từ CHANGELOG ───────────── */
export function changelogSection(text, version) {
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (i < 0) return null;
  let j = lines.findIndex((l, k) => k > i && /^## /.test(l));
  if (j < 0) j = lines.length;
  return lines.slice(i + 1, j).join("\n").trim();
}

function repoSlug(pkg) {
  const m = /github\.com[/:]([^/]+\/[^/.]+)/.exec(pkg.repository?.url || "");
  return m ? m[1] : null;
}

/* ───────────── chương trình chính ───────────── */
async function main() {
  const args = process.argv.slice(2);
  const publish = args.includes("--publish");
  const skipTests = args.includes("--skip-tests");
  const asReleased = args.includes("--as-released");
  const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
  const ri = args.indexOf("--root");
  if (ri >= 0) ROOT = path.resolve(args[ri + 1]);
  const oi = args.indexOf("--out");
  const OUT = path.resolve(ROOT, oi >= 0 ? args[oi + 1] : "release");
  const die = (m) => { console.error(`✘ ${m}`); process.exit(1); };
  const ok = (m) => console.log(`✔ ${m}`);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const VER = pkg.version, TAG = `v${VER}`, PREFIX = `scc-${TAG}`;
  console.log(`Phát hành Strip Comments ${TAG}\n`);

  // 1) Kiểm tra trước khi phát hành
  const distFile = path.join(ROOT, "dist", "scc.mjs");
  const hasDist = fs.existsSync(distFile);
  if (!hasDist && !asReleased) die("thiếu dist/scc.mjs");
  const cli = fs.readFileSync(path.join(ROOT, "bin", "cli.mjs"), "utf8");
  if (!cli.includes(`const VERSION = "${VER}"`)) die(`VERSION trong bin/cli.mjs không khớp package.json (${VER})`);
  ok(`phiên bản ${VER} khớp ở package.json và bin/cli.mjs`);
  if (!asReleased) {
    if (!hasDist || fs.readFileSync(distFile, "utf8") !== bundle()) die("dist/scc.mjs chưa mới nhất. Chạy: node scripts/build.mjs");
    ok("dist/scc.mjs đúng với mã nguồn");
  } else console.log("· bỏ qua kiểm tra bản gộp (--as-released)");
  const notesFile = arg("--notes-from") ? path.resolve(arg("--notes-from")) : path.join(ROOT, "CHANGELOG.md");
  const fromChangelog = fs.existsSync(notesFile) ? changelogSection(fs.readFileSync(notesFile, "utf8"), VER) : null;
  if (!fromChangelog) die(`CHANGELOG.md chưa có mục "## ${VER}"`);
  ok("CHANGELOG.md có ghi chú cho phiên bản này");
  // Ghi chú phát hành viết tay (docs/releases/<tag>.md) được ưu tiên hơn mục CHANGELOG
  const handNotes = path.join(ROOT, "docs", "releases", `${TAG}.md`);
  const notesBody = fs.existsSync(handNotes) ? fs.readFileSync(handNotes, "utf8").trim() : fromChangelog;
  if (fs.existsSync(handNotes)) ok(`dùng ghi chú viết tay docs/releases/${TAG}.md`);
  if (!skipTests && !asReleased) {
    const t = spawnSync(process.execPath, ["--test"], { cwd: ROOT, encoding: "utf8" });
    if (t.status !== 0) { console.error(t.stdout.split("\n").filter((l) => /^not ok|# (tests|pass|fail)/.test(l) && !/# TODO/.test(l)).join("\n")); die("test chưa đạt, dừng phát hành"); }
    ok(`test đạt (${/# pass (\d+)/.exec(t.stdout)?.[1] || "?"} test)`);
  } else console.log("· bỏ qua test (--skip-tests)");

  // 2) Thu thập file
  const { files, source, dirty } = listFiles(ROOT);
  if (dirty) console.log("▲ Có thay đổi chưa commit: gói được tạo từ thư mục làm việc, nhớ commit và push trước khi --publish");
  ok(`${files.length} file (nguồn: ${source})`);

  // 3) Tạo file
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const entries = files.map((f) => {
    const p = path.join(ROOT, f), st = fs.statSync(p);
    const exec = /\.sh$/.test(f) || f === "bin/cli.mjs";
    return { name: `${PREFIX}/${f}`, data: fs.readFileSync(p), mode: exec ? 0o755 : 0o644, mtime: st.mtime };
  });
  const zipPath = path.join(OUT, `${PREFIX}.zip`);
  const zipBuf = makeZip(entries);
  fs.writeFileSync(zipPath, zipBuf);
  const v = verifyZip(fs.readFileSync(zipPath));
  if (!v.ok) die("ZIP vừa tạo không vượt qua kiểm tra CRC");
  ok(`${path.basename(zipPath)} (${v.entries.length} mục, đã kiểm tra CRC)`);

  const assets = [zipPath];
  if (spawnSync("tar", ["--version"], { stdio: "ignore" }).status === 0) {
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), "scc-rel-"));
    for (const e of entries) {
      const dest = path.join(stage, e.name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, e.data, { mode: e.mode });
    }
    const tgz = path.join(OUT, `${PREFIX}.tar.gz`);
    const r = spawnSync("tar", ["-czf", tgz, "-C", stage, PREFIX]);
    fs.rmSync(stage, { recursive: true, force: true });
    if (r.status === 0) { assets.push(tgz); ok(`${path.basename(tgz)}`); }
  } else console.log("· không có lệnh tar nên bỏ qua .tar.gz");

  if (hasDist) {
    const single = path.join(OUT, `${PREFIX}.mjs`);
    fs.copyFileSync(distFile, single);
    assets.push(single);
    ok(`${PREFIX}.mjs (bản gộp một file, chạy bằng node ${PREFIX}.mjs)`);
  } else console.log("· bản này không có bản gộp một file");

  const sums = assets.map((a) => `${crypto.createHash("sha256").update(fs.readFileSync(a)).digest("hex")}  ${path.basename(a)}`).join("\n") + "\n";
  const sumsPath = path.join(OUT, `SHA256SUMS-${TAG}.txt`);
  fs.writeFileSync(sumsPath, sums);
  assets.push(sumsPath);
  ok(`SHA256SUMS-${TAG}.txt`);

  const slug = repoSlug(pkg);
  const note = arg("--note");
  const hasInstallers = !!slug && fs.existsSync(path.join(ROOT, "run.sh")) && fs.existsSync(path.join(ROOT, "install.sh"));
  const fence = "```";
  let install = "## Cài đặt\n\n";
  const REF = arg("--ref") || VER; // tên nhánh của phiên bản này, dùng trong link cài đặt của ghi chú
  const raw = (ref, f) => `https://raw.githubusercontent.com/${slug}/${ref}/${f}`;
  if (hasInstallers) install += `Dùng đúng phiên bản này (nhánh \`${REF}\`):\n\n${fence}bash\nSCC_BRANCH=${REF} bash <(curl -fsSL ${raw(REF, "run.sh")})   # chạy ngay, không cài\ncurl -fsSL ${raw(REF, "install.sh")} | SCC_BRANCH=${REF} bash   # cài hẳn\n${fence}\n\nLuôn dùng bản mới nhất (nhánh \`main\`):\n\n${fence}bash\nbash <(curl -fsSL ${raw("main", "run.sh")})\n${fence}\n\n`;
  if (hasDist) install += `Hoặc tải \`${PREFIX}.mjs\` bên dưới rồi chạy \`node ${PREFIX}.mjs\`. `;
  else install += `Giải nén \`${PREFIX}.zip\` (hoặc \`.tar.gz\`) rồi chạy bằng Node.js 18 trở lên:\n\n${fence}bash\nnode bin/cli.mjs            # mở menu\nnode bin/cli.mjs file.js    # xử lý một file\n${fence}\n\n`;
  install += `Kiểm tra toàn vẹn bằng \`SHA256SUMS-${TAG}.txt\`:\n\n${fence}bash\nsha256sum -c SHA256SUMS-${TAG}.txt\n${fence}\n`;
  const notes = `# Strip Comments ${TAG}\n\n${note ? `> ${note}\n\n` : ""}${notesBody}\n\n${install}`;
  const notesPath = path.join(OUT, `RELEASE_NOTES-${TAG}.md`);
  fs.writeFileSync(notesPath, notes);
  ok(`RELEASE_NOTES-${TAG}.md`);

  console.log(`\nĐã tạo trong ${path.relative(process.cwd(), OUT) || "."}:`);
  for (const a of [...assets, notesPath]) console.log(`  ${path.basename(a).padEnd(32)} ${(fs.statSync(a).size / 1024).toFixed(1)} KB`);

  // 4) Đăng lên GitHub
  const cmd = `gh release create ${TAG} ${assets.map((a) => path.relative(process.cwd(), a)).join(" ")} --title "Strip Comments ${TAG}" --notes-file ${path.relative(process.cwd(), notesPath)}`;
  if (!publish) {
    console.log(`\nĐể đăng lên GitHub (sau khi đã git push):\n  node scripts/release.mjs --publish\nhoặc thủ công:\n  ${cmd}\nhoặc kéo thả các file trên vào trang Releases > Draft a new release (tag ${TAG}).`);
    return;
  }
  if (spawnSync("gh", ["--version"], { stdio: "ignore" }).status !== 0) die(`Chưa có gh. Cài (pkg install gh) và gh auth login, hoặc chạy thủ công:\n  ${cmd}`);
  const r = spawnSync("gh", ["release", "create", TAG, ...assets, "--title", `Strip Comments ${TAG}`, "--notes-file", notesPath], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) die("gh release create thất bại (đã push code và tag chưa? kho đã tồn tại chưa?)");
  ok(`Đã đăng release ${TAG}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main();
