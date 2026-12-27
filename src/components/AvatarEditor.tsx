import { useRef, useState } from "react";
import { Avatar, Lightbox, Spinner, useSubmit, useToast } from "./kit";
import { Alert } from "./Alert";
import { I } from "./icons";
import { PhotoCropSheet } from "./PhotoCropSheet";
import { PullDownMenu, type MenuItem } from "./PullDownMenu";
import { openPhoto, removePersonPhoto, savePersonPhoto } from "../lib/people";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";
import type { Crop } from "../../shared/crop";

const HAS_CAMERA = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function AvatarEditor({ name, photo, removable, tenantId }: { name: string; photo: string | null; removable: boolean; tenantId?: number }) {
  const t = useT();
  const toast = useToast();
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ id: number; photo: HTMLCanvasElement } | null>(null);
  const [placing, setPlacing] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const open = useSubmit(async (file: File) => {
    const opened = await openPhoto(file);
    setPicked((p) => ({ id: (p?.id ?? 0) + 1, photo: opened }));
    setPlacing(true);
  }, "Couldn't open this photo. Try another one.");
  const save = useSubmit((from: HTMLCanvasElement, crop: Crop) => savePersonPhoto(from, crop, tenantId), "Couldn't save the photo. Try again.");
  const remove = useSubmit(() => removePersonPhoto(tenantId), "Couldn't remove the photo. Try again.");
  const busy = open.busy || save.busy || remove.busy;
  const error = open.error || remove.error || (placing ? "" : save.error);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    remove.setError("");
    save.setError("");
    void open.run(file);
  };
  const place = async (from: HTMLCanvasElement, crop: Crop) => {
    if (!(await save.run(from, crop))) return;
    setPlacing(false);
    haptic("success");
    toast("Photo updated");
  };
  const discard = async () => {
    open.setError("");
    save.setError("");
    const ok = await remove.run();
    setRemoving(false);
    if (ok) toast("Photo removed");
  };

  const items: MenuItem[] = [];
  if (photo) items.push({ key: "view", label: "View photo", icon: "search", run: () => setViewing(true) });
  if (HAS_CAMERA) items.push({ key: "take", label: "Take a photo", icon: "camera", disabled: busy, run: () => camera.current?.click() });
  items.push({ key: "pick", label: "Choose a photo", icon: "image", disabled: busy, run: () => library.current?.click() });
  if (photo && removable) items.push({ key: "remove", label: "Remove photo", icon: "trash", destructive: true, disabled: busy, run: () => setRemoving(true) });

  const input = {
    type: "file",
    accept: "image/*",
    hidden: true,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      pick(e.target.files);
      e.target.value = "";
    },
  };

  return (
    <div className="avatar-editor">
      <PullDownMenu className="avatar-edit" label="Profile photo" items={items}>
        <Avatar name={name} size="lg" photo={photo} />
        <span className="avatar-badge">{busy ? <Spinner size={16} /> : <I.camera />}</span>
        <span className="vh">{t(photo ? "Change profile photo of {name}" : "Add a profile photo of {name}", { name })}</span>
      </PullDownMenu>
      <input ref={library} {...input} />
      <input ref={camera} capture={tenantId === undefined ? "user" : "environment"} {...input} />
      {error && (
        <p className="avatar-error" role="alert">
          {t(error)}
        </p>
      )}
      {picked && (
        <PhotoCropSheet
          key={picked.id}
          photo={picked.photo}
          open={placing}
          busy={save.busy}
          error={save.error}
          onClose={() => setPlacing(false)}
          onSave={(from, crop) => void place(from, crop)}
        />
      )}
      <Lightbox src={viewing ? photo : null} onClose={() => setViewing(false)} />
      <Alert
        open={removing}
        title="Remove this photo?"
        message="The photo is deleted for everyone in this workspace."
        onClose={() => setRemoving(false)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setRemoving(false) },
          { label: "Remove", tone: "destructive", busy: remove.busy, run: () => void discard() },
        ]}
      />
    </div>
  );
}

export function AvatarView({ name, photo, note }: { name: string; photo: string | null; note?: string }) {
  const t = useT();
  const [viewing, setViewing] = useState(false);
  if (!photo)
    return (
      <div className="avatar-editor">
        <Avatar name={name} size="lg" photo={null} />
      </div>
    );
  return (
    <div className="avatar-editor">
      <button type="button" className="avatar-edit" onClick={() => setViewing(true)}>
        <Avatar name={name} size="lg" photo={photo} />
        <span className="vh">{t("View photo of {name}", { name })}</span>
      </button>
      {note && <p className="avatar-note">{note}</p>}
      <Lightbox src={viewing ? photo : null} onClose={() => setViewing(false)} />
    </div>
  );
}
