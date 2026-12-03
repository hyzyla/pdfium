# Page objects

`page.objects()` returns what the page draws as objects. Each has a `type`: `"text"`, `"image"`, `"path"` (lines and shapes), `"shading"` or `"form"`.

```ts
for (const object of page.objects()) {
  console.log(object.type, object.getBounds());
}
```

## Bounds

`getBounds()` returns the box an object covers, in points from the top-left corner of the page as `page.render()` draws it. It uses the same coordinates as [character positions](./05-extract-text-from-page.md#character-positions), with the page's rotation and crop box already applied, so multiply by the render scale to get bitmap pixels. For a rotated or skewed object it's the smallest upright box around it.

```ts
const scale = 2;
const { data } = await page.render({ scale, render: "bitmap" });

for (const object of page.objects()) {
  if (object.type === "image") {
    const { left, top, right, bottom } = object.getBounds();
    // the image covers x from left * scale to right * scale, y from top * scale to bottom * scale
  }
}
```

## Form objects

A form object is a group of objects that the page draws as one, often a logo, a stamp or a whole page imported from another PDF. `page.objects()` returns the form object, not what's inside it. Form objects have their own `objects()`, which can contain more form objects:

```ts
import type { PDFiumObject } from "@hyzyla/pdfium";

// Every object on the page, including those inside form objects
function* allObjects(objects: Iterable<PDFiumObject>): Generator<PDFiumObject> {
  for (const object of objects) {
    if (object.type === "form") {
      yield* allObjects(object.objects());
    } else {
      yield object;
    }
  }
}

for (const object of allObjects(page.objects())) {
  if (object.type === "image") {
    console.log(object.getBounds());
  }
}
```

Objects inside a form report their bounds on the page too, not relative to the form, and text objects inside forms support `getText()` and `getFont()`.

Objects belong to their page. After `page.close()`, calling their methods throws.
