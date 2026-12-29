const color = /^(?:#[a-f\d]{3}|#[a-f\d]{6}|[a-z]{3,20}|rgb\( *\d{1,3} *, *\d{1,3} *, *\d{1,3} *\))$/i;
const length = /^(?:0|\d{1,3}(?:\.\d{1,3})?(?:px|pt|em|%))$/i;
const family = (s: string) => s.split(",").every((part) => /^(?:'[a-z0-9 -]+'|[a-z][a-z0-9 -]*)$/i.test(part.trim()));
const sizes = (s: string) => {
  const parts = s.split(/ +/);
  return parts.length <= 4 && parts.every((part) => length.test(part));
};

/** One complete declaration. Only RGB can use parentheses; no escapes, entities, comments or resource references. */
function declaration(input: string): boolean {
  const match = /^([a-z-]+) *: *([a-z0-9#%.,'() /-]+)$/i.exec(input);
  const value = match?.[2];
  if (!value || input.length > 256) return false;
  switch (match?.[1]?.toLowerCase()) {
    case "color":
    case "background-color":
      return color.test(value);
    case "font-family":
      return family(value);
    case "font": {
      const [size, ...names] = value.split(/ +/);
      return (
        !!size && size.split("/").length <= 2 && size.split("/").every((n) => length.test(n)) && family(names.join(" "))
      );
    }
    case "font-weight":
      return /^(normal|bold|[1-9]00)$/i.test(value);
    case "font-style":
      return /^(normal|italic)$/i.test(value);
    case "text-align":
      return /^(left|center|right)$/i.test(value);
    case "text-decoration":
      return /^(none|underline|line-through)$/i.test(value);
    case "vertical-align":
      return /^(top|middle|bottom|baseline)$/i.test(value);
    case "display":
      return /^(block|inline|inline-block)$/i.test(value);
    case "border-collapse":
      return /^(collapse|separate)$/i.test(value);
    case "border":
      return /^(0|none)$/i.test(value);
    case "padding":
    case "margin":
      return sizes(value);
    case "letter-spacing":
      return /^-?\d(?:\.\d{1,3})?px$/i.test(value);
    case "line-height":
      return length.test(value) || /^\d(?:\.\d{1,3})?$/.test(value);
    case "font-size":
      return length.test(value) || /^(small|medium|large)$/i.test(value);
    default:
      return /^(padding|margin)-(left|right|top|bottom)$/i.test(match?.[1] ?? "") && length.test(value);
  }
}

export function signatureStyle(value: string, importing = false): string | undefined {
  const parts = value
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);
  const kept = parts.filter(declaration);
  if (!kept.length || (!importing && kept.length !== parts.length)) return undefined;
  return importing ? kept.join(";") : value;
}

export function layoutAttribute(tag: string, key: string, value: string): boolean {
  const cell = tag === "td" || tag === "th";
  if (key === "width" || key === "height")
    return (cell || tag === "table" || tag === "img") && /^[1-9]\d{0,3}$/.test(value);
  if (tag === "table" && key === "role") return value === "presentation";
  if (tag === "table" && ["cellpadding", "cellspacing", "border"].includes(key)) return /^\d{1,2}$/.test(value);
  if (cell && (key === "colspan" || key === "rowspan")) return /^[1-9]\d?$/.test(value);
  if (cell || tag === "tr" || tag === "table") {
    if (key === "valign") return /^(top|middle|bottom|baseline)$/i.test(value);
    if (key === "align") return /^(left|center|right)$/i.test(value);
  }
  return false;
}
