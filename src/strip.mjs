import { extname } from "node:path";

const KEYWORDS = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete",
  "void", "throw", "case", "do", "else", "yield", "await",
]);

const isLicense = (c, o) =>
  (o.keepLicense && (/^\/\*!/.test(c) || /@license|@preserve/.test(c))) || !!(o._pre && o._pre.test(c));

const KW_PAREN = new Set(["if", "while", "for", "with"]);

// Ghi nhận cảnh báo (tối đa 20) để lớp bên trên quyết định có ghi file hay không
function warnAt(o, code, s, pos) {
  if (!o.warnings || o.warnings.length >= 20) return;
  o.warnings.push({ code, line: s.slice(0, pos).split("\n").length });
}

function strip(s, o) {
  let i = 0;
  let braceClosed = false;
  const n = s.length;

  // Kết quả được dựng theo từng dòng: `done` chứa các dòng đã hoàn tất,
  // `cur` là dòng đang viết. Trạng thái của dòng (ký tự cuối, có toàn khoảng
  // trắng không, bao nhiêu khoảng trắng ở cuối) được theo dõi bằng biến riêng,
  // nên không bao giờ phải đọc lại hay sao chép cả chuỗi lớn: thời gian chạy tuyến tính.
  function code(stopAtBrace) {
    const done = [];
    let cur = "", last = "", blank = true, trail = 0;
    let depth = 0, prev = "", word = "", inId = false;
    const parens = [];

    const track = (str) => {
      if (!str) return;
      last = str[str.length - 1];
      let t = 0;
      while (t < str.length && (str[str.length - 1 - t] === " " || str[str.length - 1 - t] === "\t")) t++;
      if (t === str.length) trail += t;
      else { trail = t; blank = false; }
    };
    const newLine = () => { cur = ""; last = ""; blank = true; trail = 0; };

    const emit = (str) => {
      let k = str.indexOf("\n");
      if (k < 0) { cur += str; track(str); return; }
      let from = 0;
      while (k >= 0) {
        done.push(cur + str.slice(from, k + 1));
        newLine();
        from = k + 1;
        k = str.indexOf("\n", from);
      }
      const rest = str.slice(from);
      cur += rest;
      track(rest);
    };
    const emitCh = (ch) => {
      if (ch === "\n") { done.push(cur + "\n"); newLine(); return; }
      cur += ch;
      last = ch;
      if (ch === " " || ch === "\t") trail++;
      else { trail = 0; blank = false; }
    };

    // Sau khi xóa một comment: nếu cả dòng chỉ có comment thì bỏ luôn dòng,
    // nếu comment nằm cuối dòng thì cắt khoảng trắng thừa phía trước.
    const eol = () => {
      let j = i;
      while (j < n && (s[j] === " " || s[j] === "\t")) j++;
      const nl = s[j] === "\n" ? 1 : s[j] === "\r" && s[j + 1] === "\n" ? 2 : 0;
      if (blank) {
        if (j >= n) { newLine(); return; }
        if (nl) { i = j + nl; newLine(); }
      } else if (j >= n || nl) {
        i = j;
        if (trail) {
          cur = cur.slice(0, cur.length - trail);
          trail = 0;
          last = cur.length ? cur[cur.length - 1] : "";
        }
      }
    };

    while (i < n) {
      const c = s[i], d = s[i + 1];

      // Đường nhanh: chạy qua các ký tự thường và nối cả đoạn một lần.
      if (c !== "/" && c !== '"' && c !== "'" && c !== "`" && c !== "{" && c !== "}" && c !== "\n") {
        let j = i;
        while (j < n) {
          const ch = s[j];
          if (ch === "/" || ch === '"' || ch === "'" || ch === "`" || ch === "{" || ch === "}" || ch === "\n") break;
          const cc = ch.charCodeAt(0);
          if (cc <= 32 || (cc > 127 && /\s/.test(ch))) { j++; continue; }
          if ((cc >= 48 && cc <= 57) || (cc >= 65 && cc <= 90) || (cc >= 97 && cc <= 122) || cc === 95 || cc === 36) {
            word = inId ? word + ch : ch;
            inId = true;
            prev = "a";
          } else {
            if (ch === "(") parens.push(KW_PAREN.has(word));
            if (ch === ")") { prev = parens.pop() ? "k" : ")"; word = ""; inId = false; j++; continue; }
            word = ""; inId = false; prev = ch;
          }
          j++;
        }
        const chunk = s.slice(i, j);
        cur += chunk;
        track(chunk);
        i = j;
        continue;
      }

      if (o.line && c === "/" && d === "/" && !(o.urlGuard && (s[i - 1] === ":" || s[i - 1] === "("))) {
        const start = i;
        while (i < n && s[i] !== "\n" && !(s[i] === "\r" && s[i + 1] === "\n")) i++;
        if (o._pre) {
          const text = s.slice(start, i);
          if (o._pre.test(text)) { emit(text); continue; }
        }
        if (o.stats) o.stats.comments++;
        if (o.warnings && /<\/|\/>/.test(s.slice(start, i))) warnAt(o, "markup-in-comment", s, start);
        if (o.preserveColumns) emit(" ".repeat(i - start));
        else if (!o.preserveLines) eol();
        continue;
      }

      if (c === "/" && d === "*") {
        const e = s.indexOf("*/", i + 2);
        if (e < 0) warnAt(o, "unterminated-comment", s, i);
        const end = e < 0 ? n : e + 2;
        const comment = s.slice(i, end);
        if (isLicense(comment, o)) {
          emit(comment);
          i = end;
          continue;
        }
        i = end;
        if (o.stats) o.stats.comments++;
        const after = s[i] || "";
        if (o.preserveColumns) { emit(comment.replace(/[^\r\n]/g, " ")); continue; }
        if (o.preserveLines) {
          const nls = comment.match(/\r?\n/g);
          if (nls) emit(nls.join(""));
          else if (/[\w$]/.test(last) && /[\w$]/.test(after)) { cur += " "; track(" "); }
          continue;
        }
        if (/[\w$]/.test(last) && /[\w$]/.test(after)) {
          cur += " ";
          track(" ");
          continue;
        }
        eol();
        continue;
      }

      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < n && s[j] !== c) {
          if (s[j] === "\\") j++;
          else if (s[j] === "\n" && !o.line) break;
          j++;
        }
        if (s[j] !== c) warnAt(o, "unterminated-string", s, i);
        emit(s.slice(i, j + 1));
        i = j + 1;
        prev = '"'; word = ""; inId = false;
        continue;
      }

      if (o.template && c === "`") {
        const tplStart = i;
        emit("`");
        i++;
        while (i < n && s[i] !== "`") {
          if (s[i] === "\\") { emit(s.slice(i, i + 2)); i += 2; continue; }
          if (s[i] === "$" && s[i + 1] === "{") {
            emit("${");
            i += 2;
            braceClosed = false;
            emit(code(true));
            if (braceClosed) emit("}");
            continue;
          }
          emitCh(s[i++]);
        }
        if (i < n) emit("`");
        else warnAt(o, "unterminated-template", s, tplStart);
        i++;
        prev = '"'; word = ""; inId = false;
        continue;
      }

      if (o.regex && c === "/") {
        const canStartRegex =
          prev === "" ||
          "(,=:[!&|?{};+-*%<>~^".includes(prev) ||
          prev === "k" ||
          (prev === "a" && KEYWORDS.has(word));
        if (canStartRegex) {
          let j = i + 1, inClass = false;
          while (j < n) {
            const ch = s[j];
            if (ch === "\\") j++;
            else if (ch === "[") inClass = true;
            else if (ch === "]") inClass = false;
            else if (ch === "/" && !inClass) break;
            else if (ch === "\n") break;
            j++;
          }
          if (s[j] === "/") {
            j++;
            while (j < n && /[a-z]/i.test(s[j])) j++;
            emit(s.slice(i, j));
            i = j;
            prev = '"'; word = ""; inId = false;
            continue;
          }
        }
      }

      if (stopAtBrace) {
        if (c === "{") depth++;
        else if (c === "}") {
          if (depth === 0) { i++; braceClosed = true; return done.join("") + cur; }
          depth--;
        }
      }

      emitCh(c);
      i++;
      if (c === "\n") continue;
      word = ""; inId = false; prev = c;
    }
    return done.join("") + cur;
  }

  return code(false);
}

