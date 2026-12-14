import { site } from "@/content/site";

export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`wordmark ${className}`.trim()}>{site.wordmark}</span>;
}

// Renders nothing when content/site.json sets "confidential": false.
export function ConfidentialTag({ className = "" }: { className?: string }) {
  if (!site.confidential) return null;
  return <span className={`tag_confidential ${className}`.trim()}>Confidential</span>;
}
