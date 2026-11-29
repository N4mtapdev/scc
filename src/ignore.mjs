// Bộ lọc kiểu .gitignore (tập con hay dùng): #, !, dấu / đầu và cuối, *, **, ?, [abc].
const esc = (c) => c.replace(/[.+^${}()|\\]/g, "\\$&");

export function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length;) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const atStart = i === 0 || glob[i - 1] === "/";
        if (atStart && glob[i + 2] === "/") { re += "(?:.*/)?"; i += 3; continue; }
        re += ".*"; i += 2; continue;
      }
      re += "[^/]*"; i++; continue;
    }
    if (c === "?") { re += "[^/]"; i++; continue; }
    if (c === "[") {
      const j = glob.indexOf("]", i + 2);
      if (j > 0) {
        let cls = glob.slice(i + 1, j);
        if (cls[0] === "!") cls = "^" + cls.slice(1);
        re += `[${cls.replace(/\\/g, "\\\\")}]`;
        i = j + 1;
        continue;
      }
    }
    if (c === "\\" && i + 1 < glob.length) { re += esc(glob[i + 1]); i += 2; continue; }
    re += esc(c);
    i++;
  }
  return re;
}

export function parseIgnore(text) {
  const rules = [];
  for (let line of String(text).split(/\r?\n/)) {
    line = line.replace(/\s+$/, "");
    if (!line || line.startsWith("#")) continue;
    let neg = false;
    if (line.startsWith("!")) { neg = true; line = line.slice(1); }
    else if (line.startsWith("\\#") || line.startsWith("\\!")) line = line.slice(1);
    let dirOnly = false;
    if (line.endsWith("/")) { dirOnly = true; line = line.slice(0, -1); }
    if (!line) continue;
    const anchored = line.includes("/");
    if (line.startsWith("/")) line = line.slice(1);
    const body = globToRegex(line);
    rules.push({ re: new RegExp(anchored ? `^${body}$` : `^(?:.*/)?${body}$`), neg, dirOnly });
  }
  return rules;
}

// Nhiều lớp luật, mỗi lớp áp dụng cho thư mục chứa file ignore của nó (như git).
export class IgnoreSet {
  constructor() { this.layers = []; }
  add(base, rules) { if (rules.length) this.layers.push({ base, rules }); }
  ignored(rel, isDir) {
    let result = false;
    for (const { base, rules } of this.layers) {
      let sub;
      if (!base) sub = rel;
      else if (rel.startsWith(base + "/")) sub = rel.slice(base.length + 1);
      else continue;
      for (const r of rules) {
        if (r.dirOnly && !isDir) continue;
        if (r.re.test(sub)) result = !r.neg;
      }
    }
    return result;
  }
}
