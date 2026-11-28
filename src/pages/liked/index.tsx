import { Heart } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function LikedPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Liked Songs"
      description="The tracks you keep coming back to, stored locally and available offline."
      icon={Heart}
      features={[
        "One-tap like from any track row",
        "Sorted by when you liked it",
        "Plays without a network connection",
      ]}
    />
  );
}
