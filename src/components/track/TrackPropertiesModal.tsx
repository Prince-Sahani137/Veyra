import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";

export interface TrackProperty {
  label: string;
  value: string | null | undefined;
}

/** Read-only details sheet opened from a track's “Properties” menu item. */
export function TrackPropertiesModal({
  open,
  title,
  properties,
  onClose,
}: {
  open: boolean;
  title: string;
  properties: TrackProperty[];
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Properties" description={title} footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <dl className="space-y-3 text-[12.5px]">
        {properties
          .filter((property) => property.value)
          .map((property) => (
            <div key={property.label}>
              <dt className="text-ink-3">{property.label}</dt>
              <dd className="mt-0.5 break-all text-ink-2">{property.value}</dd>
            </div>
          ))}
      </dl>
    </Modal>
  );
}
