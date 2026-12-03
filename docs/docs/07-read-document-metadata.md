# Read document metadata

A PDF can store its title, author and a few other details in its Info dictionary. Read them with the `getMetaText` method of the `PDFiumDocument` object:

```ts
import { promises as fs } from "fs";

import { PDFiumLibrary } from "@hyzyla/pdfium";

async function main() {
  const buff = await fs.readFile("document.pdf");

  // Initialize the library
  const library = await PDFiumLibrary.init();

  // Load the document from the buffer
  const document = await library.loadDocument(buff);

  console.log(document.getMetaText("Title"));
  console.log(document.getMetaText("Author"));

  // Do not forget to destroy the document and the library
  // when you are done.
  document.destroy();
  library.destroy();
}

main();
```

The standard tags are `Title`, `Author`, `Subject`, `Keywords`, `Creator`, `Producer`, `CreationDate` and `ModDate`. `getMetaText` returns `null` when the document doesn't have the tag or its value is empty.

Dates come back as raw PDF date strings, such as `D:20240102030405Z`. Parse them yourself if you need a `Date`.

## In a Web Worker

`PDFiumWorkerDocument` has the same method, but it returns a promise:

```ts
const title = await doc.getMetaText("Title");
```
