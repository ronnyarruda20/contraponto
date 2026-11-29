import { describe, expect, it } from 'vitest';
import { esc, html } from '../src/web/html.js';

describe('html', () => {
  it('escapa valores e não escapa html aninhado', () => {
    expect(esc('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
    const dentro = html`<i>${'<script>'}</i>`;
    expect(String(html`<p>${dentro}</p>`)).toBe('<p><i>&lt;script&gt;</i></p>');
    expect(String(html`<ul>${['a', '<b>'].map((x) => html`<li>${x}</li>`)}</ul>`)).toBe('<ul><li>a</li><li>&lt;b&gt;</li></ul>');
  });
});
