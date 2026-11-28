import { Search } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function SearchPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 2 · Interface"
      title="Search"
      description="One field across every connected provider. Debounced, cancellable, and honest about what each provider can actually play."
      icon={Search}
      features={[
        "Suggestions from search history while typing",
        "Tracks, albums, artists and playlists in one result view",
        "Provider filters driven by declared capabilities",
      ]}
    />
  );
}
