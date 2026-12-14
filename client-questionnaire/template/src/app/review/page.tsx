import { PasswordGate } from "@/components/password_gate";
import { Questionnaire } from "@/components/questionnaire";
import { hasRole } from "@/lib/session";
import { loadPageData } from "@/lib/load_page";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  if (!(await hasRole("review"))) return <PasswordGate role="review" />;
  const data = await loadPageData();
  return (
    <Questionnaire
      mode="review"
      initial={data.initial}
      initialFiles={data.files}
      loadFailed={data.loadFailed}
      filesUnavailable={data.filesUnavailable}
      uploadMode={data.uploadMode}
    />
  );
}
