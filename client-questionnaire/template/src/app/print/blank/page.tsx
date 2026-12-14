import { timingSafeEqual } from "node:crypto";
import { notFound } from "next/navigation";
import { PrintView } from "@/components/print_view";

export const dynamic = "force-dynamic";

// The blank print view for the static PDF. scripts/make_static_pdf.mjs starts the built app
// with a one-off STATIC_PDF_KEY and opens this route with it; without the key, or with the
// wrong one, the route does not exist.
function keyMatches(given: string | undefined): boolean {
  const expected = process.env.STATIC_PDF_KEY;
  if (!expected || expected.length < 16 || !given) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function BlankPrintPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const key = typeof params.key === "string" ? params.key : undefined;
  if (!keyMatches(key)) notFound();
  return (
    <div className="print_route">
      <PrintView values={{}} updatedAt={null} blank />
    </div>
  );
}
