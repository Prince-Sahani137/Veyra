import { Clock3 } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function RecentPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Recently Played"
      description="A short, honest history of what actually played — written by the audio engine, not the interface."
      icon={Clock3}
      features={[
        "Play history recorded with completion state",
        "Quick return to the last few albums",
        "Cleared from Settings at any time",
      ]}
    />
  );
}
