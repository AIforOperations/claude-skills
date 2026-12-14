"use client";

import { ConfidentialTag } from "@/components/brand";
import { Inline } from "@/components/inline";
import { questionnaire, type Block, type Field, type Item } from "@/content/questions";
import { callout, omitForBlank, runningHeader, signOff, site } from "@/content/site";
import type { AnswerValues } from "@/lib/answers";
import { filesForItem, formatSize, type StoredFile } from "@/lib/files";

// The print layout, rendered only for print. Two modes share it:
// - filled (the site's Download PDF): the whole questionnaire with every answer and the name
//   and size of every attached file under its item;
// - blank (the static PDF): no answer lines at all (a list of answer boxes shows its names as
//   a plain list), a callout on top that says where to fill it in online, the closing
//   paragraph and the sign-off.
// The document sits in a one-cell table whose head and foot rows the browser repeats on
// every A4 page, which is how the running header and footer get onto each page (fixed
// elements are not drawn inside the page margins). updatedAt is passed as null until the
// page has mounted, so the server never formats a time.
export function PrintView({
  values,
  updatedAt,
  blank = false,
  files = [],
  filesUnavailable = false,
  answersUnavailable = false,
}: {
  values: AnswerValues;
  updatedAt: string | null;
  blank?: boolean;
  files?: StoredFile[];
  filesUnavailable?: boolean;
  // Saved answers could not be read: print a short notice, never a blank form.
  answersUnavailable?: boolean;
}) {
  const savedLine = !blank && updatedAt ? `Last saved ${formatPrintTime(updatedAt)}.` : "";
  return (
    <div className="print_only" aria-hidden={blank ? undefined : true}>
      <table className="print_table">
        <thead>
          <tr>
            <td>
              <div className="print_running print_running_head">
                <span>{runningHeader}</span>
                <ConfidentialTag />
              </div>
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td>
              <div className="print_running print_running_foot">
                <span>{questionnaire.title}</span>
                <ConfidentialTag />
              </div>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td>
              {answersUnavailable && !blank ? (
                <div className="print_doc">
                  <h1 className="print_title">{questionnaire.title}</h1>
                  <p>Answers could not be loaded. Reload the page.</p>
                </div>
              ) : (
                <PrintDocument values={values} files={files} filesUnavailable={filesUnavailable} savedLine={savedLine} blank={blank} />
              )}
            </td>
          </tr>
        </tbody>
      </table>
      <div className="print_running print_running_foot print_fixed_foot" aria-hidden="true">
        <span>{questionnaire.title}</span>
        <ConfidentialTag />
      </div>
    </div>
  );
}

function PrintDocument({
  values,
  files,
  filesUnavailable,
  savedLine,
  blank,
}: {
  values: AnswerValues;
  files: StoredFile[];
  filesUnavailable: boolean;
  savedLine: string;
  blank: boolean;
}) {
  const line = (text: string) => (blank ? omitForBlank(text) : text);
  const byline = line(questionnaire.byline);
  return (
    <div className="print_doc">
      <h1 className="print_title">{questionnaire.title}</h1>
      {byline || savedLine ? (
        <p className="print_byline">
          {byline}
          {savedLine ? ` ${savedLine}` : ""}
        </p>
      ) : null}
      {blank ? (
        <div className="callout">
          <p className="callout_lead">
            <strong>{callout.lead}</strong>{" "}
            <a href={site.site_url} className="callout_url">
              {site.site_url}
            </a>
          </p>
          <p>{callout.text}</p>
        </div>
      ) : null}
      {questionnaire.intro.map((b, i) => (
        <PrintBlock key={i} block={blank ? omitBlock(b) : b} />
      ))}

      {questionnaire.sections.map((section) => (
        <section key={section.key} className="print_section">
          <h2 className="print_section_title">
            <span className="print_section_key">{section.key}</span>
            {section.title}
          </h2>
          {section.intro.map((b, i) => (
            <div key={i} className="print_section_intro">
              <PrintBlock block={b} />
            </div>
          ))}
          {section.items.map((item) => (
            <PrintItem
              key={item.id}
              item={item}
              values={values}
              files={filesForItem(files, item.id)}
              filesUnavailable={filesUnavailable}
              blank={blank}
            />
          ))}
        </section>
      ))}

      {questionnaire.closing.map((c, n) => (
        <p key={n} className="print_closing">{c}</p>
      ))}
      <SignOff />
    </div>
  );
}

