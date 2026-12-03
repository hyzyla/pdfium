import type { PDFiumRenderFunction, PDFiumRenderOptions } from "./types.js";

export type PDFiumPageRenderFunction = PDFiumRenderFunction;
export type PDFiumPageRenderOptions = PDFiumRenderOptions;

export type PDFiumPageRenderCallback = (options: PDFiumPageRenderOptions) => Promise<Uint8Array>;

export type PDFiumPageRenderParams = {
  render?: PDFiumPageRenderFunction;
  renderFormFields?: boolean;
  colorSpace?: ColorSpace;
  scale?: number;
  width?: number;
  height?: number;
  transparent?: boolean;
};

/**
 * `"RGBA"`: 4 bytes per pixel in red, green, blue, alpha order. `"Gray"`: 1 byte per pixel.
 * `"BGRA"` is a deprecated alias of `"RGBA"` and returns the same RGBA bytes.
 */
export type ColorSpace = "RGBA" | "Gray" | "BGRA";

export type PDFiumScaleAndRender = {
  scale: number;
  render: PDFiumPageRenderFunction;
  colorSpace: ColorSpace;
  renderFormFields: boolean;
  transparent: boolean;
};

export type PDFiumPageRenderOptionsValidated = {
  scale: number;
  render: PDFiumPageRenderFunction;
  colorSpace: ColorSpace;
  renderFormFields: boolean;
  transparent: boolean;
  width?: number;
  height?: number;
};

export type PDFiumPageSize = {
  width: number;
  height: number;
};

/**
 * A rectangle in points (1/72 inch), measured from the top-left corner of the page as `page.render()`
 * draws it, with the page's rotation and crop box applied. Multiply by the render scale to get pixels.
 */
export type PDFiumRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/**
 * Turns a rectangle in PDF page space into a `PDFiumRect` on the page as rendered.
 */
export type PDFiumDisplayTransform = (left: number, top: number, right: number, bottom: number) => PDFiumRect;

/**
 * Color channels from 0 to 255.
 */
export type PDFiumColor = {
  r: number;
  g: number;
  b: number;
  a: number;
};

/**
 * Extra fields for `page.getTextChars()`. Each one adds the field of the same name to every character.
 */
export type PDFiumTextCharOptions = {
  fontSize?: boolean;
  fontName?: boolean;
  fontWeight?: boolean;
  angle?: boolean;
  fillColor?: boolean;
};

export type PDFiumTextChar = {
  char: string;
  /** Tight box around the glyph's outline */
  box: PDFiumRect;
  /** Box that spans the font's full line height, the same for every character on a line */
  looseBox: PDFiumRect;
  /**
   * True for spaces and line breaks that PDFium inserted between words and lines. They aren't drawn
   * on the page, so their boxes have zero size and their extra fields are null.
   */
  generated: boolean;
  /** Font size in points */
  fontSize?: number | null;
  fontName?: string | null;
  /** Font weight, such as 400 for regular or 700 for bold */
  fontWeight?: number | null;
  /** Rotation in radians, clockwise as the page is displayed (like CSS `rotate()`), from 0 to 2π */
  angle?: number | null;
  fillColor?: PDFiumColor | null;
};

export type PDFiumPageRender = {
  width: number;
  height: number;
  originalHeight: number;
  originalWidth: number;
  data: Uint8Array;
};
