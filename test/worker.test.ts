import { promises as fs } from "node:fs";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { PDFiumError, PDFiumLibrary } from "../src/index.esm";
import { WorkerChannel } from "../src/worker/client-base";
import { WorkerDispatcher } from "../src/worker/dispatcher";
import type { GetPageResult, LoadDocumentResult, RenderResult } from "../src/worker/protocol";

describe("WorkerDispatcher", () => {
  let dispatcher: WorkerDispatcher;
  let id: number;

  beforeEach(async () => {
    const wasmBinary = await fs.readFile("./src/vendor/pdfium.wasm");
    dispatcher = new WorkerDispatcher(() =>
      PDFiumLibrary.init({ wasmBinary: wasmBinary.buffer.slice(0) as ArrayBuffer }),
    );
    id = 1;
  });

  afterEach(async () => {
    await dispatcher.dispatch({ id: id++, type: "destroy" });
  });

  test("loads a document and returns a handle", async () => {
    const bytes = await fs.readFile("./test/data/test_1.pdf");
    const result = await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes });
    const value = result.value as LoadDocumentResult;
    expect(value.doc).toMatch(/^d_\d+$/);
    expect(dispatcher.liveDocumentCount()).toBe(1);
  });

  test("propagates errors as exceptions for non-PDF input", async () => {
    const bytes = await fs.readFile("./test/data/test_5.txt");
    await expect(dispatcher.dispatch({ id: id++, type: "loadDocument", bytes })).rejects.toThrow();
    expect(dispatcher.liveDocumentCount()).toBe(0);
  });

  test("returns page count and individual pages", async () => {
    const bytes = await fs.readFile("./test/data/test_1.pdf");
    const loadResult = await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes });
    const docHandle = (loadResult.value as LoadDocumentResult).doc;

    const countResult = await dispatcher.dispatch({ id: id++, type: "doc.getPageCount", doc: docHandle });
    expect(countResult.value).toBe(4);

    const pageResult = await dispatcher.dispatch({
      id: id++,
      type: "doc.getPage",
      doc: docHandle,
      pageIndex: 0,
    });
    const pageValue = pageResult.value as GetPageResult;
    expect(pageValue.page).toMatch(/^p_\d+$/);
    expect(pageValue.pageIndex).toBe(0);
    expect(dispatcher.livePageCount()).toBe(1);
  });

  test("reads document metadata", async () => {
    const bytes = await fs.readFile("./test/data/test_7_with_form.pdf");
    const docHandle = (
      (await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes })).value as LoadDocumentResult
    ).doc;

    const title = await dispatcher.dispatch({ id: id++, type: "doc.getMetaText", doc: docHandle, tag: "Title" });
    expect(title.value).toBe("PDF Form Example");

    const author = await dispatcher.dispatch({ id: id++, type: "doc.getMetaText", doc: docHandle, tag: "Author" });
    expect(author.value).toBeNull();
  });

  test("renders a page and marks the buffer as transferable", async () => {
    const bytes = await fs.readFile("./test/data/test_1.pdf");
    const docHandle = (
      (await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes })).value as LoadDocumentResult
    ).doc;
    const pageHandle = (
      (await dispatcher.dispatch({ id: id++, type: "doc.getPage", doc: docHandle, pageIndex: 0 }))
        .value as GetPageResult
    ).page;

    const renderResult = await dispatcher.dispatch({
      id: id++,
      type: "page.render",
      page: pageHandle,
      options: { scale: 1, colorSpace: "RGBA" },
    });
    const value = renderResult.value as RenderResult;
    expect(value.width).toBeGreaterThan(0);
    expect(value.height).toBeGreaterThan(0);
    expect(value.data).toBeInstanceOf(Uint8Array);
    expect(value.data.length).toBe(value.width * value.height * 4);
    expect(renderResult.transfer).toEqual([value.data.buffer]);
  });

  test("destroying a document also drops its page handles", async () => {
    const bytes = await fs.readFile("./test/data/test_1.pdf");
    const docHandle = (
      (await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes })).value as LoadDocumentResult
    ).doc;
    await dispatcher.dispatch({ id: id++, type: "doc.getPage", doc: docHandle, pageIndex: 0 });
    await dispatcher.dispatch({ id: id++, type: "doc.getPage", doc: docHandle, pageIndex: 1 });
    expect(dispatcher.livePageCount()).toBe(2);

    await dispatcher.dispatch({ id: id++, type: "doc.destroy", doc: docHandle });
    expect(dispatcher.liveDocumentCount()).toBe(0);
    expect(dispatcher.livePageCount()).toBe(0);
  });

  test("extracts text after rendering and closes the page handle", async () => {
    const bytes = await fs.readFile("./test/data/test_1.pdf");
    const docHandle = (
      (await dispatcher.dispatch({ id: id++, type: "loadDocument", bytes })).value as LoadDocumentResult
    ).doc;
    const pageHandle = (
      (await dispatcher.dispatch({ id: id++, type: "doc.getPage", doc: docHandle, pageIndex: 0 }))
        .value as GetPageResult
    ).page;

    await dispatcher.dispatch({ id: id++, type: "page.render", page: pageHandle, options: { scale: 1 } });
    const text = await dispatcher.dispatch({ id: id++, type: "page.getText", page: pageHandle });
    expect((text.value as string).length).toBeGreaterThan(0);

    await dispatcher.dispatch({ id: id++, type: "page.close", page: pageHandle });
    expect(dispatcher.livePageCount()).toBe(0);
    await expect(dispatcher.dispatch({ id: id++, type: "page.getText", page: pageHandle })).rejects.toThrow(
      /Unknown page handle/,
    );
  });

  test("rejects calls referencing unknown handles", async () => {
    await expect(dispatcher.dispatch({ id: id++, type: "doc.getPageCount", doc: "d_999" })).rejects.toThrow(
      /Unknown document handle/,
    );
    await expect(dispatcher.dispatch({ id: id++, type: "page.getText", page: "p_999" })).rejects.toThrow(
      /Unknown page handle/,
    );
  });
});

