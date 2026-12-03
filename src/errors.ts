/**
 * Why PDFium couldn't load a document, named after PDFium's `FPDF_ERR_*` codes.
 *
 * - `UNKNOWN`: unknown error
 * - `FILE`: file not found or could not be opened
 * - `FORMAT`: not a PDF, or corrupted
 * - `PASSWORD`: password required, or the password is wrong
 * - `SECURITY`: unsupported security scheme
 * - `PAGE`: page not found or content error
 */
export type PDFiumErrorCode = "UNKNOWN" | "FILE" | "FORMAT" | "PASSWORD" | "SECURITY" | "PAGE";

/**
 * Thrown when PDFium can't load a document. Check `code` rather than the message.
 */
export class PDFiumError extends Error {
  readonly code: PDFiumErrorCode;

  constructor(code: PDFiumErrorCode, message: string) {
    super(message);
    this.name = "PDFiumError";
    this.code = code;
  }
}
