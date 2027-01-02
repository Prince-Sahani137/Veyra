import { useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { libraryService } from "@/services/library";
import { useToastStore } from "@/stores/toastStore";
import type { LibraryTrack } from "@/types/library";

export interface TrackProperty {
  label: string;
  value: string | null | undefined;
}

interface Draft {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNumber: string;
  discNumber: string;
  year: string;
  genre: string;
}

function draftFor(track: LibraryTrack): Draft {
  return {
    title: track.title,
    artist: track.artist,
    album: track.album,
    albumArtist: track.albumArtist,
    trackNumber: String(track.trackNumber),
    discNumber: String(track.discNumber),
    year: track.year === null ? "" : String(track.year),
    genre: track.genre ?? "",
  };
}

const FIELD_CLASS =
  "h-9 w-full rounded-lg border border-line bg-surface px-3 text-[12px] text-ink focus:border-line-strong focus:outline-none disabled:opacity-60";

/**
 * Details sheet opened from a track's “Properties” menu item. Local tracks
 * can edit embedded metadata tags in place; provider rows remain read-only.
 */
export function TrackPropertiesModal({
  open,
  title,
  properties,
  onClose,
  track,
  onSaved,
}: {
  open: boolean;
  title: string;
  properties: TrackProperty[];
  onClose: () => void;
  /** When present, enables the tag editor for this local library track. */
  track?: LibraryTrack;
  onSaved?: (updated: LibraryTrack) => void;
}) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((state) => state.push);
  const [draft, setDraft] = useState<Draft | null>(() => (open && track ? draftFor(track) : null));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = (field: keyof Draft, value: string) => {
    setDraft((current) => (current ? { ...current, [field]: value } : current));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!track || !draft || saving) return;
    const trackNumber = Number.parseInt(draft.trackNumber || "0", 10);
    const discNumber = Number.parseInt(draft.discNumber || "0", 10);
    const year = draft.year.trim() === "" ? null : Number.parseInt(draft.year, 10);
    if (!Number.isFinite(trackNumber) || !Number.isFinite(discNumber) || (year !== null && !Number.isFinite(year))) {
      setError("Track, disc and year must be numbers.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await libraryService.updateTrack(track.id, {
        title: draft.title,
        artist: draft.artist,
        album: draft.album,
        albumArtist: draft.albumArtist,
        trackNumber,
        discNumber,
        year,
        genre: draft.genre.trim() || null,
      });
      onSaved?.(updated);
      void queryClient.invalidateQueries();
      pushToast("Tags saved");
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The tags could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={track ? "Track properties" : "Properties"}
      description={title}
      footer={
        track && draft ? (
          <>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button
              variant="primary"
              icon={<Save size={13} aria-hidden />}
              disabled={saving || !draft.title.trim() || !draft.artist.trim() || !draft.album.trim()}
              onClick={() => {
                const form = document.getElementById("track-tag-form") as HTMLFormElement | null;
                form?.requestSubmit();
              }}
            >
              {saving ? "Saving…" : "Save tags"}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>Close</Button>
        )
      }
    >
      {track && draft ? (
        <form id="track-tag-form" onSubmit={(event) => void save(event)} className="max-h-[58vh] space-y-3 overflow-y-auto pr-1">
          <div>
            <label htmlFor="tag-title" className="text-[11px] text-ink-3">Title</label>
            <input id="tag-title" value={draft.title} onChange={(event) => setField("title", event.target.value)} maxLength={500} className={`mt-1 ${FIELD_CLASS}`} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tag-artist" className="text-[11px] text-ink-3">Artist</label>
              <input id="tag-artist" value={draft.artist} onChange={(event) => setField("artist", event.target.value)} maxLength={500} className={`mt-1 ${FIELD_CLASS}`} />
            </div>
            <div>
              <label htmlFor="tag-album-artist" className="text-[11px] text-ink-3">Album artist</label>
              <input id="tag-album-artist" value={draft.albumArtist} onChange={(event) => setField("albumArtist", event.target.value)} maxLength={500} className={`mt-1 ${FIELD_CLASS}`} />
            </div>
          </div>
          <div>
            <label htmlFor="tag-album" className="text-[11px] text-ink-3">Album</label>
            <input id="tag-album" value={draft.album} onChange={(event) => setField("album", event.target.value)} maxLength={500} className={`mt-1 ${FIELD_CLASS}`} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="tag-track" className="text-[11px] text-ink-3">Track no.</label>
              <input id="tag-track" type="number" min={0} max={9999} value={draft.trackNumber} onChange={(event) => setField("trackNumber", event.target.value)} className={`mt-1 ${FIELD_CLASS}`} />
            </div>
            <div>
              <label htmlFor="tag-disc" className="text-[11px] text-ink-3">Disc no.</label>
              <input id="tag-disc" type="number" min={0} max={9999} value={draft.discNumber} onChange={(event) => setField("discNumber", event.target.value)} className={`mt-1 ${FIELD_CLASS}`} />
            </div>
            <div>
              <label htmlFor="tag-year" className="text-[11px] text-ink-3">Year</label>
              <input id="tag-year" type="number" min={0} max={9999} value={draft.year} onChange={(event) => setField("year", event.target.value)} className={`mt-1 ${FIELD_CLASS}`} />
            </div>
          </div>
          <div>
            <label htmlFor="tag-genre" className="text-[11px] text-ink-3">Genre</label>
            <input id="tag-genre" value={draft.genre} onChange={(event) => setField("genre", event.target.value)} maxLength={200} className={`mt-1 ${FIELD_CLASS}`} />
          </div>
          <p className="break-all text-[10.5px] leading-relaxed text-ink-3">
            Writes directly to the audio file: {track.path}
          </p>
          {error && <p role="alert" className="text-[11.5px] leading-relaxed text-warning">{error}</p>}
        </form>
      ) : (
        <dl className="max-h-[58vh] space-y-3 overflow-y-auto text-[12.5px]">
          {properties
            .filter((property) => property.value)
            .map((property) => (
              <div key={property.label}>
                <dt className="text-ink-3">{property.label}</dt>
                <dd className="mt-0.5 break-all text-ink-2">{property.value}</dd>
              </div>
            ))}
        </dl>
      )}
    </Modal>
  );
}
