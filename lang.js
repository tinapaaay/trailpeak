// English or Filipino (TP-046, ADR-021). The pages are written in English. When Filipino is chosen, this
// swaps each sentence for its entry in lang-fil.js, also in text the page adds later. A sentence with no
// entry stays in English. Only text nodes and four attributes are ever written, never HTML (ADR-014).
// Load it in <head>, and call TpLang.start() right after the footer: the page's own words are translated
// before the scripts that load trips, so there's no flash of English while they wait for the network.
const LANG_KEY = "trailpeak.lang", LANGS = { en: "English", fil: "Filipino" };
const LANG = (() => { try { return localStorage.getItem(LANG_KEY) === "fil" ? "fil" : "en"; } catch { return "en"; } })();
function setLang(lang) { try { localStorage.setItem(LANG_KEY, lang); } catch { /* storage blocked: stays in English */ } }

const TpLang = (() => {
  const SKIP = "script,style,svg,textarea,[translate=no]", ATTRS = ["aria-label", "placeholder", "title", "alt"];
  // Elements that sit inside a sentence. Anything else (a list, a select…) is translated on its own.
  const INLINE = new Set(["A", "B", "STRONG", "EM", "I", "SPAN", "TIME", "SMALL", "BUTTON", "ABBR", "CODE", "BR", "S", "SUB", "SUP"]);
  const flat = s => s.replace(/\s+/g, " "), hasText = n => /[A-Za-z]/.test(n.textContent);
  // A < or > someone typed is swapped out while a sentence is looked up, so it's never taken for a <0> marker.
  const hide = s => s.replace(/</g, "\uE000").replace(/>/g, "\uE001"), show = s => s.replace(/\uE000/g, "<").replace(/\uE001/g, ">");
  let exact = new Map(), patterns = [];
  // An entry's {name} parts match anything: "Hold until {time}" -> "Hanggang {time}".
  // The names below match numbers only, so a trip called "Pro max" is left alone.
  const NUMBER = /^(n|m|h|km|max|total)$/;
  function load(entries) {
    for (const [en, fil] of Object.entries(entries)) {
      if (!/\{\w+\}/.test(en)) { exact.set(en, fil); continue; }
      const names = [], re = en.split(/(\{\w+\})/).map(p => /^\{\w+\}$/.test(p) ? (names.push(p.slice(1, -1)), NUMBER.test(p.slice(1, -1)) ? "([\\d.,]+)" : "([^<>]+?)") : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("");
      patterns.push({ re: new RegExp(`^${re}$`), names, fil, size: en.replace(/\{\w+\}/g, "").length });
    }
    patterns.sort((a, b) => b.size - a.size);   // the most specific sentence wins
  }
  function say(en) {
    if (exact.has(en)) return exact.get(en);
    for (const p of patterns) { const m = p.re.exec(en); if (m) return p.fil.replace(/\{(\+?)(\w+)\}/g, (all, plus, name) => { const v = m[p.names.indexOf(name) + 1]; return plus ? phrase(v) : v; }); }
    return null;
  }
  // {+name} in a translation: the value has its own entry too, whole or as a list ("1 joiner's name, the emergency contact").
  const phrase = v => say(v) ?? v.split(", ").map(x => say(x) ?? x).join(", ");
  // A sentence as one string: its words, with <0>…</0> for each inline element that holds words and <0/> for
  // an icon or a control, so a translation can put them in another order. `parts` are those elements.
  function read(nodes) {
    const parts = []; let key = "";
    for (const n of nodes) {
      if (n.nodeType === 3) key += hide(n.data);
      else if (n.nodeType === 1) { const i = parts.push(n) - 1; key += INLINE.has(n.tagName) && !n.matches(SKIP) && hasText(n) ? `<${i}>${flat(hide(n.textContent)).trim()}</${i}>` : `<${i}/>`; }
    }
    return { key: flat(key).trim(), parts };
  }
  let missing = null;   // tests set this to collect what has no entry
  function block(el) {
    if (el.matches(SKIP)) return;
    let nodes = [...el.childNodes].filter(n => n.nodeType === 1 || n.nodeType === 3);
    if (!nodes.some(n => n.nodeType === 3 && hasText(n))) { nodes.forEach(n => { if (n.nodeType === 1) block(n); }); return; }
    // Icons and controls at either end aren't part of the sentence.
    const edge = n => n.nodeType === 3 ? !n.data.trim() : !INLINE.has(n.tagName) || n.matches(SKIP) || !n.textContent.trim();
    while (nodes.length && edge(nodes[0])) { if (nodes[0].nodeType === 1) block(nodes[0]); nodes.shift(); }
    while (nodes.length && edge(nodes.at(-1))) { if (nodes.at(-1).nodeType === 1) block(nodes.at(-1)); nodes.pop(); }
    const { key, parts } = read(nodes), fil = say(key);
    if (fil === null) {
      missing?.(key, el);
      nodes.forEach(n => {   // no entry for the whole sentence: try its pieces
        if (n.nodeType === 1) block(n);
        else if (nodes.length > 1 && hasText(n)) { const t = say(flat(hide(n.data)).trim()); if (t !== null) n.data = n.data.match(/^\s*/)[0] + show(t) + n.data.match(/\s*$/)[0]; }
      });
      return;
    }
    if (el.tagName === "OPTION" && !el.hasAttribute("value")) el.setAttribute("value", el.value);   // what gets saved doesn't change
    if (nodes.length === 1) { const n = nodes[0], t = n.data.match(/^\s*/)[0] + show(fil) + n.data.match(/\s*$/)[0]; if (n.data !== t) n.data = t; return; }
    const end = nodes.at(-1).nextSibling, lead = nodes[0].nodeType === 3 ? nodes[0].data.match(/^\s*/)[0] : "", out = [lead], used = new Set();
    for (const p of fil.split(/(<\d+\/>|<\d+>[^<]*<\/\d+>)/)) {
      const m = /^<(\d+)(?:\/>|>([^<]*)<)/.exec(p);
      if (!m) { out.push(show(p)); continue; }
      const child = parts[Number(m[1])]; used.add(child);
      if (m[2] !== undefined) { if (child.childElementCount) block(child); else child.textContent = show(m[2]); } else block(child);
      out.push(child);
    }
    parts.forEach(c => { if (!used.has(c)) out.push(c); });   // never lose a button or a link
    nodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
    out.forEach(n => el.insertBefore(typeof n === "string" ? document.createTextNode(n) : n, end));
  }
  function attrs(el) {
    if (el.closest("[translate=no]")) return;
    for (const a of ATTRS) { const v = el.getAttribute(a); if (!v || !/[A-Za-z]/.test(v)) continue; const t = say(flat(hide(v)).trim()); if (t === null) missing?.(flat(v).trim(), el, a); else if (show(t) !== v) el.setAttribute(a, show(t)); }
  }
  // The outermost element whose own words include this node, so a sentence is always read whole.
  function sentence(node) {
    let el = node.nodeType === 1 ? node : node.parentElement, top = el;
    while (el && INLINE.has(el.tagName) && el.parentElement) { el = el.parentElement; if ([...el.childNodes].some(n => n.nodeType === 3 && hasText(n))) top = el; }
    return top;
  }
  function tree(el) { if (!el.isConnected || el.closest(SKIP)) return; block(el); attrs(el); el.querySelectorAll(ATTRS.map(a => `[${a}]`).join()).forEach(attrs); }
  const watch = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS };
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(list => {
    const seen = new Set();
    if (list.some(m => m.target.nodeName === "TITLE" || m.target.parentNode?.nodeName === "TITLE")) title();
    for (const m of list) if (m.type === "attributes") attrs(m.target); else if (m.target.isConnected && !document.head.contains(m.target) && !(m.type === "childList" && !m.addedNodes.length)) seen.add(sentence(m.target));
    seen.forEach(el => { if (el && ![...seen].some(o => o && o !== el && o.contains(el))) tree(el); });
    observer.takeRecords();   // our own changes
  });
  const title = () => { const t = say(hide(document.title)); if (t !== null && show(t) !== document.title) document.title = show(t); };
  function start() {
    switcher();
    if (LANG === "en" || !patterns.length) return;   // no dictionary (offline, blocked): the page stays in English
    document.querySelectorAll("[data-lang-note]").forEach(el => { el.hidden = false; });
    tree(document.body); title();
    observer?.observe(document.documentElement, watch);
  }
  return { load, say, start, tree, onMissing: fn => { missing = fn; } };
})();

