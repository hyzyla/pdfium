import { FPDFBitmap, FPDFRenderFlag } from "./constants.js";
import { DEFAULT_PAGE_RENDER_OPTIONS } from "./default.options.js";
import type { PDFiumDocument } from "./document.js";
import { type PDFiumObject, PDFiumObjectBase } from "./objects.js";
import type {
  PDFiumDisplayTransform,
  PDFiumPageRender,
  PDFiumPageRenderOptionsValidated,
  PDFiumPageRenderParams,
  PDFiumTextChar,
  PDFiumTextCharOptions,
} from "./page.types.js";
import type { PDFiumRenderFunction, PDFiumRenderOptions } from "./types.js";
import { convertBitmapToImage } from "./utils.js";
import type * as t from "./vendor/pdfium.js";

export class PDFiumPage {
  private readonly module: t.PDFium;
  private readonly pageIdx: number;
  private readonly documentIdx: number;
  private readonly document: PDFiumDocument;
  private readonly onClose: () => void;
  private closed = false;
  // Loaded on first use by text objects and kept until the page is closed, since loading it takes
  // about as long as extracting the text of the whole page
  private textPage: number | null = null;
  // Computed on first use, since the crop box and rotation don't change
  private displayTransform: PDFiumDisplayTransform | null = null;
  readonly number: number; // zero based index of the page

  constructor(options: {
    module: t.PDFium;
    pageIdx: number;
    documentIdx: number;
    document: PDFiumDocument;
    pageIndex: number;
    onClose: () => void;
  }) {
    this.module = options.module;
    this.pageIdx = options.pageIdx;
    this.documentIdx = options.documentIdx;
    this.document = options.document;
    this.number = options.pageIndex;
    this.onClose = options.onClose;
  }

