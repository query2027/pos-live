import type { CSSProperties } from "react";

export const fitText = (text: string) => ({ "--chars": text.length }) as CSSProperties;