// The switch: in the header while signed out, in the account menu (auth.js) and in the footer. Each button
// is named in the language it leads to, so people can find it when they can't read the page.
const OTHER = LANG === "en" ? "fil" : "en";
function langButton(cls) {
  const b = document.createElement("button");
  b.type = "button"; b.className = cls; b.lang = OTHER; b.dataset.setLang = OTHER;
  b.setAttribute("translate", "no"); b.textContent = LANGS[OTHER];
  return b;
}
function switcher() {
  document.querySelector(".header-actions")?.prepend(langButton("btn btn-secondary label-caps lang-btn"));
  const p = document.createElement("p");
  p.className = "lang-row"; p.append(langButton("link-btn"));
  document.querySelector(".footer .wrap")?.append(p);
}
if (typeof document !== "undefined") {
  // The page opens again in the other language, so say so first when something was typed.
  let typed = false;
  document.addEventListener("input", e => { if (e.target.matches?.("form input, form textarea, #joiners input")) typed = true; });
  document.addEventListener("click", e => {
    const b = e.target.closest?.("[data-set-lang]"); if (!b) return;
    if (typed && !confirm(LANG === "en" ? "Changing the language reloads this page and clears what you typed. Continue?" : "Magre-reload ang page kapag pinalitan ang wika, at mabubura ang na-type mo. Ituloy?")) return;
    setLang(b.dataset.setLang); location.reload();
  });
  if (LANG === "fil") {
    document.documentElement.lang = "fil";
    // Written while the page is still loading, so the dictionary is ready before anything is shown.
    const help = /\/(faq|terms|privacy)(\.html)?$/.test(location.pathname);
    document.write(`<script src="lang-fil.js"><\/script>${help ? '<script src="lang-fil-help.js"><\/script>' : ""}`);
  }
}