  /**
   * Free the page's memory in PDFium. Pages stay loaded until you close them or
   * destroy the document, so close pages you no longer need when processing large
   * documents. You can't use the page or its objects after closing it.
   */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.textPage !== null) {
      this.module._FPDFText_ClosePage(this.textPage);
      this.textPage = null;
    }
    this.module._FPDF_ClosePage(this.pageIdx);
    this.onClose();
  }

  private ensureOpen(): void {
    if (this.closed) {
      throw new Error("Page is closed");
    }
  }

  private loadTextPage(): number {
    this.ensureOpen();
    if (this.textPage === null) {
      const textPage = this.module._FPDFText_LoadPage(this.pageIdx);
      if (!textPage) {
        throw new Error("Failed to load text page");
      }
      this.textPage = textPage;
    }
    return this.textPage;
  }

  getOriginalSize() {
    this.ensureOpen();
    const originalWidth = this.module._FPDF_GetPageWidth(this.pageIdx);
    const originalHeight = this.module._FPDF_GetPageHeight(this.pageIdx);

    return {
      originalWidth,
      originalHeight,
    };
  }

  /**
   * Get the size of the page in points (1/72 inch)
   * Floored original values needed in testing. Scale can be a float number.
   */
  private getSize(renderOptions: PDFiumPageRenderOptionsValidated) {
    const { scale, width, height } = renderOptions;

    const { originalHeight, originalWidth } = this.getOriginalSize();

    const computedWidth = Math.floor(width ?? originalWidth);
    const computedHeight = Math.floor(height ?? originalHeight);

    return {
      originalWidth: Math.floor(originalWidth),
      originalHeight: Math.floor(originalHeight),
      width: Math.floor(computedWidth * scale),
      height: Math.floor(computedHeight * scale),
    };
  }

  /**
   * Extract text from the page
   */
  getText(): string {
    this.ensureOpen();
    const textPage = this.module._FPDFText_LoadPage(this.pageIdx);
    if (!textPage) {
      throw new Error("Failed to load text page");
    }

    try {
      const charCount = this.module._FPDFText_CountChars(textPage);

      if (charCount <= 0) {
        return "";
      }

      const bufferSize = (charCount + 1) * 2;
      const textPtr = this.module.wasmExports.malloc(bufferSize);

      try {
        const length = this.module._FPDFText_GetText(textPage, 0, charCount, textPtr);

        if (length <= 0) {
          return "";
        }

        // Convert the UTF-16LE buffer to a JavaScript string
        // Subtract 1 from length to remove the null terminator
        const buffer = new Uint8Array(this.module.HEAPU8.buffer, textPtr, (length - 1) * 2);
        const text = new TextDecoder("utf-16le").decode(buffer);

        return text;
      } finally {
        this.module.wasmExports.free(textPtr);
      }
    } finally {
      this.module._FPDFText_ClosePage(textPage);
    }
  }

  /**
   * Get every character on the page with its position. Boxes are in points from the top-left corner
   * of the page as `render()` draws it, so multiply them by the render scale to get bitmap pixels.
   *
   * The list includes the spaces and line breaks PDFium inserts between words and lines, marked as
   * `generated`, so joining every `char` gives the same string as `getText()`. Pass options to add
   * font and color fields. The first call loads the page's text data, which the page keeps until
   * you close it.
   */
  getTextChars(options: PDFiumTextCharOptions = {}): PDFiumTextChar[] {
    const textPage = this.loadTextPage();
    const count = this.module._FPDFText_CountChars(textPage);
    if (count <= 0) {
      return [];
    }

    const rotation = this.module._FPDFPage_GetRotation(this.pageIdx);
    const toDisplayRect = this.getDisplayTransform();

    // Out-parameters: four doubles for the tight box, then four floats or uint32s
    let scratchPtr = 0;
    let fontNamePtr = 0;
    let fontNameSize = 0;
    try {
      scratchPtr = this.module.wasmExports.malloc(48);
      if (scratchPtr === 0) {
        throw new Error("Failed to allocate memory for text characters");
      }
      const tightPtr = scratchPtr;
      const smallPtr = scratchPtr + 32;
      const fontNameDecoder = new TextDecoder();

      const chars: PDFiumTextChar[] = [];
      for (let index = 0; index < count; index++) {
        const generated = this.module._FPDFText_IsGenerated(textPage, index) === 1;
        const codePoint = this.module._FPDFText_GetUnicode(textPage, index);

        this.module._FPDFText_GetCharBox(textPage, index, tightPtr, tightPtr + 8, tightPtr + 16, tightPtr + 24);
        this.module._FPDFText_GetLooseCharBox(textPage, index, smallPtr);
        // Read after the calls, since memory growth replaces the buffer
        let view = new DataView(this.module.HEAPU8.buffer);
        const box = toDisplayRect(
          view.getFloat64(tightPtr, true),
          view.getFloat64(tightPtr + 24, true),
          view.getFloat64(tightPtr + 8, true),
          view.getFloat64(tightPtr + 16, true),
        );
        const looseBox = toDisplayRect(
          view.getFloat32(smallPtr, true),
          view.getFloat32(smallPtr + 4, true),
          view.getFloat32(smallPtr + 8, true),
          view.getFloat32(smallPtr + 12, true),
        );

        const char: PDFiumTextChar = {
          char: codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "�",
          box,
          looseBox,
          generated,
        };

        if (options.fontSize) {
          char.fontSize = generated ? null : this.module._FPDFText_GetFontSize(textPage, index);
        }
        if (options.fontName) {
          char.fontName = null;
          if (!generated) {
            // Returns the name's length in bytes, with the null terminator, and copies it only if it fits
            const size = this.module._FPDFText_GetFontInfo(textPage, index, 0, 0, 0);
            if (size > 1) {
              if (size > fontNameSize) {
                this.module.wasmExports.free(fontNamePtr);
                fontNamePtr = this.module.wasmExports.malloc(size);
                fontNameSize = fontNamePtr === 0 ? 0 : size;
              }
              if (fontNamePtr !== 0) {
                this.module._FPDFText_GetFontInfo(textPage, index, fontNamePtr, size, 0);
                char.fontName = fontNameDecoder.decode(this.module.HEAPU8.slice(fontNamePtr, fontNamePtr + size - 1));
              }
            }
          }
        }
        if (options.fontWeight) {
          const weight = generated ? -1 : this.module._FPDFText_GetFontWeight(textPage, index);
          char.fontWeight = weight < 0 ? null : weight;
        }
        if (options.angle) {
          const angle = generated ? -1 : this.module._FPDFText_GetCharAngle(textPage, index);
          // PDFium measures clockwise in page space, so add the page's clockwise rotation
          char.angle = angle < 0 ? null : (angle + (rotation * Math.PI) / 2) % (2 * Math.PI);
        }
        if (options.fillColor) {
          char.fillColor = null;
          if (
            !generated &&
            this.module._FPDFText_GetFillColor(textPage, index, smallPtr, smallPtr + 4, smallPtr + 8, smallPtr + 12)
          ) {
            view = new DataView(this.module.HEAPU8.buffer);
            char.fillColor = {
              r: view.getUint32(smallPtr, true),
              g: view.getUint32(smallPtr + 4, true),
              b: view.getUint32(smallPtr + 8, true),
              a: view.getUint32(smallPtr + 12, true),
            };
          }
        }

        chars.push(char);
      }
      return chars;
    } finally {
      this.module.wasmExports.free(scratchPtr);
      this.module.wasmExports.free(fontNamePtr);
    }
  }

  /**
   * Returns a function that turns a rectangle in PDF page space (origin at the bottom-left, before
   * rotation) into the top-left coordinates of the page as rendered, the same way PDFium places the
   * page when it renders: relative to the crop box, then rotated clockwise by the page's rotation.
   */
  private getDisplayTransform(): PDFiumDisplayTransform {
    this.ensureOpen();
    if (this.displayTransform !== null) {
      return this.displayTransform;
    }
    // Quarter turns clockwise
    const rotation = this.module._FPDFPage_GetRotation(this.pageIdx);
    const rectPtr = this.module.wasmExports.malloc(16);
    if (rectPtr === 0) {
      throw new Error("Failed to allocate memory for the page bounding box");
    }
    let bbox: { left: number; top: number; right: number; bottom: number };
    try {
      if (!this.module._FPDF_GetPageBoundingBox(this.pageIdx, rectPtr)) {
        throw new Error("Failed to get the page bounding box");
      }
      const view = new DataView(this.module.HEAPU8.buffer);
      bbox = {
        left: view.getFloat32(rectPtr, true),
        top: view.getFloat32(rectPtr + 4, true),
        right: view.getFloat32(rectPtr + 8, true),
        bottom: view.getFloat32(rectPtr + 12, true),
      };
    } finally {
      this.module.wasmExports.free(rectPtr);
    }

    const toDisplay = (x: number, y: number): [number, number] => {
      switch (rotation) {
        case 1:
          return [y - bbox.bottom, x - bbox.left];
        case 2:
          return [bbox.right - x, y - bbox.bottom];
        case 3:
          return [bbox.top - y, bbox.right - x];
        default:
          return [x - bbox.left, bbox.top - y];
      }
    };

    this.displayTransform = (left, top, right, bottom) => {
      const [x1, y1] = toDisplay(left, top);
      const [x2, y2] = toDisplay(right, bottom);
      return {
        left: Math.min(x1, x2),
        top: Math.min(y1, y2),
        right: Math.max(x1, x2),
        bottom: Math.max(y1, y2),
      };
    };
    return this.displayTransform;
  }

  async render(options: PDFiumPageRenderParams = {}): Promise<PDFiumPageRender> {
    this.ensureOpen();
    let formIdx: number | null = null;
    const renderOptions: PDFiumPageRenderOptionsValidated = {
      ...DEFAULT_PAGE_RENDER_OPTIONS,
      ...options,
    };

    const { colorSpace, render, renderFormFields, transparent } = renderOptions;
    const { width, height, originalWidth, originalHeight } = this.getSize(renderOptions);

    if (renderFormFields) {
      formIdx = this.document.initializeFormFields(); // will be initialized only once
      this.module._FORM_OnAfterLoadPage(this.pageIdx, formIdx);
    }

    const gray = colorSpace === "Gray";
    // PDFium draws color as BGRA, and the REVERSE_BYTE_ORDER flag below turns that into RGBA
    const format = gray ? FPDFBitmap.Gray : FPDFBitmap.BGRA;
    const bytesPerPixel = gray ? 1 : 4;
    const buffSize = width * height * bytesPerPixel;
    const ptr = this.module.wasmExports.malloc(buffSize);
    let bitmap: number | null = null;

    if (ptr === 0) {
      throw new Error("Failed to allocate memory for bitmap");
    }

    try {
      bitmap = this.module._FPDFBitmap_CreateEx(width, height, format, ptr, width * bytesPerPixel);

      // Gray bitmaps have no alpha channel, so transparency only applies to RGBA.
      const fillColor = transparent && !gray ? 0x00000000 : 0xffffffff;
      this.module._FPDFBitmap_FillRect(
        bitmap,
        0, // left
        0, // top
        width, // width
        height, // height
        fillColor, // 0xAARRGGBB: 0xFFFFFFFF = opaque white, 0x00000000 = transparent
      );

      let flags = FPDFRenderFlag.ANNOT | FPDFRenderFlag.LCD_TEXT;

      flags = gray ? flags | FPDFRenderFlag.GRAYSCALE : flags | FPDFRenderFlag.REVERSE_BYTE_ORDER;

      this.module._FPDF_RenderPageBitmap(
        bitmap,
        this.pageIdx,
        0, // start_x
        0, // start_y
        width, // size_x
        height, // size_y
        0, // rotate (0, normal)
        flags, // flags
      );

      if (formIdx !== null) {
        // Second draw pass – draw the interactive form widgets on top of previously draw call
        // Remove ANNOT flags to avoid rendering popup annotations (e.g. tooltips).
        const formFlags = flags & ~FPDFRenderFlag.ANNOT;
        this.module._FPDF_FFLDraw(
          formIdx,
          bitmap,
          this.pageIdx,
          0, // start_x
          0, // start_y
          width, // size_x
          height, // size_y
          0, // rotate (0, normal)
          formFlags, // flags
        );

        this.module._FORM_OnBeforeClosePage(this.pageIdx, formIdx);
      }

      const image = await this.convertBitmapToImage({
        render,
        width,
        height,
        // ⚠️ creation of a copy is necessary to avoid memory corruption
        data: this.module.HEAPU8.slice(ptr, ptr + buffSize),
      });

      return {
        width,
        height,
        originalHeight,
        originalWidth,
        data: image,
      };
    } finally {
      // always clean up resources in case of success / error
      if (bitmap !== null) {
        this.module._FPDFBitmap_Destroy(bitmap);
      }

      this.module.wasmExports.free(ptr);
    }
  }

  async convertBitmapToImage(
    options: {
      render: PDFiumRenderFunction;
    } & PDFiumRenderOptions,
  ): Promise<Uint8Array> {
    return await convertBitmapToImage(options);
  }

  getObjectCount(): number {
    this.ensureOpen();
    return this.module._FPDFPage_CountObjects(this.pageIdx);
  }

  getObject(i: number): PDFiumObject {
    this.ensureOpen();
    const object = this.module._FPDFPage_GetObject(this.pageIdx, i);
    return PDFiumObjectBase.create({
      module: this.module,
      objectIdx: object,
      documentIdx: this.documentIdx,
      pageIdx: this.pageIdx,
      loadTextPage: () => this.loadTextPage(),
      ensurePageOpen: () => this.ensureOpen(),
      getDisplayTransform: () => this.getDisplayTransform(),
    });
  }

  *objects(): Generator<PDFiumObject> {
    const objectsCount = this.getObjectCount();
    for (let i = 0; i < objectsCount; i++) {
      yield this.getObject(i);
    }
  }
}