function omitBlock(block: Block): Block {
  if (block.type === "text") return { ...block, text: omitForBlank(block.text) };
  if (block.type === "labelled") return { ...block, text: omitForBlank(block.text) };
  return block;
}

/** The sign-off at the end of the page and of both PDFs: a short rule, thanks, the team, the product line. */
export function SignOff() {
  return (
    <div className="signoff">
      <div className="signoff_rule" />
      <p className="signoff_thanks">{signOff.thanks}</p>
      <p className="signoff_who">{signOff.who}</p>
      <p className="signoff_meta">{signOff.meta}</p>
    </div>
  );
}

function formatPrintTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function PrintItem({
  item,
  values,
  files,
  filesUnavailable,
  blank,
}: {
  item: Item;
  values: AnswerValues;
  files: StoredFile[];
  filesUnavailable: boolean;
  blank: boolean;
}) {
  const blocks = item.blocks.filter((b) => !(b.type === "text" && b.text === ""));
  return (
    <article className="print_item">
      <h3 className="print_item_title">
        <span className="print_item_code">{item.code}</span>
        {item.title}
      </h3>
      {blocks.map((b, i) => (
        <PrintBlock key={i} block={b} />
      ))}
      {blank ? (
        item.fields
          .filter((f) => f.type === "boxes")
          .map((f) => (
            <ol key={f.id} className="print_steps">
              {f.type === "boxes" ? f.boxes.map((box) => <li key={box.id}>{box.label}</li>) : null}
            </ol>
          ))
      ) : (
        <div className="print_fields">
          {item.fields.map((f) => (
            <PrintField key={f.id} field={f} values={values} />
          ))}
          {filesUnavailable ? (
            <div className="print_attached">Files could not be loaded</div>
          ) : files.length === 0 && item.upload === "main" && item.fields.length === 0 ? (
            <div className="print_answer is_empty">No file attached</div>
          ) : (
            files.map((f) => (
              <div key={f.pathname} className="print_attached">
                Attached: {f.name}, {formatSize(f.size)}
              </div>
            ))
          )}
        </div>
      )}
    </article>
  );
}

export function PrintBlock({ block }: { block: Block }) {
  if (block.type === "text")
    return (
      <p>
        <Inline text={block.text} />
      </p>
    );
  if (block.type === "labelled")
    return (
      <p>
        <strong>{block.label}</strong> <Inline text={block.text} />
      </p>
    );
  return (
    <>
      {block.label ? (
        <p>
          <strong>{block.label}</strong>
        </p>
      ) : null}
      <ol className="print_steps">
        {block.items.map((s, i) => (
          <li key={i}>
            <Inline text={s} />
          </li>
        ))}
      </ol>
    </>
  );
}

function Answer({ value }: { value: string }) {
  return value.trim() ? <div className="print_answer">{value}</div> : <div className="print_answer is_empty">No answer</div>;
}

function PrintField({ field, values }: { field: Field; values: AnswerValues }) {
  const text = (id: string) => (typeof values[id] === "string" ? (values[id] as string) : "");
  if (field.type === "toggle") {
    const on = values[field.id] === true;
    return (
      <>
        <div className="print_field print_field_toggle">
          <span className={`print_box ${on ? "is_on" : ""}`.trim()}>{on ? "✓" : ""}</span>
          <span>{field.label}</span>
        </div>
        {field.inlineText ? (
          <div className="print_field print_field_text">
            <div className="print_label">{field.inlineText.label}</div>
            <Answer value={text(field.inlineText.id)} />
          </div>
        ) : null}
      </>
    );
  }
  if (field.type === "text") {
    return (
      <div className="print_field print_field_text">
        <div className="print_label">{field.label || "Answer"}</div>
        <Answer value={text(field.id)} />
      </div>
    );
  }
  return (
    <ol className="print_boxes">
      {field.boxes.map((box) => (
        <li key={box.id} className="print_field_text">
          <div className="print_label">{box.label}</div>
          <Answer value={text(box.id)} />
        </li>
      ))}
    </ol>
  );
}
