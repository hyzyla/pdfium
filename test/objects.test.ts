import { promises as fs } from "node:fs";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { type PDFiumObject, type PDFiumPage, PDFiumLibrary, type PDFiumRect } from "../src/index.esm";
import { buildPdf } from "./helpers";

// Leaf objects in drawing order, walking into form objects
function leaves(objects: Iterable<PDFiumObject>): PDFiumObject[] {
  return [...objects].flatMap((object) => (object.type === "form" ? leaves(object.objects()) : [object]));
}

function round(rect: PDFiumRect): PDFiumRect {
  return {
    left: Math.round(rect.left * 100) / 100,
    top: Math.round(rect.top * 100) / 100,
    right: Math.round(rect.right * 100) / 100,
    bottom: Math.round(rect.bottom * 100) / 100,
  };
}

// Fails unless every dark pixel of the rendered page lies inside one of `rects`
async function expectInkInside(page: PDFiumPage, rects: PDFiumRect[]) {
  const scale = 2;
  const { data, width, height } = await page.render({ scale, colorSpace: "Gray", render: "bitmap" });
  let ink = 0;
  let stray = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] < 128) {
        ink++;
        const inside = rects.some(
          (r) =>
            x >= r.left * scale - 1 && x <= r.right * scale + 1 && y >= r.top * scale - 1 && y <= r.bottom * scale + 1,
        );
        if (!inside) stray++;
      }
    }
  }
  expect(ink).toBeGreaterThan(100);
  expect(stray).toBe(0);
}

describe("object bounds and form objects", () => {
  let library: PDFiumLibrary;

  beforeAll(async () => {
    library = await PDFiumLibrary.init({ wasmBinary: await fs.readFile("./src/vendor/pdfium.wasm") });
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

  test("measures bounds from the top-left of the page", async () => {
    await withPage(buildPdf({ content: "100 200 50 40 re f" }), (page) => {
      const [rect] = page.objects();
      expect(round(rect.getBounds())).toEqual({ left: 100, top: 792 - 240, right: 150, bottom: 792 - 200 });
    });
  });

  for (const rotate of [0, 90, 180, 270]) {
    test(`places bounds where the page renders them, /Rotate ${rotate} with a crop box`, async () => {
      const content =
        "100 200 50 40 re f BT /F1 48 Tf 150 300 Td (HI) Tj ET q 0.7 0.7 -0.7 0.7 250 380 cm 0 0 60 20 re f Q";
      await withPage(buildPdf({ content, rotate, cropBox: [50, 60, 400, 500] }), async (page) => {
        const objects = [...page.objects()];
        expect(objects.map((object) => object.type)).toEqual(["path", "text", "path"]);
        await expectInkInside(
          page,
          objects.map((object) => object.getBounds()),
        );
      });
    });
  }

  test("walks into nested form objects and maps their bounds to the page", async () => {
    // Fm1 is drawn at (200, 300) and scales its content 2× with an offset of (10, 20). Inside it, Fm2
    // moves its content 60 to the right. Each draws a filled rectangle.
    const content = "q 1 0 0 1 200 300 cm /Fm1 Do Q";
    const forms = {
      Fm1: { bbox: [0, 0, 100, 100], matrix: [2, 0, 0, 2, 10, 20], content: "0 0 50 40 re f /Fm2 Do" },
      Fm2: { bbox: [0, 0, 100, 100], matrix: [1, 0, 0, 1, 60, 0], content: "0 0 10 10 re f" },
    };
    await withPage(buildPdf({ content, forms }), async (page) => {
      const [fm1] = page.objects();
      if (fm1.type !== "form") throw new Error("expected a form object");
      expect(fm1.getObjectCount()).toBe(2);

      const [outerRect, fm2] = fm1.objects();
      if (fm2.type !== "form") throw new Error("expected a nested form object");
      const [innerRect] = fm2.objects();

      // Page space: Fm1's rectangle covers x 210–310, y 320–400; Fm2's covers x 330–350, y 320–340
      expect(round(outerRect.getBounds())).toEqual({ left: 210, top: 392, right: 310, bottom: 472 });
      expect(round(innerRect.getBounds())).toEqual({ left: 330, top: 452, right: 350, bottom: 472 });
      expect(round(fm2.getBounds())).toEqual({ left: 330, top: 452, right: 350, bottom: 472 });
      expect(round(fm1.getBounds())).toEqual({ left: 210, top: 392, right: 350, bottom: 472 });

      await expectInkInside(
        page,
        leaves(page.objects()).map((object) => object.getBounds()),
      );
    });
  });

  test("reads text and fonts inside form objects", async () => {
    const content = "q 0 1 -1 0 300 100 cm /Fm1 Do Q";
    const forms = { Fm1: { bbox: [0, 0, 300, 100], content: "BT /F1 36 Tf 10 20 Td (Inside) Tj ET" } };
    await withPage(buildPdf({ content, forms }), async (page) => {
      const [text] = leaves(page.objects());
      if (text.type !== "text") throw new Error("expected a text object");
      expect(text.getText()).toBe("Inside");
      expect(text.getFont().name).toBe("Helvetica");
      // Turned a quarter turn, so the text runs up the page and its box is taller than wide
      const bounds = text.getBounds();
      expect(bounds.bottom - bounds.top).toBeGreaterThan(bounds.right - bounds.left);
      await expectInkInside(page, [bounds]);
    });
  });

  test("refuses to read objects of a closed page", async () => {
    const content = "q /Fm1 Do Q";
    const forms = { Fm1: { bbox: [0, 0, 100, 100], content: "0 0 10 10 re f" } };
    await withPage(buildPdf({ content, forms }), (page) => {
      const [form] = page.objects();
      page.close();
      expect(() => form.getBounds()).toThrow("Page is closed");
      expect(() => form.type === "form" && form.getObjectCount()).toThrow("Page is closed");
    });
  });
});