export function stripCss(source, opts = {}) {
  return strip(source, { ...opts, line: false, template: false, regex: false });
}

export function stripScss(source, opts = {}) {
  return strip(source, { ...opts, line: true, urlGuard: true, template: false, regex: false });
}

export function stripJs(source, opts = {}) {
  return strip(source, { ...opts, line: true, template: true, regex: true });
}

export function stripHtml(source, opts = {}) {
  const held = [];
  let s = source.replace(
    /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi,
    (_, tag, attrs, body) => {
      const isData = /type\s*=\s*["']?(text\/(template|html|x-)|application\/(json|ld\+json))/i.test(attrs);
      const result =
        tag.toLowerCase() === "style"
          ? (/lang\s*=\s*["']?(scss|less|sass)/i.test(attrs) ? stripScss : stripCss)(body, opts)
        : isData ? body
        : stripJs(body, opts);
      held.push(`<${tag}${attrs}>${result}</${tag}>`);
      return `\u0001${held.length - 1}\u0001`;
    }
  );

  { const last = s.lastIndexOf("<!--"); if (last >= 0 && s.indexOf("-->", last + 4) < 0) warnAt(opts, "unterminated-html-comment", s, last); }
  const keep = (c) =>
    /^<!--\[if|^<!\[endif|^<!--!/.test(c) || !!(opts._pre && opts._pre.test(c)) ||
    (opts.keepLicense && /@license|@preserve/.test(c));

  const layout = opts.preserveLines || opts.preserveColumns;
  const drop = (text) => {
    if (opts.stats) opts.stats.comments++;
    if (opts.preserveColumns) return text.replace(/[^\r\n]/g, " ");
    if (opts.preserveLines) return (text.match(/\r?\n/g) || []).join("");
    return "";
  };
  if (!layout) s = s.replace(/^[ \t]*(<!--(?:(?!-->)[\s\S])*-->)[ \t]*(?:\r?\n|$)/gm, (m, c) => (keep(c) ? m : drop(c)));
  s = s.replace(/<!--[\s\S]*?-->/g, (c) => (keep(c) ? c : drop(c)));
  return s.replace(/\u0001(\d+)\u0001/g, (_, k) => held[+k]);
}

export function detectLanguage(source, filename = "") {
  const ext = extname(filename).toLowerCase();
  if ([".html", ".htm", ".vue", ".svelte"].includes(ext)) return "html";
  if (ext === ".css") return "css";
  if ([".scss", ".less"].includes(ext)) return "scss";
  if ([".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx"].includes(ext)) return "js";

  const t = source.trim();
  if (/^<(!doctype|html|head|body|div|section|main|!--|script|style|[a-z][\w-]*[\s>])/i.test(t)) return "html";
  if (
    !/\b(function|const|let|var|=>|import|export|return|class)\b/.test(t) &&
    /[^{}]+\{[^{}]*:[^{}]*\}/.test(t)
  ) return "css";
  return "js";
}

/**
 * @param {string} source
 * @param {{ language?: "html"|"css"|"scss"|"js", filename?: string, stats?: {comments:number},
 *           keepLicense?: boolean, removeBlankLines?: boolean }} [opts]
 */
// "TODO" giữ mọi comment chứa chuỗi đó; "/regex/i" dùng biểu thức chính quy
export function compilePreserve(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const parts = list.map((p) => {
    const m = /^\/(.+)\/([gimsuy]*)$/.exec(p);
    return m ? `(?:${m[1]})` : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  try { return new RegExp(parts.join("|")); } catch { return null; }
}

export function stripComments(source, optsIn = {}) {
  const opts = optsIn.preserve && optsIn.preserve.length ? { ...optsIn, _pre: compilePreserve(optsIn.preserve) } : optsIn;
  const lang = opts.language ?? detectLanguage(source, opts.filename);
  const fn = { html: stripHtml, css: stripCss, scss: stripScss, js: stripJs }[lang] ?? stripJs;
  const bom = source.charCodeAt(0) === 0xfeff;
  const text = bom ? source.slice(1) : source;
  let out = fn(text, opts).replace(/[ \t]+(?=\r?$)/gm, "");
  if (opts.removeBlankLines && !opts.preserveLines && !opts.preserveColumns) {
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    const nl = crlf > lf ? "\r\n" : "\n"; // theo kiểu xuống dòng chiếm đa số
    out = out.replace(/(^|\n)(?:[ \t]*\r?\n)+/g, "$1").replace(/\s*$/, (m) => (m ? nl : ""));
  }
  return bom ? "\uFEFF" + out : out;
}
