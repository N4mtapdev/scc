// Cấu hình theo dự án (.sccrc.json): kiểm tra hợp lệ, preset, tìm file từ thư mục hiện tại đi lên.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PRESETS = {
  safe: { safeMode: true, verify: "full", backup: true, keepLicense: true, output: "suffix" },
  balanced: { safeMode: false, verify: "auto", backup: true, keepLicense: false },
  aggressive: { removeBlankLines: true, keepLicense: false, safeMode: false, preserveLines: false, preserveColumns: false, verify: "auto" },
  minimal: { preserveLines: true, preserveColumns: true, keepLicense: true, removeBlankLines: false, safeMode: true },
};

const BOOL = (v) => (typeof v === "boolean" ? null : "phải là true hoặc false");
const ENUM = (...vals) => (v) => (vals.includes(v) ? null : `phải là một trong: ${vals.join(", ")}`);
const NUM = (min, max) => (v) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? null : `phải là số từ ${min} đến ${max}`);
const STRS = (v) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? null : "phải là mảng chuỗi");

export const SCHEMA = {
  preset: ENUM(...Object.keys(PRESETS)),
  keepLicense: BOOL, removeBlankLines: BOOL, preserveLines: BOOL, preserveColumns: BOOL,
  safeMode: BOOL, backup: BOOL, notify: BOOL, useGitignore: BOOL,
  verify: ENUM("auto", "full", "off"),
  output: ENUM("suffix", "overwrite", "dir"),
  maxMB: NUM(0, 1024), safeThreshold: NUM(0, 1000), shrinkWarn: NUM(0, 1),
  exclude: STRS, preserve: STRS,
  theme: ENUM("aurora", "forest", "sunset", "ocean", "rose", "mono"),
  icons: ENUM("emoji", "plain"),
};
export const CONFIG_KEYS = Object.keys(SCHEMA);

// Trả về { values, errors }. Giá trị hợp lệ được giữ lại, khóa lạ hoặc sai kiểu được báo lỗi.
export function validateConfig(obj) {
  const errors = [];
  const values = {};
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { values, errors: ["nội dung phải là một đối tượng JSON {...}"] };
  for (const [k, v] of Object.entries(obj)) {
    if (!(k in SCHEMA)) { errors.push(`khóa không hợp lệ "${k}"`); continue; }
    const e = SCHEMA[k](v);
    if (e) errors.push(`"${k}" ${e}`);
    else values[k] = v;
  }
  return { values, errors };
}

// preset đặt giá trị nền, các khóa khác trong cùng nguồn ghi đè lên
export function expandPreset(values) {
  const { preset, ...rest } = values;
  return preset && PRESETS[preset] ? { ...PRESETS[preset], ...rest } : rest;
}

export function findProjectConfig(startDir) {
  const home = os.homedir();
  let dir = path.resolve(startDir);
  for (;;) {
    const f = path.join(dir, ".sccrc.json");
    if (fs.existsSync(f)) return f;
    const parent = path.dirname(dir);
    if (parent === dir || dir === home) return null;
    dir = parent;
  }
}

export function loadProjectConfig(startDir) {
  const file = findProjectConfig(startDir);
  if (!file) return { file: null, values: {}, errors: [] };
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { return { file, values: {}, errors: [`JSON không hợp lệ: ${e.message}`] }; }
  const { values, errors } = validateConfig(raw);
  return { file, values: errors.length ? {} : expandPreset(values), errors };
}
