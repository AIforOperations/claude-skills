import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class NotFound extends Error {}
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new NotFound("NEXT_NOT_FOUND");
  },
}));

const KEY = "a-one-off-key-of-thirty-two-chars";

beforeEach(() => {
  process.env.STATIC_PDF_KEY = KEY;
});

afterEach(() => {
  delete process.env.STATIC_PDF_KEY;
});

async function render(params: Record<string, string | string[] | undefined>) {
  const { default: Page } = await import("@/app/print/blank/page");
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
}

describe("/print/blank", () => {
  it("renders the blank print view with the right key", async () => {
    const html = await render({ key: KEY });
    expect(html).toContain('class="print_route"');
    expect(html).toContain('class="callout"');
    expect(html).not.toContain("print_fields");
  });

  it("does not exist without the key, with a wrong key, or when the server has no key", async () => {
    await expect(render({})).rejects.toBeInstanceOf(NotFound);
    await expect(render({ key: `${KEY}x` })).rejects.toBeInstanceOf(NotFound);
    await expect(render({ key: [KEY] })).rejects.toBeInstanceOf(NotFound);
    delete process.env.STATIC_PDF_KEY;
    await expect(render({ key: KEY })).rejects.toBeInstanceOf(NotFound);
    process.env.STATIC_PDF_KEY = "short";
    await expect(render({ key: "short" })).rejects.toBeInstanceOf(NotFound);
  });
});
