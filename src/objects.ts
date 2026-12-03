import { BYTES_PER_PIXEL, FPDFBitmap, FPDFPageObjectType } from "./constants.js";
import type {
  PDFiumFont,
  PDFiumImageObjectRaw,
  PDFiumImageObjectRender,
  PDFiumImageObjectRenderParams,
  PDFiumObjectType,
} from "./objects.types.js";
import type { PDFiumDisplayTransform, PDFiumRect } from "./page.types.js";
import { convertBitmapToImage, readPDFiumString, readUInt16LE } from "./utils.js";
import type * as t from "./vendor/pdfium.js";

type PDFiumObjectOptions = {
  module: t.PDFium;
  objectIdx: number;
  documentIdx: number;
  pageIdx: number;
  // Returns the page's text page, loading it on first use
  loadTextPage: () => number;
  // Throws when the page has been closed, since its objects are freed with it
  ensurePageOpen: () => void;
  getDisplayTransform: () => PDFiumDisplayTransform;
  // Maps the object's coordinates to page space. Set for objects inside form objects, whose
  // coordinates are relative to the form.
  matrix?: Matrix;
};

// A PDF transformation matrix [a b c d e f], which maps (x, y) to (a*x + c*y + e, b*x + d*y + f)
type Matrix = [number, number, number, number, number, number];

// Applies `first`, then `second`
function multiplyMatrices(first: Matrix, second: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

export abstract class PDFiumObjectBase {
  public abstract readonly type: PDFiumObjectType;

  protected readonly module: t.PDFium;
  protected readonly documentIdx: number;
  protected readonly pageIdx: number;
  protected readonly objectIdx: number;
  protected readonly ensurePageOpen: () => void;
  protected readonly options: PDFiumObjectOptions;

  constructor(options: PDFiumObjectOptions) {
    this.module = options.module;
    this.objectIdx = options.objectIdx;
    this.documentIdx = options.documentIdx;
    this.pageIdx = options.pageIdx;
    this.ensurePageOpen = options.ensurePageOpen;
    this.options = options;
  }

  /**
   * Get the box the object covers on the page, in points from the top-left corner of the page as
   * `page.render()` draws it, the same coordinates as `page.getTextChars()`. For a rotated or skewed
   * object it's the smallest upright box around it.
   */
  getBounds(): PDFiumRect {
    this.ensurePageOpen();
    const ptr = this.module.wasmExports.malloc(16);
    if (ptr === 0) {
      throw new Error("Failed to allocate memory for the object bounds");
    }
    let corners: [number, number][];
    try {
      if (!this.module._FPDFPageObj_GetBounds(this.objectIdx, ptr, ptr + 4, ptr + 8, ptr + 12)) {
        throw new Error("Failed to get the object bounds");
      }
      const view = new DataView(this.module.HEAPU8.buffer);
      const left = view.getFloat32(ptr, true);
      const bottom = view.getFloat32(ptr + 4, true);
      const right = view.getFloat32(ptr + 8, true);
      const top = view.getFloat32(ptr + 12, true);
      corners = [
        [left, bottom],
        [right, bottom],
        [left, top],
        [right, top],
      ];
    } finally {
      this.module.wasmExports.free(ptr);
    }

    const { matrix } = this.options;
    if (matrix) {
      const [a, b, c, d, e, f] = matrix;
      corners = corners.map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    }
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    return this.options.getDisplayTransform()(Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys));
  }

  static create(options: PDFiumObjectOptions): PDFiumObject {
    const type = options.module._FPDFPageObj_GetType(options.objectIdx);
    switch (type) {
      case FPDFPageObjectType.TEXT:
        return new PDFiumTextObject(options);
      case FPDFPageObjectType.PATH:
        return new PDFiumPathObject(options);
      case FPDFPageObjectType.IMAGE:
        return new PDFiumImageObject(options);
      case FPDFPageObjectType.SHADING:
        return new PDFiumShadingObject(options);
      case FPDFPageObjectType.FORM:
        return new PDFiumFormObject(options);
      default:
        throw new Error(`Unknown object type: ${type}`);
    }
  }
}

