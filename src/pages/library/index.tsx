import { Library } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function LibraryPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Your Library"
      description="Everything you own, indexed locally. Scanning, tags and artwork stay on your machine."
      icon={Library}
      features={[
        "Folder scanning with tag and artwork extraction",
        "Instant local search backed by SQLite FTS5",
        "Sorting, filtering and multi-select actions",
      ]}
    />
  );
}
