export declare type PDFium = {
  _FPDF_InitLibraryWithConfig: (config: object) => void;
  _FPDF_LoadMemDocument: (documentPtr: number, documentSize: number, passwordPtr: number) => number;
  _FPDF_GetLastError: () => number;
  _FPDF_DestroyLibrary: () => void;
  _FPDF_GetPageCount: (documentIdx: number) => number;
  _FPDF_GetMetaText: (documentIdx: number, tag: number, buffer: number, length: number) => number;
  // -1 when the document has no security handler, which means it isn't encrypted
  _FPDF_GetSecurityHandlerRevision: (documentIdx: number) => number;
  _FPDF_LoadPage: (documentIdx: number, pageIndex: number) => number;
  _FPDF_GetPageWidth: (page: number) => number;
  _FPDF_GetPageHeight: (page: number) => number;
  _FPDFPage_CountObjects: (page: number) => number;
  _FPDFPage_GetObject: (page: number, i: number) => number;
  // Writes four floats: left, bottom, right, top
  _FPDFPageObj_GetBounds: (object: number, left: number, bottom: number, right: number, top: number) => number;
  // Writes an FS_MATRIX: six floats, a b c d e f
  _FPDFPageObj_GetMatrix: (object: number, matrix: number) => number;
  _FPDFFormObj_CountObjects: (formObject: number) => number;
  _FPDFFormObj_GetObject: (formObject: number, index: number) => number;
  _FPDFPageObj_GetType: (objectIdx: number) => number;
  _FPDFImageObj_GetBitmap: (objectIdx: number) => number;
  _FPDFImageObj_GetImageDataRaw: (objectIdx: number, buffer: number, lenght: number) => number;
  _FPDF_ClosePage: (page: number) => void;
  _FPDFImageObj_GetImagePixelSize: (objectIdx: number, width: number, height: number) => number;
  _FPDFImageObj_GetImageFilterCount(objectIdx: number): number;
  _FPDFImageObj_GetImageFilter(objectIdx: number, index: number, buffer: number, length: number): number;
  _FPDF_FFLDraw: (
    form_handle: number,
    bitmap: number,
    page: number,
    start_x: number,
    start_y: number,
    size_x: number,
    size_y: number,
    rotate: number,
    flags: number,
  ) => void;
  _FPDFDOC_InitFormFillEnvironment: (document: number, formHandle: number) => number;
  _FPDFDOC_ExitFormFillEnvironment: (formHandle: number) => void;
  _FORM_OnAfterLoadPage: (page: number, formHandle: number) => void;
  _FORM_OnBeforeClosePage: (page: number, formHandle: number) => void;
  _FPDFText_LoadPage: (page: number) => number;
  _FPDFText_ClosePage: (textPage: number) => void;
  _FPDFText_CountChars: (textPage: number) => number;
  _FPDFText_GetText: (textPage: number, startIndex: number, count: number, buffer: number) => number;
  _FPDFTextObj_GetText: (textObject: number, textPage: number, buffer: number, length: number) => number;
  _FPDFTextObj_GetFont: (textObject: number) => number;
  _FPDFFont_GetBaseFontName: (font: number, buffer: number, length: number) => number;
  _FPDFFont_GetFamilyName: (font: number, buffer: number, length: number) => number;
  _FPDFFont_GetIsEmbedded: (font: number) => number;
  _FPDFFont_GetWeight: (font: number) => number;
  _FPDFText_GetUnicode: (textPage: number, index: number) => number;
  _FPDFText_IsGenerated: (textPage: number, index: number) => number;
  // Writes four doubles: left, right, bottom, top
  _FPDFText_GetCharBox: (
    textPage: number,
    index: number,
    left: number,
    right: number,
    bottom: number,
    top: number,
  ) => number;
  // Writes an FS_RECTF: four floats, left, top, right, bottom
  _FPDFText_GetLooseCharBox: (textPage: number, index: number, rect: number) => number;
  _FPDFText_GetFontSize: (textPage: number, index: number) => number;
  _FPDFText_GetFontInfo: (textPage: number, index: number, buffer: number, length: number, flags: number) => number;
  _FPDFText_GetFontWeight: (textPage: number, index: number) => number;
  _FPDFText_GetCharAngle: (textPage: number, index: number) => number;
  _FPDFText_GetFillColor: (textPage: number, index: number, r: number, g: number, b: number, a: number) => number;
  // Writes an FS_RECTF: four floats, left, top, right, bottom
  _FPDF_GetPageBoundingBox: (page: number, rect: number) => number;
  _FPDFPage_GetRotation: (page: number) => number;

  _FPDFBitmap_CreateEx: (width: number, height: number, format: number, ptr: number, stride: number) => number;
  _FPDFBitmap_FillRect: (
    bitmap: number,
    left: number,
    top: number,
    width: number,
    height: number,
    color: number,
  ) => void;
  _FPDF_RenderPageBitmap: (
    bitmap: number,
    page: number,
    start_x: number,
    start_y: number,
    size_x: number,
    size_y: number,
    rotate: number,
    flags: number,
  ) => void;
  _FPDFBitmap_Destroy: (bitmap: number) => void;
  _FPDFBitmap_GetBuffer: (bitmap: number) => number;
  _FPDFImageObj_GetRenderedBitmap: (document: number, page: number, object: number) => number;
  _FPDFBitmap_GetWidth: (bitmap: number) => number;
  _FPDFBitmap_GetHeight: (bitmap: number) => number;
  _FPDFBitmap_GetStride: (bitmap: number) => number;
  _FPDFBitmap_GetFormat: (bitmap: number) => number;
  _FPDF_CloseDocument(document: number): void;
  wasmExports: {
    malloc: (size: number) => number;
    free: (ptr: number) => void;
  };
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
};

/**
 * Emscripten's `Module.instantiateWasm` hook: instantiate the wasm with the given imports, then
 * pass the resulting instance to `successCallback`. It can finish asynchronously.
 */
export declare type InstantiateWasm = (
  imports: WebAssembly.Imports,
  successCallback: (instance: WebAssembly.Instance, module?: WebAssembly.Module) => void,
) => void;

export declare type LoadPdfiumOptions = {
  wasmBinary?: ArrayBuffer | Uint8Array;
  locateFile?: (path: string) => string;
  instantiateWasm?: InstantiateWasm;
};

export declare function loadPdfium(options: LoadPdfiumOptions): Promise<PDFium>;

export default loadPdfium;