export class PDFiumTextObject extends PDFiumObjectBase {
  type = "text" as const;
  private readonly loadTextPage: () => number;

  constructor(options: PDFiumObjectOptions) {
    super(options);
    this.loadTextPage = options.loadTextPage;
  }

  /**
   * Extract the text of this text object. A text object often holds a single word or line, so join
   * the text of several objects for longer text. The first call on a page loads the page's text
   * data, which the page keeps until you close it.
   */
  getText(): string {
    const textPage = this.loadTextPage();
    // Without a buffer it returns the size the text needs in bytes, UTF-16LE with a null terminator
    const size = this.module._FPDFTextObj_GetText(this.objectIdx, textPage, 0, 0);
    if (size <= 2) {
      return "";
    }
    const ptr = this.module.wasmExports.malloc(size);
    try {
      this.module._FPDFTextObj_GetText(this.objectIdx, textPage, ptr, size);
      return new TextDecoder("utf-16le").decode(this.module.HEAPU8.subarray(ptr, ptr + size - 2));
    } finally {
      this.module.wasmExports.free(ptr);
    }
  }

  /**
   * Get the font this text object is drawn with.
   */
  getFont(): PDFiumFont {
    this.ensurePageOpen();
    const font = this.module._FPDFTextObj_GetFont(this.objectIdx);
    if (!font) {
      throw new Error("Failed to get the font of the text object");
    }
    const weight = this.module._FPDFFont_GetWeight(font);
    const isEmbedded = this.module._FPDFFont_GetIsEmbedded(font) === 1;
    return {
      name:
        readPDFiumString(this.module, (buffer, length) =>
          this.module._FPDFFont_GetBaseFontName(font, buffer, length),
        ) ?? "",
      // For a font that isn't embedded, PDFium reports the family of the font it substitutes
      familyName: isEmbedded
        ? readPDFiumString(this.module, (buffer, length) => this.module._FPDFFont_GetFamilyName(font, buffer, length))
        : null,
      isEmbedded,
      // Standard fonts without a font descriptor report 0
      weight: weight > 0 ? weight : null,
    };
  }
}

export class PDFiumPathObject extends PDFiumObjectBase {
  type = "path" as const;
}

export class PDFiumImageObject extends PDFiumObjectBase {
  type = "image" as const;

  private static formatToBPP(format: number): number {
    switch (format) {
      case FPDFBitmap.Gray:
        return 1;
      case FPDFBitmap.BGR:
        return 3;
      case FPDFBitmap.BGRx:
      case FPDFBitmap.BGRA:
        return 4;
      default:
        throw new Error(`Unsupported bitmap format: ${format as number}`);
    }
  }

  /**
   * Return the raw uncompressed image data.
   */
  async getImageDataRaw(): Promise<PDFiumImageObjectRaw> {
    this.ensurePageOpen();
    const bufferSize = this.module._FPDFImageObj_GetImageDataRaw(this.objectIdx, 0, 0);
    if (!bufferSize) {
      throw new Error("Failed to get bitmap from image object.");
    }

    const bufferPtr = this.module.wasmExports.malloc(bufferSize);

    if (!this.module._FPDFImageObj_GetImageDataRaw(this.objectIdx, bufferPtr, bufferSize)) {
      throw new Error("Failed to get bitmap buffer.");
    }

    const oData = this.module.HEAPU8.slice(bufferPtr, bufferPtr + bufferSize);
    this.module.wasmExports.free(bufferPtr);

    // Width and height of the image in pixels will be written to these pointers as 16-bit integers (2 bytes each):
    // [ ... width (2 bytes) ... | ... height (2 bytes) ... ]
    const sizePtr = this.module.wasmExports.malloc(2 + 2);
    const widthPtr = sizePtr;
    const heightPtr = sizePtr + 2;

    if (!this.module._FPDFImageObj_GetImagePixelSize(this.objectIdx, widthPtr, heightPtr)) {
      throw new Error("Failed to get image size.");
    }

    const widthBuffer = this.module.HEAPU8.slice(widthPtr, widthPtr + 2);
    const heightBuffer = this.module.HEAPU8.slice(heightPtr, heightPtr + 2);
    this.module.wasmExports.free(sizePtr);

    const width = readUInt16LE(widthBuffer);
    const height = readUInt16LE(heightBuffer);

    const filtersCount = this.module._FPDFImageObj_GetImageFilterCount(this.objectIdx);
    const filters: string[] = [];
    for (let i = 0; i < filtersCount; i++) {
      const filterSize = this.module._FPDFImageObj_GetImageFilter(this.objectIdx, i, 0, 0);
      const filterPtr = this.module.wasmExports.malloc(filterSize);
      if (!this.module._FPDFImageObj_GetImageFilter(this.objectIdx, i, filterPtr, filterSize)) {
        throw new Error("Failed to get image filter.");
      }
      const filterBuffer = this.module.HEAPU8.slice(filterPtr, filterPtr + filterSize - 1);
      const filter = new TextDecoder().decode(filterBuffer).trim();

      this.module.wasmExports.free(filterPtr);
      filters.push(filter);
    }

    return {
      width: width,
      height: height,
      data: oData,
      filters: filters,
    };
  }

