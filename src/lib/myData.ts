import { api } from "./api";
import { saveFile } from "./share/export";

export async function downloadMyData(): Promise<{ missing: number }> {
  const doc = await api<{ exportedOn?: string }>("/api/account/data.json", { timeoutMs: 60_000 });
  const day = typeof doc.exportedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(doc.exportedOn) ? doc.exportedOn : new Date().toISOString().slice(0, 10);
  const { personalBundle } = await import("./share/bundle");
  const { file, missing } = await personalBundle(JSON.stringify(doc, null, 1), day);
  await saveFile(file);
  return { missing };
}
