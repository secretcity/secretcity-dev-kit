// Evaluated in the page by preview-browser.ts; the expression's value is the promise Chrome awaits.
// oxlint-disable-next-line typescript/no-floating-promises
(async () => {
  // Any CSS colour (oklch, color-mix, rgb...) to RGBA via a 1px canvas.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map();
  const rgba = (css) => {
    if (!css || css === "none") return null;
    if (cache.has(css)) return cache.get(css);
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const value = { r, g, b, a: a / 255 };
    cache.set(css, value);
    return value;
  };
  const over = (top, bottom) => {
    const a = top.a + bottom.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const mix = (c) => (top[c] * top.a + bottom[c] * bottom.a * (1 - top.a)) / a;
    return { r: mix("r"), g: mix("g"), b: mix("b"), a };
  };
  const lum = ({ r, g, b }) => {
    const ch = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const hex = ({ r, g, b }) =>
    "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const pageBg = () => {
    const html = rgba(getComputedStyle(document.documentElement).backgroundColor);
    const body = rgba(getComputedStyle(document.body).backgroundColor);
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    if (document.documentElement.dataset.mode === "dark") bg = { r: 0, g: 0, b: 0, a: 1 };
    if (html) bg = over(html, bg);
    if (body) bg = over(body, bg);
    return bg;
  };
  const rootBg = pageBg();
  // Effective background: composite ancestor backgrounds; flag images/gradients.
  const bgOf = (el) => {
    const layers = [];
    let image = false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage && style.backgroundImage !== "none") image = true;
      const c = rgba(style.backgroundColor);
      if (c && c.a > 0) {
        layers.push({ ...c, a: c.a * Number(style.opacity || 1) });
        if (c.a >= 1) break;
      }
    }
    let bg = rootBg;
    for (const layer of layers.reverse()) bg = over(layer, bg);
    return { bg, image };
  };
  const opacityOf = (el) => {
    let o = 1;
    for (let node = el; node; node = node.parentElement)
      o *= Number(getComputedStyle(node).opacity || 1);
    return o;
  };
  const visible = (el) => {
    if (!el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    if (style.clip === "rect(0px, 0px, 0px, 0px)" || style.clipPath === "inset(50%)") return false;
    return true;
  };
  const disabled = (el) => !!el.closest("[disabled], [aria-disabled=true], [data-disabled]");
  const describe = (el) => {
    const text = (
      el.innerText ||
      el.getAttribute("aria-label") ||
      el.getAttribute("placeholder") ||
      ""
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 60);
    const cls = (el.getAttribute("class") || "").split(/\s+/).slice(0, 6).join(" ");
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      text,
      cls,
      y: Math.round(rect.top + scrollY),
      x: Math.round(rect.left),
    };
  };
  const issues = [];
  const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const seen = new Set();
  // 1. Text.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const el = node.parentElement;
    if (!el || seen.has(el) || el.closest("svg, canvas, script, style, noscript")) continue;
    seen.add(el);
    if (!visible(el) || disabled(el)) continue;
    const style = getComputedStyle(el);
    const color = rgba(style.color);
    if (!color) continue;
    const { bg, image } = bgOf(el);
    const fg = over({ ...color, a: color.a * opacityOf(el) }, bg);
    const size = parseFloat(style.fontSize);
    const weight = Number(style.fontWeight) || 400;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    const r = ratio(fg, bg);
    if (r < need)
      issues.push({
        kind: "text",
        ratio: +r.toFixed(2),
        need,
        fg: hex(fg),
        bg: hex(bg),
        bgImage: image,
        size,
        ...describe(el),
      });
  }
  // 2. Placeholders.
  for (const el of document.querySelectorAll("input[placeholder], textarea[placeholder]")) {
    if (!visible(el) || disabled(el)) continue;
    const color = rgba(getComputedStyle(el, "::placeholder").color);
    if (!color) continue;
    const { bg } = bgOf(el);
    const fg = over(color, bg);
    const r = ratio(fg, bg);
    if (r < 4.5)
      issues.push({
        kind: "placeholder",
        ratio: +r.toFixed(2),
        need: 4.5,
        fg: hex(fg),
        bg: hex(bg),
        ...describe(el),
      });
  }
  // 3. Form field boundaries (WCAG 1.4.11, 3:1 against adjacent colour).
  for (const el of document.querySelectorAll(
    "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select, [role=combobox]",
  )) {
    if (!visible(el) || disabled(el)) continue;
    const style = getComputedStyle(el);
    const parentBg = bgOf(el.parentElement).bg;
    const ownBg = over(rgba(style.backgroundColor) ?? { r: 0, g: 0, b: 0, a: 0 }, parentBg);
    const border = parseFloat(style.borderTopWidth) > 0 ? rgba(style.borderTopColor) : null;
    const outline =
      parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none"
        ? rgba(style.outlineColor)
        : null;
    const edge = border ?? outline;
    const best = Math.max(edge ? ratio(over(edge, parentBg), parentBg) : 1, ratio(ownBg, parentBg));
    if (best < 3)
      issues.push({
        kind: "field-boundary",
        ratio: +best.toFixed(2),
        need: 3,
        fg: edge ? hex(over(edge, parentBg)) : "none",
        bg: hex(parentBg),
        ...describe(el),
      });
  }
  // 4. Icons (small inline SVGs) against their background.
  for (const svg of document.querySelectorAll("svg")) {
    if (!visible(svg) || disabled(svg)) continue;
    const rect = svg.getBoundingClientRect();
    if (rect.width > 40 || rect.height > 40) continue;
    const style = getComputedStyle(svg);
    const paint = [style.stroke, style.fill].find((p) => p && p !== "none" && !p.startsWith("url"));
    const shape = svg.querySelector("path, circle, rect, line, polyline, polygon");
    const shapeStyle = shape ? getComputedStyle(shape) : null;
    const shapePaint =
      shapeStyle &&
      [shapeStyle.stroke, shapeStyle.fill].find((p) => p && p !== "none" && !p.startsWith("url"));
    const color = rgba(shapePaint || paint || style.color);
    if (!color || color.a === 0) continue;
    const { bg } = bgOf(svg);
    const fg = over({ ...color, a: color.a * opacityOf(svg) }, bg);
    const r = ratio(fg, bg);
    if (r < 3)
      issues.push({
        kind: "icon",
        ratio: +r.toFixed(2),
        need: 3,
        fg: hex(fg),
        bg: hex(bg),
        ...describe(svg.parentElement ?? svg),
      });
  }
  // 5. ECharts: text colours and series colours from each instance's resolved option.
  const charts = [];
  const echartsUrl = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .find((n) => /echarts[^/]*core[^/]*\.js/.test(n) || /deps\/echarts_core/.test(n));
  let echartsMod = null;
  if (echartsUrl) {
    try {
      echartsMod = await import(echartsUrl);
    } catch {}
  }
  for (const el of document.querySelectorAll("[_echarts_instance_]")) {
    if (!visible(el)) continue;
    const { bg } = bgOf(el);
    const entry = { ...describe(el), bg: hex(bg), text: [], series: [], note: null };
    const inst = echartsMod?.getInstanceByDom?.(el);
    if (!inst) {
      entry.note = echartsMod ? "no instance" : "echarts module not found";
      charts.push(entry);
      continue;
    }
    let opt;
    try {
      opt = inst.getOption();
    } catch (e) {
      entry.note = String(e);
      charts.push(entry);
      continue;
    }
    if (!opt) {
      entry.note = "no option";
      charts.push(entry);
      continue;
    }
    const textColors = [];
    const push = (where, c) => c && typeof c === "string" && textColors.push({ where, c });
    for (const axis of [
      ...arr(opt.xAxis),
      ...arr(opt.yAxis),
      ...arr(opt.radiusAxis),
      ...arr(opt.angleAxis),
    ]) {
      push("axisLabel", axis.axisLabel?.color ?? axis.axisLabel?.textStyle?.color);
      push("axisName", axis.nameTextStyle?.color);
    }
    for (const l of arr(opt.legend)) push("legend", l.textStyle?.color);
    for (const t of arr(opt.title)) push("title", t.textStyle?.color);
    for (const s of arr(opt.series)) {
      if (s.type !== "treemap") push(`series ${s.type} label`, s.label?.color);
      push(`series ${s.type} edgeLabel`, s.edgeLabel?.color);
      for (const d of arr(s.data))
        if (d && typeof d === "object" && d.label?.color)
          textColors.push({
            where: `data label on ${d.name ?? ""}`,
            c: d.label.color,
            on: d.itemStyle?.color,
          });
    }
    push("global textStyle", opt.textStyle?.color);
    for (const { where, c, on } of textColors) {
      const color = rgba(c);
      if (!color) continue;
      const base = on && rgba(on) ? over(rgba(on), bg) : bg;
      const fg = over(color, base);
      const r = ratio(fg, base);
      entry.text.push({ where, color: c, ratio: +r.toFixed(2) });
      if (r < 4.5)
        issues.push({
          kind: "chart-text",
          ratio: +r.toFixed(2),
          need: 4.5,
          fg: hex(fg),
          bg: hex(bg),
          where,
          ...describe(el),
        });
    }
    // Series colours: visual (resolved) colour per series/data item.
    const model = inst.getModel?.();
    const seen = new Set();
    for (const s of arr(opt.series)) {
      const idx = arr(opt.series).indexOf(s);
      const colors = [];
      try {
        const data = inst.getModel().getSeriesByIndex(idx)?.getData();
        if (data) {
          const style = data.getVisual("style");
          if (style?.fill) colors.push(style.fill);
          if (style?.stroke) colors.push(style.stroke);
          for (let i = 0; i < Math.min(data.count(), 40); i++) {
            const st = data.getItemVisual(i, "style");
            if (st?.fill) colors.push(st.fill);
          }
        }
      } catch {}
      for (const c of colors) {
        if (typeof c !== "string" || seen.has(c)) continue;
        seen.add(c);
        const color = rgba(c);
        if (!color || color.a === 0) continue;
        const r = ratio(over(color, bg), bg);
        entry.series.push({ type: s.type, color: c, ratio: +r.toFixed(2) });
        // Surface-coloured strokes are the intentional gaps between segments, not data.
        if (r < 1.5 && hex(over(color, bg)) !== hex(bg))
          issues.push({
            kind: "chart-mark",
            ratio: +r.toFixed(2),
            need: 1.5,
            fg: c,
            bg: hex(bg),
            where: s.type,
            ...describe(el),
          });
      }
    }
    void model;
    charts.push(entry);
  }
  return {
    mode: document.documentElement.dataset.mode,
    theme: document.documentElement.dataset.theme ?? null,
    title: document.title,
    issues,
    charts,
    errorText: document.querySelector("[role=alert]")?.innerText?.slice(0, 200) ?? null,
  };
})();
