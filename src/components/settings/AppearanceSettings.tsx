import { DEFAULT_APPEARANCE, PALETTES, useUiStore } from "@/stores/uiStore";
import { cn } from "@/utils/cn";

/** Colour theme, glass shape and smoothness controls. */
export function AppearanceSettings() {
  const appearance = useUiStore((state) => state.appearance);
  const set = useUiStore((state) => state.setAppearance);

  return (
    <div className="max-w-[440px] space-y-4 border-t border-line/40 pt-4">
      <div>
        <span id="palette-label" className="block text-[12px] text-ink-2">Colour theme</span>
        <div role="group" aria-labelledby="palette-label" className="mt-2 flex flex-wrap gap-2">
          {PALETTES.map((palette) => (
            <button
              key={palette.value}
              type="button"
              aria-pressed={appearance.palette === palette.value}
              onClick={() => set({ palette: palette.value })}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[12px]",
                appearance.palette === palette.value ? "border-line-strong bg-nav-active text-ink" : "border-line text-ink-3 hover:bg-hover",
              )}
            >
              <span aria-hidden className="h-3 w-3 rounded-full border border-line-strong" style={{ backgroundColor: palette.swatch }} />
              {palette.label}
            </button>
          ))}
        </div>
      </div>
      <Slider label="Blur" min={0} max={60} value={appearance.blurPx ?? 40} onChange={(blurPx) => set({ blurPx })} />
      <Slider label="Corner roundness" min={0} max={32} value={appearance.cornerPx} onChange={(cornerPx) => set({ cornerPx })} />
      <Toggle label="Moving background" hint="Slowly drifting light behind the glass. Costs smoothness." checked={appearance.backgroundMotion} onChange={(backgroundMotion) => set({ backgroundMotion })} />
      <Toggle label="Performance mode" hint="Solid panes with no live blur. Try this if the app feels choppy." checked={appearance.performanceMode} onChange={(performanceMode) => set({ performanceMode })} />
      <button type="button" onClick={() => set(DEFAULT_APPEARANCE)} className="text-[11.5px] text-ink-3 underline underline-offset-2 hover:text-ink">
        Reset theme and glass
      </button>
    </div>
  );
}

function Slider({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-4 text-[12px] text-ink-2">
      {label}
      <span className="flex items-center gap-3">
        <input type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-44" />
        <span className="w-10 text-right text-ink-3">{value}px</span>
      </span>
    </label>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-6">
      <span>
        <span className="block text-[12px] text-ink-2">{label}</span>
        <span className="mt-1 block text-[11.5px] leading-relaxed text-ink-3">{hint}</span>
      </span>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-1 h-4 w-4 shrink-0" />
    </label>
  );
}
