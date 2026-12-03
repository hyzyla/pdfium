/**
 * All the exports from the PDFium module, never use it directly, re-export them in platform-specific index files
 */
export { PDFiumDocument } from "./document.js";
export { PDFiumError, type PDFiumErrorCode } from "./errors.js";
export {
  PDFiumFormObject,
  PDFiumImageObject,
  type PDFiumObject,
  PDFiumPathObject,
  PDFiumShadingObject,
  PDFiumTextObject,
} from "./objects.js";
export type {
  PDFiumFont,
  PDFiumImageObjectRender,
  PDFiumImageObjectRenderParams,
  PDFiumObjectType,
} from "./objects.types.js";
export { PDFiumPage } from "./page.js";
export type {
  PDFiumColor,
  PDFiumPageRender,
  PDFiumPageRenderFunction,
  PDFiumPageRenderOptions,
  PDFiumPageSize,
  PDFiumRect,
  PDFiumTextChar,
  PDFiumTextCharOptions,
} from "./page.types.js";
