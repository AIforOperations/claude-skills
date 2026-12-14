import { Fragment, type ReactNode } from "react";

// Renders one line of content. Backtick spans are example addresses and get the "addr"
// style (monospace, accent) on the page and in the PDF; **bold** spans become <strong>;
// [text](url) becomes a link that opens in a new tab (a file in public/, or any URL).
export function Inline({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={i} className="addr">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      return (
        <a key={i} className="inline_link" href={link[2]} target="_blank" rel="noopener">
          {link[1]}
        </a>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}
