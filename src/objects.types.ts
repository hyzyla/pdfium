import type { PDFiumRenderFunction } from "./types.js";

export type PDFiumObjectType = "text" | "path" | "image" | "shading" | "form";

export type PDFiumFont = {
  /** The font's PostScript name, such as "Helvetica-Bold". Subset fonts keep their tag, as in "ABCDEF+ArialMT" */
  name: string;
  /** The family name of an embedded font, such as "Arial", or null when the font isn't embedded */
  familyName: string | null;
  /** Whether the font program is stored in the PDF. When it isn't, viewers draw the text with a similar font */
  isEmbedded: boolean;
  /** Font weight, such as 400 for regular or 700 for bold, or null when the font doesn't give one */
  weight: number | null;
};

export type PDFiumImageObjectRenderParams = {
  render: PDFiumRenderFunction;
};

export type PDFiumImageObjectRender = {
  width: number;
  height: number;
  data: Uint8Array;
};

export type PDFiumImageObjectRaw = {
  width: number;
  height: number;
  data: Uint8Array;
  filters: string[];
};
