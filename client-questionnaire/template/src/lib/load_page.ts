import { emptyDocument, type AnswersDocument } from "@/lib/answers";
import type { StoredFile } from "@/lib/files";
import { localFileMode, readAnswers, readFiles } from "@/lib/storage";

export type PageData = {
  initial: AnswersDocument;
  files: StoredFile[];
  // Answers could not be read: the page shows no inputs and never autosaves, so nobody types
  // into a field that only looks empty and replaces a stored answer.
  loadFailed: boolean;
  // Only the file list could not be read: answers work as usual, the file boxes are off.
  filesUnavailable: boolean;
  uploadMode: "local" | "blob";
};

// Answers and files are read separately, so a failure of one never hides the other.
export async function loadPageData(): Promise<PageData> {
  const [answers, fileList] = await Promise.allSettled([readAnswers(), readFiles()]);
  let uploadMode: "local" | "blob" = "blob";
  try {
    uploadMode = localFileMode() ? "local" : "blob";
  } catch {
    uploadMode = "blob";
  }
  if (answers.status === "rejected") console.error("answers.read", answers.reason);
  if (fileList.status === "rejected") console.error("files.read", fileList.reason);
  return {
    initial: answers.status === "fulfilled" ? answers.value : emptyDocument(),
    files: fileList.status === "fulfilled" ? fileList.value.files : [],
    loadFailed: answers.status === "rejected",
    filesUnavailable: fileList.status === "rejected",
    uploadMode,
  };
}
