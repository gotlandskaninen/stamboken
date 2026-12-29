import { fetchApi } from "@/lib/api";

type Contact = { ras: string; namn: string; telefon: string };

// Who to call, for the pages where the link no longer reports. Without the list (none set, or the API is down) their
// text stands alone.
export async function contactList() {
  let list: Contact[];
  try {
    list = await fetchApi<Contact[]>("/v2/rapport/kontakt", { byHost: true });
  } catch {
    return null;
  }
  if (!list.length) return null;
  return (
    <ul>
      {list.map((c) => (
        <li key={`${c.ras}-${c.telefon}`}>
          {c.ras}: {c.namn},{" "}
          <a href={`tel:${c.telefon.replace(/[^\d+]/g, "")}`}>{c.telefon}</a>
        </li>
      ))}
    </ul>
  );
}
