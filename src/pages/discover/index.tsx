import { Compass } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function DiscoverPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 2 · Interface"
      title="Discover"
      description="Editorial picks, new releases and recommendations. This page fills once a provider with a catalogue is connected."
      icon={Compass}
      features={[
        "Featured albums and editorial playlists",
        "New releases and trending tracks",
        "Recommendations derived from listening history",
      ]}
    />
  );
}
