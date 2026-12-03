import { promises as fs } from "node:fs";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { type PDFiumPage, PDFiumLibrary, type PDFiumRect } from "../src/index.esm";
import { WorkerDispatcher } from "../src/worker/dispatcher";
import type { GetPageResult, LoadDocumentResult } from "../src/worker/protocol";

/**
 * Builds a one-page PDF that draws `content` with Helvetica as /F1.
 */
function buildPdf(options: { content: string; rotate?: number; cropBox?: number[] }): Uint8Array {
  const { content, rotate = 0, cropBox } = options;
  const crop = cropBox ? ` /CropBox [${cropBox.join(" ")}]` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${crop} /Rotate ${rotate} ` +
      "/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

type RawPage = {
  module: {
    wasmExports: { malloc(size: number): number; free(ptr: number): void };
    HEAPU8: Uint8Array;
    _FPDF_PageToDevice(...args: number[]): number;
  };
  pageIdx: number;
};

/**
 * Where PDFium itself places a page-space point on a rendered page, in points. FPDF_PageToDevice
 * rounds to whole pixels, so render the page 1000 times larger and divide.
 */
function pageToDevice(page: PDFiumPage, x: number, y: number): [number, number] {
  const { module, pageIdx } = page as unknown as RawPage;
  const { originalWidth, originalHeight } = page.getOriginalSize();
  const ptr = module.wasmExports.malloc(8);
  try {
    const q = 1000;
    module._FPDF_PageToDevice(
      pageIdx,
      0,
      0,
      Math.round(originalWidth * q),
      Math.round(originalHeight * q),
      0,
      x,
      y,
      ptr,
      ptr + 4,
    );
    const view = new DataView(module.HEAPU8.buffer);
    return [view.getInt32(ptr, true) / q, view.getInt32(ptr + 4, true) / q];
  } finally {
    module.wasmExports.free(ptr);
  }
}

describe("getTextChars", () => {
  let library: PDFiumLibrary;
  let wasmBinary: Buffer;

  beforeAll(async () => {
    wasmBinary = await fs.readFile("./src/vendor/pdfium.wasm");
    library = await PDFiumLibrary.init({ wasmBinary });
  });

  afterAll(() => {
    library.destroy();
  });

  async function withPage(bytes: Uint8Array, callback: (page: PDFiumPage) => Promise<void> | void) {
    const document = await library.loadDocument(bytes);
    try {
      await callback(document.getPage(0));
    } finally {
      document.destroy();
    }
  }

  test("joins to the same string as getText", async () => {
    const bytes = await fs.readFile("./test/data/test_7_with_form.pdf");
    await withPage(bytes, (page) => {
      const chars = page.getTextChars();
      expect(chars.map((c) => c.char).join("")).toBe(page.getText());

      const [first] = chars;
      expect(first.char).toBe("P");
      expect(first.generated).toBe(false);
      // The title sits near the top of the page, about 16pt tall
      expect(first.box.left).toBeCloseTo(58, 0);
      expect(first.box.top).toBeCloseTo(842 - 675.8, 0);
      expect(first.looseBox.bottom - first.looseBox.top).toBeCloseTo(17.9, 0);
      expect(first).not.toHaveProperty("fontSize");

      const generated = chars.filter((c) => c.generated);
      expect(generated.length).toBeGreaterThan(0);
      for (const c of generated) {
        expect([" ", "\r", "\n"]).toContain(c.char);
        expect(c.box.right - c.box.left).toBe(0);
      }
    });
  });

  test("adds font and color fields on request", async () => {
    const content = "BT /F1 24 Tf 1 0 0 rg 100 700 Td (Hi) Tj ET";
    await withPage(buildPdf({ content }), (page) => {
      const [h] = page.getTextChars({ fontSize: true, fontName: true, fontWeight: true, angle: true, fillColor: true });
      expect(h.char).toBe("H");
      expect(h.fontSize).toBe(24);
      expect(h.fontName).toBe("Helvetica");
      expect(h.fontWeight === null || typeof h.fontWeight === "number").toBe(true);
      expect(h.angle).toBeCloseTo(0, 5);
      expect(h.fillColor).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    });
  });

  test("returns null extras for generated characters", async () => {
    const bytes = await fs.readFile("./test/data/test_7_with_form.pdf");
    await withPage(bytes, (page) => {
      const generated = page.getTextChars({ fontSize: true, fontName: true, fillColor: true }).find((c) => c.generated);
      expect(generated).toMatchObject({ fontSize: null, fontName: null, fillColor: null });
    });
  });

  test("returns an empty list for a page without text", async () => {
    await withPage(buildPdf({ content: "0 0 100 100 re f" }), (page) => {
      expect(page.getTextChars()).toEqual([]);
    });
  });

  for (const rotate of [0, 90, 180, 270]) {
    test(`places boxes where the page renders them, /Rotate ${rotate} with a crop box`, async () => {
      const content = "BT /F1 48 Tf 150 300 Td (HI) Tj ET";
      await withPage(buildPdf({ content, rotate, cropBox: [50, 60, 400, 500] }), async (page) => {
        const { module } = page as unknown as RawPage;
        const chars = page.getTextChars();
        expect(chars.map((c) => c.char).join("")).toBe("HI");

        // Each box matches PDFium's own page-to-device mapping of the glyph's corners
        const { originalWidth, originalHeight } = page.getOriginalSize();
        expect(originalWidth).toBe(rotate % 180 === 0 ? 350 : 440);
        expect(originalHeight).toBe(rotate % 180 === 0 ? 440 : 350);
        const textPage = (page as unknown as { loadTextPage(): number }).loadTextPage();
        const raw = module as unknown as {
          _FPDFText_GetCharBox(...args: number[]): number;
        } & RawPage["module"];
        const ptr = raw.wasmExports.malloc(32);
        try {
          chars.forEach((c, i) => {
            raw._FPDFText_GetCharBox(textPage, i, ptr, ptr + 8, ptr + 16, ptr + 24);
            const view = new DataView(raw.HEAPU8.buffer);
            const [l, r, b, t] = [0, 8, 16, 24].map((o) => view.getFloat64(ptr + o, true));
            const [x1, y1] = pageToDevice(page, l, t);
            const [x2, y2] = pageToDevice(page, r, b);
            expect(c.box.left).toBeCloseTo(Math.min(x1, x2), 2);
            expect(c.box.top).toBeCloseTo(Math.min(y1, y2), 2);
            expect(c.box.right).toBeCloseTo(Math.max(x1, x2), 2);
            expect(c.box.bottom).toBeCloseTo(Math.max(y1, y2), 2);
          });
        } finally {
          raw.wasmExports.free(ptr);
        }

        // And the ink in the rendered bitmap falls inside the loose boxes
        const scale = 2;
        const { data, width, height } = await page.render({ scale, colorSpace: "Gray", render: "bitmap" });
        const inside = (rect: PDFiumRect, x: number, y: number) =>
          x >= rect.left * scale - 1 &&
          x <= rect.right * scale + 1 &&
          y >= rect.top * scale - 1 &&
          y <= rect.bottom * scale + 1;
        let ink = 0;
        let stray = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (data[y * width + x] < 128) {
              ink++;
              if (!chars.some((c) => inside(c.looseBox, x, y))) stray++;
            }
          }
        }
        expect(ink).toBeGreaterThan(100);
        expect(stray).toBe(0);
      });
    });
  }

  test("reports the angle as the page is displayed", async () => {
    // Text turned 90° counterclockwise in page space, which is 270° clockwise
    const content = "BT /F1 24 Tf 0 1 -1 0 300 300 Tm (Hi) Tj ET";
    for (const [rotate, expected] of [
      [0, (3 * Math.PI) / 2],
      [90, 0],
      [180, Math.PI / 2],
      [270, Math.PI],
    ]) {
      await withPage(buildPdf({ content, rotate }), (page) => {
        const [h] = page.getTextChars({ angle: true });
        expect(h.angle).toBeCloseTo(expected, 3);
      });
    }
  });

  test("works through the worker dispatcher", async () => {
    const dispatcher = new WorkerDispatcher(() =>
      PDFiumLibrary.init({ wasmBinary: wasmBinary.buffer.slice(0) as ArrayBuffer }),
    );
    try {
      const bytes = buildPdf({ content: "BT /F1 24 Tf 100 700 Td (Hi) Tj ET" });
      const doc = ((await dispatcher.dispatch({ id: 1, type: "loadDocument", bytes })).value as LoadDocumentResult).doc;
      const page = (
        (await dispatcher.dispatch({ id: 2, type: "doc.getPage", doc, pageIndex: 0 })).value as GetPageResult
      ).page;
      const result = await dispatcher.dispatch({ id: 3, type: "page.getTextChars", page, options: { fontSize: true } });
      expect(result.value).toMatchObject([
        { char: "H", generated: false, fontSize: 24 },
        { char: "i", generated: false, fontSize: 24 },
      ]);
    } finally {
      await dispatcher.dispatch({ id: 4, type: "destroy" });
    }
  });
});
