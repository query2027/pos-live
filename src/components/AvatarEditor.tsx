import { useRef } from "react";
import { Avatar, Spinner, useSubmit, useToast } from "./kit";
import { I } from "./icons";
import { PullDownMenu } from "./PullDownMenu";
import { removePersonPhoto, savePersonPhoto } from "../lib/people";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";

export function AvatarEditor({ name, photo, tenantId }: { name: string; photo: string | null; tenantId?: number }) {
  const t = useT();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const save = useSubmit((file: File) => savePersonPhoto(file, tenantId), "Couldn't save the photo. Try again.");
  const remove = useSubmit(() => removePersonPhoto(tenantId), "Couldn't remove the photo. Try again.");
  const busy = save.busy || remove.busy;
  const error = save.error || remove.error;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    remove.setError("");
    if (await save.run(file)) {
      haptic("success");
      toast("Photo updated");
    }
  };

  return (
    <div className="avatar-editor">
      <PullDownMenu
        className="avatar-edit"
        label="Profile photo"
        items={[
          { key: "pick", label: photo ? "Change photo" : "Add a photo", icon: "camera", disabled: busy, run: () => input.current?.click() },
          ...(photo
            ? [
                {
                  key: "remove",
                  label: "Remove photo",
                  icon: "trash" as const,
                  destructive: true,
                  disabled: busy,
                  run: () => {
                    save.setError("");
                    void remove.run().then((ok) => ok && toast("Photo removed"));
                  },
                },
              ]
            : []),
        ]}
      >
        <Avatar name={name} size="lg" photo={photo} />
        <span className="avatar-badge">{busy ? <Spinner size={16} /> : <I.camera />}</span>
        <span className="vh">{t(photo ? "Change profile photo of {name}" : "Add a profile photo of {name}", { name })}</span>
      </PullDownMenu>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {error && (
        <p className="avatar-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}
