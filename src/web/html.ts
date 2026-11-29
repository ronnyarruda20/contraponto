export class Html {
  constructor(readonly valor: string) {}
  toString() { return this.valor; }
}

export function esc(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function parte(v: unknown): string {
  if (v instanceof Html) return v.valor;
  if (Array.isArray(v)) return v.map(parte).join('');
  if (v === false || v == null) return '';
  return esc(v);
}

export function html(strings: TemplateStringsArray, ...vals: unknown[]): Html {
  return new Html(strings.reduce((acc, s, i) => acc + s + (i < vals.length ? parte(vals[i]) : ''), ''));
}
