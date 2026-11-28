import type { LucideIcon } from "lucide-react";

import { GlassPanel } from "@/components/common/GlassPanel";

interface PagePlaceholderProps {
  eyebrow: string;
  title: string;
  description: string;
  features: string[];
  icon: LucideIcon;
}

/**
 * A designed placeholder for screens that arrive in a later milestone. It is
 * explicit about what is coming and when — no fake content, no dead controls.
 */
export function PagePlaceholder({
  eyebrow,
  title,
  description,
  features,
  icon: Icon,
}: PagePlaceholderProps) {
  return (
    <div className="pb-10">
      <header className="mb-10">
        <p className="text-[11px] uppercase tracking-[0.2em] text-ink-3">{eyebrow}</p>
        <h1 className="mt-2 font-display text-[52px] leading-[1.04] tracking-[-0.02em]">
          {title}
        </h1>
        <p className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-ink-2">
          {description}
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <GlassPanel className="p-6">
          <p className="text-[11px] uppercase tracking-[0.16em] text-ink-3">Planned here</p>
          <ul className="mt-4 space-y-3">
            {features.map((feature) => (
              <li key={feature} className="flex items-start gap-3 text-[13.5px] text-ink-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                {feature}
              </li>
            ))}
          </ul>
        </GlassPanel>

        <div className="relative min-h-[220px] overflow-hidden rounded-[24px] border border-line bg-raised/30">
          <div
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(85% 85% at 50% 45%, var(--accent-soft) 0%, transparent 68%)",
            }}
          />
          <div className="absolute inset-0 grid place-items-center">
            <div className="relative grid h-24 w-24 place-items-center rounded-full border border-line bg-white/[0.03]">
              <span
                className="absolute -inset-7 rounded-full border border-white/[0.045]"
                aria-hidden
              />
              <span
                className="absolute -inset-14 rounded-full border border-white/[0.025]"
                aria-hidden
              />
              <Icon size={34} strokeWidth={1.25} className="text-accent/80" aria-hidden />
            </div>
          </div>
          <div className="absolute inset-0 rounded-[24px] ring-1 ring-inset ring-white/[0.04]" />
        </div>
      </div>
    </div>
  );
}
