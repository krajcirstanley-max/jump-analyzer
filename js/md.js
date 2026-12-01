// Markdown for the chat's answers (2026-12-01: the chat writes like Claude, with lists, tables, links
// to its sources). Small and safe: everything is escaped first, then only these shapes become tags.
// Links open outside the app and only http(s) ones are links at all.

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(t) {
  const links = [];
  // [text](url) and bare urls are set aside first, so their text is never read as bold or a cue
  let s = esc(t).replace(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)]{1,500})\)/g, (_, txt, url) => { links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`); return `\u0000${links.length - 1}\u0000`; })
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]{3,500})/g, (_, pre, url) => { const host = url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0]; links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${host}</a>`); return `${pre}\u0000${links.length - 1}\u0000`; });
  s = s.replace(/`([^`]{1,120})`/g, '<code>$1</code>')
    .replace(/\*\*([^*]{1,200})\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]{0,200})\*/g, '$1<i>$2</i>')
    .replace(/„([^“]{1,80})“/g, '<span class="cue">„$1“</span>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => links[+i]);
}

const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());

export function md(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let para = [], list = null;
  const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flushPara(); flushList(); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); out.push(`<h4>${inline(h[2])}</h4>`); continue; }
    // a table: a header row, a |---| row, then rows
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flushPara(); flushList();
      const head = cells(line), rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      const tag = li[1] ? 'ol' : 'ul';
      if (list && list.tag !== tag) flushList();
      (list ??= { tag, items: [] }).items.push(li[2]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ` ${line.trim()}`; continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return out.join('');
}
