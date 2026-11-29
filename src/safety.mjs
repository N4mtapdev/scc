// Kiểm tra an toàn sau khi xóa comment: phát hiện file không an toàn để ghi.
import vm from "node:vm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const JS_EXT = new Set([".js", ".mjs", ".cjs"]);
const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Đọc file thành chuỗi UTF-8, giữ nguyên BOM. Trả về { error } nếu không an toàn để xử lý.
export function decodeSafe(buf) {
  if (buf.includes(0)) return { error: "file nhị phân (có byte NUL)" };
  try {
    return { text: DECODER.decode(buf), bytes: buf.length };
  } catch {
    return { error: "không phải UTF-8 (UTF-16 hoặc mã hóa khác), tránh làm hỏng nội dung" };
  }
}

export function readTextSafe(file) {
  return decodeSafe(fs.readFileSync(file));
}

// Dò nhanh 8 KB đầu để phát hiện file nhị phân hoặc không phải UTF-8 trước khi chạy
export function probeFile(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(8192);
    const head = buf.subarray(0, fs.readSync(fd, buf, 0, 8192, 0));
    if (head.includes(0)) return { risky: "nhị phân" };
    try { new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(head, { stream: true }); }
    catch { return { risky: "không phải UTF-8" }; }
    return { risky: null };
  } catch {
    return { risky: null };
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* bỏ qua */ } }
  }
}

// Mô tả bằng tiếng Việt cho các mã cảnh báo của engine
export const WARNING_TEXT = {
  "unterminated-comment": "comment /* không đóng, sẽ xóa đến hết file",
  "unterminated-string": "chuỗi không đóng",
  "unterminated-template": "template literal không đóng",
  "unterminated-html-comment": "comment HTML không đóng",
  "markup-in-comment": "comment chứa thẻ đóng (có thể là JSX bị nhận nhầm)",
  "large-shrink": "xóa phần lớn nội dung file (bất thường)",
};
export const CRITICAL = new Set(["unterminated-comment"]);

function parsesScript(code) {
  try { new vm.Script(code); return true; }
  catch (e) { return !(e instanceof SyntaxError); }
}

let seq = 0;
function parsesModule(code) {
  const tmp = path.join(os.tmpdir(), `scc-verify-${process.pid}-${seq++}.mjs`);
  try {
    fs.writeFileSync(tmp, code);
    return spawnSync(process.execPath, ["--check", tmp], { timeout: 15000 }).status === 0;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// So sánh khả năng biên dịch của code gốc và code đã xóa comment (chỉ cho .js/.mjs/.cjs).
// Gốc hợp lệ mà kết quả lỗi cú pháp nghĩa là engine đã làm hỏng code.
// full=true: kiểm tra cả file ESM (import/export) bằng tiến trình con, chậm hơn.
export function verifyJs(src, out, filename, { full = false } = {}) {
  if (!JS_EXT.has(path.extname(filename || "").toLowerCase())) return { checked: false };
  if (parsesScript(src)) return { checked: true, ok: parsesScript(out) };
  if (!full) return { checked: false, reason: "esm" };
  if (!parsesModule(src)) return { checked: false, reason: "original-invalid" };
  return { checked: true, ok: parsesModule(out) };
}

// Ghi file nguyên tử: ghi ra file tạm cùng thư mục rồi đổi tên, không bao giờ để file ghi dở.
export function writeAtomic(dest, data) {
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.scc-${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, data);
    try { fs.chmodSync(tmp, fs.statSync(dest).mode); } catch { /* file đích chưa tồn tại */ }
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

export function copyAtomic(from, dest) {
  writeAtomic(dest, fs.readFileSync(from));
}