  /**
   * Render the image object to a buffer with the specified render function.
   */
  async render(
    options: PDFiumImageObjectRenderParams = {
      render: "bitmap",
    },
  ): Promise<PDFiumImageObjectRender> {
    this.ensurePageOpen();
    // The caller owns this bitmap and has to destroy it, which also frees its buffer
    const bitmapIdx = this.module._FPDFImageObj_GetBitmap(this.objectIdx);
    if (!bitmapIdx) {
      throw new Error("Failed to get bitmap from image object.");
    }

    let stride: number;
    let width: number;
    let height: number;
    let format: number;
    let oData: Uint8Array;
    try {
      const bufferPtr = this.module._FPDFBitmap_GetBuffer(bitmapIdx);
      if (!bufferPtr) {
        throw new Error("Failed to get bitmap buffer.");
      }

      // Stride is the number of bytes per row, it might be larger than width * bytesPerPixel
      // and is used for alignment in the bitmap buffer (e.g. 4-byte alignment)
      stride = this.module._FPDFBitmap_GetStride(bitmapIdx);

      // Width and height of the image in pixels
      width = this.module._FPDFBitmap_GetWidth(bitmapIdx);
      height = this.module._FPDFBitmap_GetHeight(bitmapIdx);

      // Format of the image: 1 - Gray, 2 - BGR, 3 - BGRx, 4 - BGRA
      format = this.module._FPDFBitmap_GetFormat(bitmapIdx);

      // Copy the buffer from the WASM heap to a JS Uint8Array
      oData = this.module.HEAPU8.slice(bufferPtr, bufferPtr + height * stride);
    } finally {
      this.module._FPDFBitmap_Destroy(bitmapIdx);
    }

    // Here is BBP (bytes per pixel) for the original image
    const oBPP = PDFiumImageObject.formatToBPP(format);

    // Currently we only support converting to RGBA (4 bytes per pixel)
    const tBPP = BYTES_PER_PIXEL;

    // Create a new buffer for the target image and fill it with white color
    const tData = new Uint8Array(width * height * tBPP);
    // Fill the buffer with transparent white color
    tData.fill(255);

    // Iterate over the rows of the original and target images
    for (let rowIndex = 0; rowIndex < height; rowIndex++) {
      const tRowStart = rowIndex * tBPP * width;
      const oRowStart = rowIndex * stride;

      // Iterate over the columns of the original and target images
      for (let columnIndex = 0; columnIndex < width; columnIndex++) {
        const tPixelStart = tRowStart + columnIndex * tBPP;
        const oPixelStart = oRowStart + columnIndex * oBPP;

        // conver from original format to RGBA
        // =================
        switch (format) {
          case FPDFBitmap.Gray: {
            // Grayscale: Copy the gray value to R, G, B, and set A to 255
            const gray = oData[oPixelStart];
            tData[tPixelStart + 0] = gray; // R
            tData[tPixelStart + 1] = gray; // G
            tData[tPixelStart + 2] = gray; // B
            // A is already set to 255 by Buffer.alloc
            break;
          }
          case FPDFBitmap.BGR: {
            // BGR: Copy the values to RGB and set A to 255
            tData[tPixelStart + 0] = oData[oPixelStart + 2]; // R
            tData[tPixelStart + 1] = oData[oPixelStart + 1]; // G
            tData[tPixelStart + 2] = oData[oPixelStart + 0]; // B
            // A is already set to 255 by Buffer.alloc
            break;
          }
          case FPDFBitmap.BGRx: {
            // BGRx: Copy the values to RGB and set A to 255
            tData[tPixelStart + 0] = oData[oPixelStart + 2]; // R
            tData[tPixelStart + 1] = oData[oPixelStart + 1]; // G
            tData[tPixelStart + 2] = oData[oPixelStart + 0]; // B
            // A is already set to 255 by Buffer.alloc
            break;
          }
          case FPDFBitmap.BGRA: {
            // BGRA: Copy directly
            tData[tPixelStart + 0] = oData[oPixelStart + 2]; // R
            tData[tPixelStart + 1] = oData[oPixelStart + 1]; // G
            tData[tPixelStart + 2] = oData[oPixelStart + 0]; // B
            tData[tPixelStart + 3] = oData[oPixelStart + 3]; // A
            break;
          }
          default:
            throw new Error(`Unsupported bitmap format: ${format as number}`);
        }
        // switch case end
        // =================
      }
    }

    const image = await convertBitmapToImage({
      render: options.render,
      width: width,
      height: height,
      data: tData,
    });

    return {
      width: width,
      height: height,
      data: image,
    };
  }
}

