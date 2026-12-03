# Extract text from PDF page

You can extract text from the PDF page objects using the `getText` method of the `PDFiumPage` object

```ts
import { promises as fs } from "fs";

import { PDFiumLibrary } from "@hyzyla/pdfium";

async function main() {
  const buff = await fs.readFile("document.pdf");

  // Initialize the library
  const library = await PDFiumLibrary.init();

  // Load the document from the buffer
  const document = await library.loadDocument(buff);

  // Extract text from all pages
  for (const page of document.pages()) {
    console.log(`Page ${page.number + 1}:`);
    const text = page.getText();
    console.log(text);
    console.log("-------------------");
  }

  // Save text from a specific page to a file
  const page = document.getPage(0);
  const text = page.getText();
  await fs.writeFile("page1.txt", text);

  // Do not forget to destroy the document and the library
  // when you are done.
  document.destroy();
  library.destroy();
}

main();
```

## Text of individual objects

`page.objects()` returns the page's content as objects, and text objects have their own `getText` method. A text object usually holds a word or a line, not a whole paragraph.

```ts
for (const object of page.objects()) {
  if (object.type === "text") {
    console.log(object.getText());
  }
}
```

The first `getText` call on a text object loads the page's text data. It stays in memory until you close the page with `page.close()` or destroy the document.

`getFont` returns the font a text object is drawn with:

```ts
object.getFont();
// { name: "ArialMT", familyName: "Arial", isEmbedded: true, weight: 400 }
```

When `isEmbedded` is false, the font isn't stored in the PDF, so viewers draw the text with a similar font they have and it can look different from what the author saw. For such fonts `familyName` is `null`.

## Character positions

`page.getTextChars()` returns every character on the page with its position. Use it to highlight search results, draw over a rendered page or find the text to redact.

```ts
const chars = page.getTextChars();
const text = chars.map((c) => c.char).join(""); // same as page.getText()

// Find a phrase and get the boxes of its characters
const start = text.indexOf("Total due");
const boxes = chars.slice(start, start + "Total due".length).map((c) => c.looseBox);

// Boxes are in points, so multiply them by the render scale
const scale = 2;
const { data, width, height } = await page.render({ scale, render: "bitmap" });
for (const box of boxes) {
  const x = box.left * scale;
  const y = box.top * scale;
  const w = (box.right - box.left) * scale;
  const h = (box.bottom - box.top) * scale;
  // draw a highlight at x, y, w, h
}
```

Boxes are measured in points from the top-left corner of the page as `page.render()` draws it, with the page's rotation and crop box already applied. Each character has two:

- `box` fits tightly around the glyph.
- `looseBox` spans the font's full line height, so every box on a line has the same top and bottom. It's usually the better choice for highlights and redaction.

The list also contains the spaces and line breaks that PDFium inserts between words and lines. They have `generated: true` and a zero-size box. Because they're included, joining every `char` gives the same string as `page.getText()`, and a position in that string is the same position in the list. One exception: a character such as an emoji takes two positions in a JavaScript string, so positions after it shift.

### Font and color

Pass options to add more fields to each character:

```ts
const chars = page.getTextChars({ fontSize: true, fontName: true, fontWeight: true, angle: true, fillColor: true });
// { char: "T", box, looseBox, generated: false, fontSize: 12, fontName: "Helvetica-Bold",
//   fontWeight: 700, angle: 0, fillColor: { r: 0, g: 0, b: 0, a: 255 } }
```

`angle` is in radians, clockwise as the page is displayed. Generated characters get `null` for these fields.

The first call loads the page's text data, which stays in memory until you close the page with `page.close()`. With the [Web Worker client](./06-web-workers.md), `getTextChars` works the same way but returns a promise.
