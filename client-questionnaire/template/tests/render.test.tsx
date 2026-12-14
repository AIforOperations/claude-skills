import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Inline } from "@/components/inline";
import { PrintView } from "@/components/print_view";
import { Questionnaire } from "@/components/questionnaire";
import { flatFields, questionnaire } from "@/content/questions";
import { callout, omitForBlank, runningHeader, signOff, site } from "@/content/site";

// Expectations come from the content and site.json, so the checks hold for any client.
const secretFields = flatFields.filter((f) => f.secret);
const secrets: Record<string, string> = Object.fromEntries(secretFields.map((f, i) => [f.id, `secret-value-Q${i + 1}`]));
const firstToggle = flatFields.find((f) => f.kind === "toggle")!.id;
const firstText = flatFields.find((f) => f.kind === "text" && f.required && !f.secret)!.id;
const addr = JSON.stringify(questionnaire).match(/`([^`]+)`/)?.[1];
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

function between(html: string, start: string, end: string): string {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  expect(a, start).toBeGreaterThan(-1);
  expect(b, end).toBeGreaterThan(a);
  return html.slice(a, b);
}

describe("inline content", () => {
  it("renders backtick addresses with the addr class", () => {
    const html = renderToStaticMarkup(<p><Inline text="for example `agent.setup@<yourdomain.com>`, and use it" /></p>);
    expect(html).toBe('<p>for example <code class="addr">agent.setup@&lt;yourdomain.com&gt;</code>, and use it</p>');
  });

  it("leaves plain text and arrows alone and renders bold spans", () => {
    const html = renderToStaticMarkup(<p><Inline text="`hello@orders.<yourdomain.com>` → for receipts" /></p>);
    expect(html).toContain('<code class="addr">hello@orders.&lt;yourdomain.com&gt;</code> → for receipts');
    expect(renderToStaticMarkup(<p><Inline text="No code here." /></p>)).toBe("<p>No code here.</p>");
    expect(renderToStaticMarkup(<p><Inline text="Say **this** now" /></p>)).toBe("<p>Say <strong>this</strong> now</p>");
  });
});

describe("filled print view", () => {
  const html = renderToStaticMarkup(<PrintView values={{ ...secrets, [firstToggle]: true, [firstText]: "SAP B1" }} updatedAt="2026-09-27T08:00:00.000Z" />);

  it("prints the sign-in details in plain text", () => {
    for (const [, value] of Object.entries(secrets)) expect(html).toContain(value);
  });

  it("repeats the running header and footer through a table head and foot", () => {
    expect(html).toMatch(/<thead>.*print_running_head.*<\/thead>/s);
    expect(html).toMatch(/<tfoot>.*print_running_foot.*<\/tfoot>/s);
    expect(html).toMatch(/<tbody>.*print_doc.*<\/tbody>/s);
  });

  it("carries the running header, the title and the Confidential tag in head and foot", () => {
    const head = between(html, 'class="print_running print_running_head"', 'class="print_running print_running_foot"');
    const foot = between(html, 'class="print_running print_running_foot"', "<tbody>");
    expect(head).toContain(escape(runningHeader));
    expect(foot).toContain(escape(questionnaire.title));
    if (site.confidential) {
      expect(head).toContain('class="tag_confidential">Confidential</span>');
      expect(foot).toContain('class="tag_confidential">Confidential</span>');
    } else {
      expect(html).not.toContain("tag_confidential");
    }
  });

  it("has the title, the byline, the closing paragraph, the sign-off, the answers and the styled addresses", () => {
    expect(html).toContain(escape(questionnaire.title));
    expect(html).toContain(escape(questionnaire.byline));
    for (const c of questionnaire.closing) expect(html).toContain(escape(c));
    expect(html).toContain(escape(signOff.thanks));
    expect(html).toContain(escape(signOff.who));
    expect(html).toContain(escape(signOff.meta));
    expect(html).toContain("Last saved");
    expect(html).toContain("SAP B1");
    expect(html).toContain('class="print_box is_on"');
    if (addr) expect(html).toContain(`<code class="addr">${escape(addr)}</code>`);
    expect(html).not.toContain("callout");
  });

  it("holds no screen controls", () => {
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<input");
  });
});

describe("blank print view", () => {
  const html = renderToStaticMarkup(<PrintView values={{ ...secrets, [firstText]: "SAP B1" }} updatedAt="2026-09-27T08:00:00.000Z" blank />);

  it("lists the names of a box list as plain steps", () => {
    for (const f of flatFields.filter((f) => f.boxesId)) expect(html).toContain(`<li>${escape(f.label)}</li>`);
  });

  it("shows no answer lines, no answers and no saved time", () => {
    expect(html).not.toContain("print_fields");
    expect(html).not.toContain("print_box");
    expect(html).not.toContain("No answer");
    expect(html).not.toContain("SAP B1");
    expect(html).not.toContain("Last saved");
    for (const value of Object.values(secrets)) expect(html).not.toContain(value);
    for (const f of flatFields) if (f.label && !f.boxesId) expect(html, f.id).not.toContain(escape(f.label));
  });

  it("puts the callout with the site address right after the byline", () => {
    const doc = between(html, 'class="print_doc"', 'class="print_section"');
    expect(doc).toContain(escape(callout.lead));
    expect(doc).toContain(`href="${escape(site.site_url)}"`);
    expect(doc).toContain(escape(callout.text));
    expect(doc.indexOf('class="print_byline"')).toBeLessThan(doc.indexOf('class="callout"'));
  });

  it("leaves out the blank_omit sentences and keeps the rest of the intro", () => {
    for (const s of site.blank_omit) expect(html).not.toContain(escape(s));
    for (const b of questionnaire.intro) {
      const kept = omitForBlank(b.type === "steps" ? "" : b.text);
      if (kept) expect(html).toContain(escape(kept));
    }
    expect(html).toContain(escape(omitForBlank(questionnaire.byline)));
  });

  it("keeps every section, item, block, the closing and the sign-off, with the tag in head and foot", () => {
    for (const s of questionnaire.sections) {
      expect(html).toContain(escape(s.title));
      for (const it of s.items) {
        expect(html).toContain(escape(it.title));
        for (const b of it.blocks) {
          if (b.type === "steps") for (const line of b.items) expect(html).toContain(renderToStaticMarkup(<Inline text={line} />));
          else if (b.text) expect(html).toContain(renderToStaticMarkup(<Inline text={b.text} />));
        }
      }
    }
    for (const c of questionnaire.closing) expect(html).toContain(escape(c));
    expect(html).toContain(escape(signOff.who));
    expect(html).toContain(escape(signOff.meta));
    // head, the spacer in the table foot, and the fixed footer that prints at the bottom of every page
    if (site.confidential) expect(html.match(/tag_confidential/g)).toHaveLength(3);
  });
});

describe("questionnaire page", () => {
  const doc = { version: 1 as const, updatedAt: null, values: { ...secrets } };
  const html = renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} loadFailed={false} />);

  it("shows the wordmark, the tag and the footer line", () => {
    const bar = between(html, 'class="topbar"', 'class="page"');
    const foot = between(html, 'class="page_foot"', 'class="print_only"');
    expect(bar).toContain(`class="wordmark">${escape(site.wordmark)}</span>`);
    expect(foot).toContain(escape(questionnaire.footer));
    if (site.confidential) {
      expect(bar).toContain('class="tag_confidential">Confidential</span>');
      expect(foot).toContain('class="tag_confidential">Confidential</span>');
    }
  });

  it("masks passwords and sign-in details on screen with a Show toggle", () => {
    const shortSecrets = secretFields.filter((f) => !/^sign-in details/i.test(f.label));
    if (shortSecrets.length) {
      expect(html).toContain('type="password"');
      expect(html.toLowerCase()).toContain('autocomplete="new-password"');
    }
    if (secretFields.length > shortSecrets.length) expect(html).toContain('class="textarea is_masked"');
    const shows = html.match(/class="show_btn"[^>]*>Show</g) ?? [];
    expect(shows).toHaveLength(secretFields.length);
  });

  it("renders the intro, the closing paragraph, the sign-off and the styled addresses on the page", () => {
    const screen = between(html, 'class="screen_only"', 'class="print_only"');
    for (const b of questionnaire.intro) if (b.type !== "steps") expect(screen).toContain(renderToStaticMarkup(<Inline text={b.text} />));
    for (const c of questionnaire.closing) expect(screen).toContain(escape(c));
    expect(screen).toContain(escape(signOff.meta));
    if (addr) expect(screen).toContain(`<code class="addr">${escape(addr)}</code>`);
  });

  it("keeps the review page read-only with masked sign-in details", () => {
    const review = renderToStaticMarkup(<Questionnaire mode="review" initial={doc} loadFailed={false} />);
    const screen = between(review, 'class="screen_only"', 'class="print_only"');
    expect(screen).not.toContain("<textarea");
    expect(screen).not.toContain("<input");
    for (const value of Object.values(secrets)) expect(screen).not.toContain(value);
    expect(screen).toContain("Review view.");
    if (secretFields.length) expect(screen).toContain('class="show_btn"');
  });
});
