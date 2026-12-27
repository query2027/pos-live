export interface PersonPhoto {
  names: string[];
  url: string;
  tenantId: number | null;
  own: boolean;
}

export interface PeoplePhotos {
  me: string | null;
  meOwn: boolean;
  people: PersonPhoto[];
}

export const personKey = (name: string) => name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