describe("WorkerDispatcher errors", () => {
  test("throws PDFiumError with a code and reports encryption", async () => {
    const wasmBinary = await fs.readFile("./src/vendor/pdfium.wasm");
    const dispatcher = new WorkerDispatcher(() =>
      PDFiumLibrary.init({ wasmBinary: wasmBinary.buffer.slice(0) as ArrayBuffer }),
    );
    try {
      const encrypted = await fs.readFile("./test/data/test_1_pass_12345678.pdf");
      await expect(dispatcher.dispatch({ id: 1, type: "loadDocument", bytes: encrypted })).rejects.toMatchObject({
        code: "PASSWORD",
      });

      const loaded = await dispatcher.dispatch({ id: 2, type: "loadDocument", bytes: encrypted, password: "12345678" });
      const doc = (loaded.value as LoadDocumentResult).doc;
      expect((await dispatcher.dispatch({ id: 3, type: "doc.isEncrypted", doc })).value).toBe(true);
    } finally {
      await dispatcher.dispatch({ id: 4, type: "destroy" });
    }
  });
});

describe("WorkerChannel", () => {
  test("rebuilds PDFiumError from an error response", async () => {
    // Answers every request with a password error, the way the worker reports a PDFiumError
    class FakeWorker extends EventTarget {
      postMessage(message: { id: number }) {
        const data = {
          id: message.id,
          type: "error",
          message: "Password required or incorrect password",
          code: "PASSWORD",
        };
        queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
      }
      terminate() {}
    }
    const channel = new WorkerChannel(new FakeWorker() as unknown as Worker, null);
    const error = await channel.call({ type: "loadDocument", bytes: new Uint8Array() }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PDFiumError);
    expect(error).toMatchObject({ code: "PASSWORD", message: "Password required or incorrect password" });
  });
});
