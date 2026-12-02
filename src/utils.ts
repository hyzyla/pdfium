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
