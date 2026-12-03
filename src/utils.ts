import { lengthBytesUTF8, stringToUTF8 } from "./emscripten.js";
import type { PDFiumRenderFunction, PDFiumRenderOptions } from "./types.js";
import type * as t from "./vendor/pdfium.js";

export async function convertBitmapToImage(
  options: {
    render: PDFiumRenderFunction;
  } & PDFiumRenderOptions,
): Promise<Uint8Array> {
  const { data, render } = options;

  if (typeof render === "function") {
    return await render(options);
  }

  return data;
}

export function readUInt16LE(buffer: Uint8Array, offset = 0): number {
  return buffer[offset] | (buffer[offset + 1] << 8);
}

/**
 * Converts a JavaScript string to a null-terminated C string and returns
 * a pointer to the allocated memory.
 *
 * Remember to free the allocated memory using the `free` function after
 * you're done with the string.
 */
export function stringToCString(module: t.PDFium, str: string): number {
  // Get the length of the UTF-8 string including the null terminator
  const length = lengthBytesUTF8(str) + 1;

  // Allocate memory for the string
  const passwordPtr = module.wasmExports.malloc(length);

  // Copy the string to the allocated memory
  stringToUTF8(str, module.HEAPU8, passwordPtr, length);

  return passwordPtr;
}

/**
 * Reads a string from a PDFium function that fills a buffer with a null-terminated string. PDFium
 * returns the size it needs in bytes when called without a buffer, so call it twice. Returns null
 * when the string is empty.
 */
export function readPDFiumString(
  module: t.PDFium,
  read: (buffer: number, length: number) => number,
  encoding: "utf-8" | "utf-16le" = "utf-8",
): string | null {
  const terminatorSize = encoding === "utf-16le" ? 2 : 1;
  const size = read(0, 0);
  if (size <= terminatorSize) {
    return null;
  }
  const ptr = module.wasmExports.malloc(size);
  if (ptr === 0) {
    throw new Error("Failed to allocate memory for a string");
  }
  try {
    read(ptr, size);
    return new TextDecoder(encoding).decode(module.HEAPU8.subarray(ptr, ptr + size - terminatorSize));
  } finally {
    module.wasmExports.free(ptr);
  }
}