export class PDFiumShadingObject extends PDFiumObjectBase {
  type = "shading" as const;
}

export class PDFiumFormObject extends PDFiumObjectBase {
  type = "form" as const;

  /**
   * Get the number of objects directly inside this form object.
   */
  getObjectCount(): number {
    this.ensurePageOpen();
    return this.module._FPDFFormObj_CountObjects(this.objectIdx);
  }

  /**
   * Get an object inside this form object by its index. The index is zero-based. It can be a form
   * object too, with objects of its own.
   */
  getObject(index: number): PDFiumObject {
    this.ensurePageOpen();
    const objectIdx = this.module._FPDFFormObj_GetObject(this.objectIdx, index);
    if (!objectIdx) {
      throw new Error(`No object at index ${index} in the form object`);
    }
    return PDFiumObjectBase.create({ ...this.options, objectIdx, matrix: this.getChildMatrix() });
  }

  /**
   * Iterate over the objects directly inside this form object.
   */
  *objects(): Generator<PDFiumObject> {
    const count = this.getObjectCount();
    for (let i = 0; i < count; i++) {
      yield this.getObject(i);
    }
  }

  // Objects inside a form report coordinates relative to the form, before the form object's own
  // matrix. Apply that matrix, then whatever maps this form object to the page.
  private getChildMatrix(): Matrix {
    const ptr = this.module.wasmExports.malloc(24);
    if (ptr === 0) {
      throw new Error("Failed to allocate memory for the form matrix");
    }
    try {
      if (!this.module._FPDFPageObj_GetMatrix(this.objectIdx, ptr)) {
        throw new Error("Failed to get the form object matrix");
      }
      const view = new DataView(this.module.HEAPU8.buffer);
      const own = [0, 4, 8, 12, 16, 20].map((offset) => view.getFloat32(ptr + offset, true)) as Matrix;
      return this.options.matrix ? multiplyMatrices(own, this.options.matrix) : own;
    } finally {
      this.module.wasmExports.free(ptr);
    }
  }
}

export type PDFiumObject =
  | PDFiumTextObject
  | PDFiumPathObject
  | PDFiumImageObject
  | PDFiumShadingObject
  | PDFiumFormObject;
