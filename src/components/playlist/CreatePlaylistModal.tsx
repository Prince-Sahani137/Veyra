import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/common/Button";
import { Modal } from "@/components/common/Modal";
import { useLibraryStore } from "@/stores/libraryStore";
import { useToastStore } from "@/stores/toastStore";

const FIELD =
  "w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 transition-colors focus:border-line-strong focus:bg-hover focus:outline-none";

export function CreatePlaylistModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const createPlaylist = useLibraryStore((state) => state.createPlaylist);
  const pushToast = useToastStore((state) => state.push);
  const navigate = useNavigate();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const close = () => {
    setName("");
    setDescription("");
    onClose();
  };

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    void createPlaylist(trimmed, description)
      .then((id) => {
        pushToast(`Created “${trimmed}”`);
        close();
        navigate(`/playlist/${id}`);
      })
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="New playlist"
      description="Give it a name. You can add tracks from any list afterwards."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="create-playlist" variant="primary" disabled={!name.trim() || saving}>
            {saving ? "Creating…" : "Create"}
          </Button>
        </>
      }
    >
      <form
        id="create-playlist"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="mb-1.5 block text-[11.5px] text-ink-3">Name</span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Late night, again"
            maxLength={200}
            className={FIELD}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[11.5px] text-ink-3">Description (optional)</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="What is this one for?"
            className={`${FIELD} resize-none`}
          />
        </label>
      </form>
    </Modal>
  );
}
