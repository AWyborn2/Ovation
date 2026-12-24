import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildImagePdf, buildPptx, jpegInfo } from "./export-files";
import { JPEG, PNG } from "./export-test-fixtures";

const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

/** Set EXPORT_OUT to a folder to keep the files for outside checks (pypdf, python-pptx, LibreOffice). */
const keep = (name: string, bytes: Uint8Array) => {
  const dir = process.env.EXPORT_OUT;
  if (dir) writeFileSync(`${dir}/${name}`, bytes);
};

describe("awards night downloads", () => {
  it("reads a JPEG's size", () => {
    expect(jpegInfo(JPEG)).toEqual({ width: 64, height: 36, components: 3 });
    expect(() => jpegInfo(PNG)).toThrow();
  });

  it("writes a PDF with one picture per page and a correct index", () => {
    const pdf = buildImagePdf([JPEG, JPEG, JPEG], "Seaview CC Awards Night · 2026/27");
    keep("deck.pdf", pdf);
    const body = text(pdf);
    expect(body.startsWith("%PDF-1.4")).toBe(true);
    expect(body.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(body).toContain("/Count 3");
    // 64×36 px at 144 dpi is 32×18 pt (1920×1080 gives PowerPoint's 960×540).
    expect(body).toContain("/MediaBox [0 0 32 18]");
    // Every index entry points at its object.
    const xrefAt = Number(/startxref\n(\d+)/.exec(body)![1]);
    const entries = body
      .slice(xrefAt)
      .split("\n")
      .slice(3)
      .filter((l) => / n $/.test(l));
    expect(entries).toHaveLength(12);
    entries.forEach((line, i) => {
      const at = Number(line.slice(0, 10));
      const head = `${i + 1} 0 obj\n`;
      expect(body.slice(at, at + head.length)).toBe(head);
    });
  });

  it("writes a PowerPoint with full-bleed slides and speaker notes", async () => {
    const bytes = await buildPptx(
      [
        {
          picture: PNG,
          notes: "Welcome everyone.\nThank the committee & <volunteers>.",
          alt: "Title",
        },
        { picture: JPEG, notes: "", alt: "Club Champion" },
      ],
      "Seaview CC Awards Night",
    );
    keep("deck.pptx", bytes);
    const zip = await JSZip.loadAsync(bytes);
    for (const part of [
      "[Content_Types].xml",
      "ppt/presentation.xml",
      "ppt/slides/slide1.xml",
      "ppt/slides/slide2.xml",
      "ppt/notesSlides/notesSlide1.xml",
      "ppt/media/image1.png",
      "ppt/media/image2.jpg",
      "ppt/notesMasters/notesMaster1.xml",
    ]) {
      expect(zip.file(part), part).not.toBeNull();
    }
    // Every XML part is well formed.
    const parser = new DOMParser();
    for (const name of Object.keys(zip.files).filter((n) => /\.(xml|rels)$/.test(n))) {
      const doc = parser.parseFromString(await zip.file(name)!.async("string"), "application/xml");
      expect(doc.getElementsByTagName("parsererror"), name).toHaveLength(0);
    }
    const notes = await zip.file("ppt/notesSlides/notesSlide1.xml")!.async("string");
    expect(notes).toContain("Thank the committee &amp; &lt;volunteers&gt;.");
    const pres = await zip.file("ppt/presentation.xml")!.async("string");
    expect(pres).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
  });
});
