// The cockpit must not invent a deal value when the ACV box is empty.

import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../cockpit/app.js", import.meta.url), "utf8");

function fakeElement() {
  return {
    innerHTML: "",
    value: "",
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    appendChild() {},
  };
}

async function askedUrl(acv: string): Promise<string> {
  const elements = new Map<string, ReturnType<typeof fakeElement>>();
  const find = (sel: string) => {
    const found = elements.get(sel) ?? fakeElement();
    elements.set(sel, found);
    return found;
  };
  const urls: string[] = [];
  const context = createContext({
    document: { querySelector: find, querySelectorAll: () => [], createElement: fakeElement },
    fetch: async (url: string) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => ({ files: [], result: {} }) };
    },
  });
  runInContext(source, context);
  find("#ask-verb").value = "sso-plan";
  find("#ask-acv").value = acv;
  await (context as unknown as { ask: () => Promise<void> }).ask();
  return urls.find((u) => u.startsWith("/api/ask")) ?? "";
}

describe("cockpit sso-plan deal value", () => {
  it("sends no ACV when the box is empty", async () => {
    expect(await askedUrl("")).toBe("/api/ask?verb=sso-plan");
  });

  it("sends the ACV that was typed", async () => {
    expect(await askedUrl("50000")).toBe("/api/ask?verb=sso-plan&acv=50000");
  });
});
