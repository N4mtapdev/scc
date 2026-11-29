// Phiên chạy: nhật ký mỗi lần xử lý, dùng để khôi phục an toàn (so mã băm) và tiếp tục lần chạy dở.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const sessionDir = () => path.join(os.homedir(), ".strip-comments", "sessions");
export const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

const KEEP = 20;
const CFG_KEYS = [
  "output", "backup", "keepLicense", "removeBlankLines", "preserveLines", "preserveColumns", "preserve",
  "verify", "safeMode", "safeThreshold", "shrinkWarn", "maxMB",
];
const p2 = (n) => String(n).padStart(2, "0");

export function newSession(root, cfg, files) {
  const d = new Date();
  const id = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}-${crypto.randomBytes(2).toString("hex")}`;
  const snap = {};
  for (const k of CFG_KEYS) if (cfg[k] !== undefined) snap[k] = cfg[k];
  return { id, t: Date.now(), root: path.resolve(root), status: "running", cfg: snap, files: files.map((f) => path.resolve(f)), done: [], restored: [] };
}

function prune() {
  try {
    const names = fs.readdirSync(sessionDir()).filter((n) => n.endsWith(".json")).sort().reverse();
    for (const n of names.slice(KEEP)) fs.rmSync(path.join(sessionDir(), n), { force: true });
  } catch { /* bỏ qua */ }
}

export function saveSession(s) {
  fs.mkdirSync(sessionDir(), { recursive: true });
  const file = path.join(sessionDir(), `${s.id}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, file);
  prune();
}

export function listSessions() {
  let names = [];
  try { names = fs.readdirSync(sessionDir()).filter((n) => n.endsWith(".json")).sort().reverse(); } catch { return []; }
  const out = [];
  for (const n of names) {
    try { out.push(JSON.parse(fs.readFileSync(path.join(sessionDir(), n), "utf8"))); } catch { /* bỏ qua file hỏng */ }
  }
  return out;
}

// "last" hoặc một mã phiên (hoặc phần đầu của mã)
export function findSession(idOrLast) {
  const all = listSessions();
  if (!idOrLast || idOrLast === "last") return all[0] || null;
  return all.find((s) => s.id === idOrLast || s.id.startsWith(idOrLast)) || null;
}

export function remainingFiles(s) {
  const done = new Set(s.done.map((d) => d.f));
  return s.files.filter((f) => !done.has(f));
}

// Phiên dở dang gần nhất (đang chạy hoặc bị hủy, còn file chưa xử lý), trong 7 ngày
export function unfinishedSession() {
  const limit = Date.now() - 7 * 24 * 3600 * 1000;
  return listSessions().find((s) => s.status !== "done" && s.t > limit && remainingFiles(s).length > 0) || null;
}

export const STATE_TEXT = {
  safe: "chưa đổi sau khi xử lý",
  modified: "ĐÃ SỬA sau khi xử lý",
  "already-original": "đã là bản gốc",
  "file-missing": "file không còn",
  "bak-missing": "mất file backup",
  "bak-changed": "backup bị sửa",
  "no-backup": "không có backup",
};

// Đánh giá có nên khôi phục một mục không, dựa trên mã băm lúc xử lý
export function classifyEntry(e) {
  if (!e.bak) return { state: "no-backup" };
  let bak;
  try { bak = fs.readFileSync(e.bak); } catch { return { state: "bak-missing" }; }
  if (sha256(bak) !== e.hashBefore) return { state: "bak-changed" };
  let cur;
  try { cur = fs.readFileSync(e.f); } catch { return { state: "file-missing", restorable: true }; }
  const h = sha256(cur);
  if (h === e.hashBefore) return { state: "already-original" };
  if (h === e.hashAfter) return { state: "safe", restorable: true };
  return { state: "modified", restorable: true, risky: true };
}
