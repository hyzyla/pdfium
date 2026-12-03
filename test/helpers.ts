type FormXObject = {
  content: string;
  bbox: number[];
  matrix?: number[];
};

/**
 * Builds a one-page PDF with a 612×792 media box. `content` draws the page, with Helvetica as /F1 and
 * each form in `forms` as an XObject of the same name. Forms can draw each other.
 */
export function buildPdf(options: {
  content: string;
  rotate?: number;
  cropBox?: number[];
  forms?: Record<string, FormXObject>;
}): Uint8Array {
  const { content, rotate = 0, cropBox, forms = {} } = options;
  const formNames = Object.keys(forms);
  const firstFormId = 6;
  const xobjects = formNames.map((name, i) => `/${name} ${firstFormId + i} 0 R`).join(" ");
  const resources = `<< /Font << /F1 5 0 R >> /XObject << ${xobjects} >> >>`;
  const stream = (dict: string, data: string) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;

  const crop = cropBox ? ` /CropBox [${cropBox.join(" ")}]` : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${crop} /Rotate ${rotate} ` +
      `/Resources ${resources} /Contents 4 0 R >>`,
    stream("", content),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...formNames.map((name) => {
      const { content: formContent, bbox, matrix } = forms[name];
      const matrixEntry = matrix ? ` /Matrix [${matrix.join(" ")}]` : "";
      return stream(
        `/Type /XObject /Subtype /Form /BBox [${bbox.join(" ")}]${matrixEntry} /Resources ${resources}`,
        formContent,
      );
    }),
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
