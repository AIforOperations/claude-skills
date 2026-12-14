import { PasswordGate } from "@/components/password_gate";
import { Questionnaire } from "@/components/questionnaire";
import { clientName } from "@/lib/session";
import { withoutActivityNames } from "@/lib/answers";
import { loadPageData } from "@/lib/load_page";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  // The signed-in person's name: the page shows "Added by" only on other people's entries.
  const viewer = await clientName();
  if (!viewer) return <PasswordGate role="client" />;
  const data = await loadPageData();
  return (
    <Questionnaire
      mode="edit"
      viewer={viewer}
      initial={withoutActivityNames(data.initial)}
      initialFiles={data.files}
      loadFailed={data.loadFailed}
      filesUnavailable={data.filesUnavailable}
      uploadMode={data.uploadMode}
    />
  );
}
