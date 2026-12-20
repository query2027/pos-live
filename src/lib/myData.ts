import { api } from "./api";
import { saveText } from "./share/export";

export async function downloadMyData(): Promise<void> {
  const doc = await api<{ exportedOn?: string }>("/api/account/data.json");
  const day = typeof doc.exportedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(doc.exportedOn) ? doc.exportedOn : new Date().toISOString().slice(0, 10);
  await saveText(JSON.stringify(doc, null, 1), `pOS-my-data-${day}.json`, "application/json");
}
