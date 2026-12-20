/* HEXA Workspace: Notion's saved views (from hexa._code "views") -> Notion API filter/sorts, plus board & list renderers */
"use strict";

const Views = {
  data: null,
  async load(force) { if (!this.data || force) { try { this.data = await API.call("POST", "/hexa/views", {}); Saved.set("views", this.data); } catch { this.data = this.data || {}; } } return this.data; },
  of(dbId) { return this.data?.[hexId(dbId)] || null; },
};

/* ------------------------------------------------ relative dates like Notion ("today", "one_week_ago", ...) */
function relDate(v) {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  const add = (n) => d.setDate(d.getDate() + n);
  switch (v) {
    case "today": break; case "yesterday": add(-1); break; case "tomorrow": add(1); break;
    case "one_week_ago": add(-7); break; case "one_week_from_now": add(7); break;
    case "one_month_ago": d.setMonth(d.getMonth() - 1); break; case "one_month_from_now": d.setMonth(d.getMonth() + 1); break;
    case "one_year_ago": d.setFullYear(d.getFullYear() - 1); break; case "one_year_from_now": d.setFullYear(d.getFullYear() + 1); break;
    default: return null;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function viewValues(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map((x) => {
    if (x?.type === "relative") return relDate(x.value);
    const v = x?.value;
    if (typeof v === "string" && /app\.notion\.com\/p\/|notion\.so\//.test(v)) return v.match(/[0-9a-f]{32}/)?.[0] || v;
    return v;
  }).filter((x) => x !== undefined && x !== null && x !== "");
}
const TYPE_KEY = { text: "rich_text", title: "title", number: "number", select: "select", status: "status", multi_select: "multi_select", date: "date", checkbox: "checkbox",
  relation: "relation", created_time: "created_time", last_edited_time: "last_edited_time", url: "url", email: "email", phone_number: "phone_number", formula: "formula", rollup: "rollup", person: "people", created_by: "created_by" };

/** one Notion view filter (group or property) -> Notion API filter (or null when it has no effect) */
function viewFilterToApi(f, props) {
  if (!f) return null;
  if (f.type === "group" || Array.isArray(f.filters)) {
    const parts = (f.filters || []).map((x) => viewFilterToApi(x.filter || x, props)).filter(Boolean);
    if (!parts.length) return null;
    return parts.length === 1 ? parts[0] : { [f.operator === "or" ? "or" : "and"]: parts };
  }
  const prop = f.property, sp = props[prop];
  if (!sp) return null;
  const op = f.operator;
  // formula / rollup wrap their resultFilter
  if (op === "every" || op === "any" || op === "none") {
    const rt = f.resultFilter?.propertyType;
    const inner = viewFilterToApi({ ...f.resultFilter, property: prop }, { [prop]: { type: rt === "text" ? "rich_text" : rt } });
    if (!inner) return null;
    const wrap = (x) => {
      if (x.or || x.and) { const k = x.or ? "or" : "and"; return { [k]: x[k].map(wrap) }; }
      const k = Object.keys(x).find((k) => k !== "property"), c = x[k];
      if (sp.type === "formula") return { property: prop, formula: { [k === "rich_text" || k === "title" ? "string" : k]: c } };
      if (k === "number" || k === "date") return { property: prop, rollup: op === "none" ? { none: { [k]: c } } : { [k]: c } };
      return { property: prop, rollup: { [op]: { [k]: c } } };
    };
    return wrap(inner);
  }
  const vals = viewValues(f.value);
  const key = TYPE_KEY[f.propertyType] || TYPE_KEY[sp.type] || sp.type;
  const one = (cond) => ({ property: prop, [key]: cond });
  if (op === "is_empty" || op === "is_not_empty") return one({ [op]: true });
  const map = {
    string_contains: "contains", string_does_not_contain: "does_not_contain", string_is: "equals", string_is_not: "does_not_equal", string_starts_with: "starts_with", string_ends_with: "ends_with",
    number_equals: "equals", number_does_not_equal: "does_not_equal", number_greater_than: "greater_than", number_less_than: "less_than",
    number_greater_than_or_equal_to: "greater_than_or_equal_to", number_less_than_or_equal_to: "less_than_or_equal_to",
    enum_is: key === "multi_select" ? "contains" : "equals", enum_is_not: key === "multi_select" ? "does_not_contain" : "does_not_equal",
    enum_contains: "contains", enum_does_not_contain: "does_not_contain",
    date_is: "equals", date_is_before: "before", date_is_after: "after", date_is_on_or_before: "on_or_before", date_is_on_or_after: "on_or_after",
    relation_contains: "contains", relation_does_not_contain: "does_not_contain",
  };
  if (op === "checkbox_is" || op === "checkbox_is_not") { const v = vals[0] !== false; return one({ equals: op === "checkbox_is" ? v : !v }); }
  const apiOp = map[op];
  if (!apiOp || !vals.length) return null;
  const conds = vals.map((v) => one({ [apiOp]: key === "number" ? Number(v) : v }));
  if (conds.length === 1) return conds[0];
  return /does_not|is_not/.test(op) ? { and: conds } : { or: conds };
}
function clean(x) { return JSON.parse(JSON.stringify(x)); }

/** the Notion view's whole filter: simpleFilters AND advancedFilter */
function viewApiFilter(view, props) {
  const parts = [];
  for (const s of view?.simpleFilters || []) { const c = viewFilterToApi(s.filter, props); if (c) parts.push(c); }
  if (view?.advancedFilter) { const c = viewFilterToApi(view.advancedFilter, props); if (c) parts.push(c); }
  return parts.length ? (parts.length === 1 ? parts[0] : { and: parts }) : null;
}
function viewIconEl(icon) {
  if (!icon) return null;
  if (/^\/?icons\//.test(icon)) { const p = icon.replace(/^\//, ""); return el("img", { src: "https://www.notion.so/" + (p.endsWith(".svg") ? p : p + ".svg"), alt: "", style: { width: "14px", height: "14px", opacity: .8 } }); }
  if (/^https?:/.test(icon)) return null;
  return el("span", { text: icon });
}
function notionIcon(icon) { // database icon string from Notion -> page icon object
  if (!icon) return null;
  if (/^\/?icons\//.test(icon)) { const p = icon.replace(/^\//, ""); return { type: "external", external: { url: "https://www.notion.so/" + (p.endsWith(".svg") ? p : p + ".svg") } }; }
  if (/^https?:/.test(icon)) return null; // signed S3 links expire
  return { type: "emoji", emoji: icon };
}
