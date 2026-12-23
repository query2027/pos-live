import { useState } from "react";
import { downloadMyData } from "../lib/myData";
import { errorText, Row, Spinner, useToast } from "./kit";

export function DownloadMyDataRow({ sub }: { sub?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      await downloadMyData();
      toast("Your data is downloaded");
    } catch (e) {
      toast(errorText(e, "Couldn't prepare your data. Try again."), "alert");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Row
      icon="download"
      iconBg="var(--accent)"
      title="Download my data"
      sub={sub}
      end={busy ? <Spinner /> : undefined}
      chevron={!busy}
      onClick={busy ? undefined : () => void run()}
    />
  );
}
