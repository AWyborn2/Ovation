import JSZip from "jszip";

/**
 * The awards night downloads (plan 2026-12-23-001, Phase 5), built in the
 * browser from slide pictures the server draws: a PDF with one picture per
 * page, and a PowerPoint with one full-bleed picture per slide and the
 * presenter's notes as speaker notes. Both are written by hand (no extra
 * library): each is a small, fixed structure.
 */

const enc = new TextEncoder();

// --- PDF -------------------------------------------------------------------

/** Width, height and colour channels of a JPEG, from its frame header. */
export function jpegInfo(bytes: Uint8Array): { width: number; height: number; components: number } {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("Not a JPEG");
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1];
    // Standalone markers have no length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    // Start of frame (baseline, progressive, ...), not DHT / JPG / DAC.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {
        height: (bytes[i + 5] << 8) | bytes[i + 6],
        width: (bytes[i + 7] << 8) | bytes[i + 8],
        components: bytes[i + 9],
      };
    }
    i += 2 + len;
  }
  throw new Error("JPEG has no frame header");
}

/** Width and height of a PNG, from its header. */
export function pngInfo(bytes: Uint8Array): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) throw new Error("Not a PNG");
  const u32 = (at: number) =>
    ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

/** Width and height of a slide picture (PNG or JPEG). */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } {
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? jpegInfo(bytes) : pngInfo(bytes);
}

/** A PDF text string, safe for any characters (UTF-16BE in hex). */
function pdfText(s: string): string {
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0");
  return `<${hex}>`;
}

/**
 * A PDF with one JPEG per page, each page the picture's shape at 144 dpi
 * (1920×1080 pixels gives 13.33 × 7.5 inches, PowerPoint's 16:9 page).
 */
export function buildImagePdf(pages: readonly Uint8Array[], title = ""): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (n: number, body: string | (() => void)) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    if (typeof body === "string") push(body);
    else body();
    push("\nendobj\n");
  };

  // The second line's high bytes mark the file as binary for old tools.
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  // Objects: 1 catalog, 2 pages, 3 info, then per page: page, image, contents.
  const pageObj = (i: number) => 4 + i * 3;
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(
    2,
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  object(3, `<< /Title ${pdfText(title)} /Producer ${pdfText("Ovation")} >>`);
  pages.forEach((jpeg, i) => {
    const { width, height, components } = jpegInfo(jpeg);
    const w = +((width * 72) / 144).toFixed(2);
    const h = +((height * 72) / 144).toFixed(2);
    const n = pageObj(i);
    object(
      n,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
        `/Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`,
    );
    object(n + 1, () => {
      const space =
        components === 1 ? "/DeviceGray" : components === 4 ? "/DeviceCMYK" : "/DeviceRGB";
      // Adobe CMYK JPEGs store their channels inverted.
      const decode = components === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : "";
      push(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
          `/ColorSpace ${space}${decode} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      );
      push(jpeg);
      push("\nendstream");
    });
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    object(n + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  });

  const count = 4 + pages.length * 3;
  const xrefAt = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The PowerPoint file type, for the download. */
export const PPTX_MIME =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

// --- PowerPoint --------------------------------------------------------------

const xml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 can't hold at all (PowerPoint refuses the file).
    // eslint-disable-next-line no-control-regex -- stripping them is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;

/** 16:9 at 13.333 × 7.5 inches, in EMU (914400 a inch). */
const SLIDE_W = 12192000;
const SLIDE_H = 6858000;

function rels(items: Array<[id: string, type: string, target: string]>): string {
  return (
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    items
      .map(
        ([id, type, target]) =>
          `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${target}"/>`,
      )
      .join("") +
    "</Relationships>"
  );
}

function theme(name: string): string {
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="9525">${fill}</a:ln>`;
  return (
    `${HEAD}<a:theme xmlns:a="${NS_A}" name="${name}"><a:themeElements>` +
    '<a:clrScheme name="Office">' +
    '<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>' +
    ["2563EB", "DC2626", "16A34A", "D97706", "7C3AED", "0891B2"]
      .map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`)
      .join("") +
    '<a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>' +
    "</a:clrScheme>" +
    '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Office">' +
    `<a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line}${line}${line}</a:lnStyleLst>` +
    "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
    `<a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst>` +
    "</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"
  );
}

const emptyTree =
  '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const clrMap =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" ' +
  'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

export interface PptxSlide {
  /** The slide picture (PNG or JPEG), drawn full-bleed. */
  picture: Uint8Array;
  /** Speaker notes. */
  notes: string;
  /** Alt text for the picture. */
  alt: string;
}

/**
 * A PowerPoint (16:9) with one full-bleed picture per slide and the notes as
 * speaker notes. The pictures are the slides exactly as designed; the text in
 * them is not editable (a v1 choice: the club's fonts and layouts can't be
 * rebuilt faithfully as PowerPoint shapes).
 */
export async function buildPptx(slides: readonly PptxSlide[], title = ""): Promise<Uint8Array> {
  const zip = new JSZip();
  const n = slides.length;
  // No folder entries in the zip: only the parts themselves.
  const put = (name: string, data: string | Uint8Array, opts: JSZip.JSZipFileOptions = {}) =>
    zip.file(name, data, { createFolders: false, ...opts });
  const ext = (b: Uint8Array) => (b[0] === 0xff && b[1] === 0xd8 ? "jpg" : "png");

  put(
    "[Content_Types].xml",
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="jpg" ContentType="image/jpeg"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
      '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
      '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
      '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
      '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      slides
        .map(
          (_, i) =>
            `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>` +
            `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
        )
        .join("") +
      "</Types>",
  );

  put(
    "_rels/.rels",
    rels([
      ["rId1", "officeDocument", "ppt/presentation.xml"],
      [
        "rId2",
        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
        "docProps/core.xml",
      ],
      ["rId3", "extended-properties", "docProps/app.xml"],
    ]),
  );
  put(
    "docProps/core.xml",
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xml(title)}</dc:title><dc:creator>Ovation</dc:creator></cp:coreProperties>`,
  );
  put(
    "docProps/app.xml",
    `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
      `<Application>Ovation</Application><Slides>${n}</Slides><Notes>${n}</Notes></Properties>`,
  );

  put(
    "ppt/presentation.xml",
    `${HEAD}<p:presentation ${NS} saveSubsetFonts="1">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' +
      `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${10 + i}"/>`).join("")}</p:sldIdLst>` +
      `<p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/>` +
      "<p:defaultTextStyle/></p:presentation>",
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ["rId2", "notesMaster", "notesMasters/notesMaster1.xml"],
      ["rId3", "theme", "theme/theme1.xml"],
      ["rId4", "presProps", "presProps.xml"],
      ["rId5", "viewProps", "viewProps.xml"],
      ["rId6", "tableStyles", "tableStyles.xml"],
      ...slides.map(
        (_, i) => [`rId${10 + i}`, "slide", `slides/slide${i + 1}.xml`] as [string, string, string],
      ),
    ]),
  );
  put("ppt/presProps.xml", `${HEAD}<p:presentationPr ${NS}/>`);
  put(
    "ppt/viewProps.xml",
    `${HEAD}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="80000"/></p:normalViewPr></p:viewPr>`,
  );
  put(
    "ppt/tableStyles.xml",
    `${HEAD}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
  );
  put("ppt/theme/theme1.xml", theme("Ovation"));
  put("ppt/theme/theme2.xml", theme("Ovation notes"));

  put(
    "ppt/slideMasters/slideMaster1.xml",
    `${HEAD}<p:sldMaster ${NS}>${emptyTree}</p:spTree></p:cSld>${clrMap}` +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
      "<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>",
  );
  put(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "theme", "../theme/theme1.xml"],
    ]),
  );
  put(
    "ppt/slideLayouts/slideLayout1.xml",
    `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1">${emptyTree.replace("<p:cSld>", '<p:cSld name="Blank">')}</p:spTree></p:cSld>` +
      "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
  );
  put(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
  );

  // Notes master: a slide picture placeholder above a notes body placeholder.
  put(
    "ppt/notesMasters/notesMaster1.xml",
    `${HEAD}<p:notesMaster ${NS}>${emptyTree}` +
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="381000" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>' +
      '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-AU"/></a:p></p:txBody></p:sp>' +
      `</p:spTree></p:cSld>${clrMap}<p:notesStyle/></p:notesMaster>`,
  );
  put(
    "ppt/notesMasters/_rels/notesMaster1.xml.rels",
    rels([["rId1", "theme", "../theme/theme2.xml"]]),
  );

  slides.forEach((slide, i) => {
    const k = i + 1;
    // Pictures are already compressed: stored as they are.
    put(`ppt/media/image${k}.${ext(slide.picture)}`, slide.picture, { compression: "STORE" });
    put(
      `ppt/slides/slide${k}.xml`,
      `${HEAD}<p:sld ${NS}>${emptyTree}` +
        `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Slide ${k}" descr="${xml(slide.alt)}"/>` +
        '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
        '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
        `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${SLIDE_W}" cy="${SLIDE_H}"/></a:xfrm>` +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>' +
        "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>",
    );
    put(
      `ppt/slides/_rels/slide${k}.xml.rels`,
      rels([
        ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
        ["rId2", "image", `../media/image${k}.${ext(slide.picture)}`],
        ["rId3", "notesSlide", `../notesSlides/notesSlide${k}.xml`],
      ]),
    );
    const paras = (slide.notes.trim() ? slide.notes.split(/\r?\n/) : [""])
      .map((line) =>
        line
          ? `<a:p><a:r><a:rPr lang="en-AU" dirty="0"/><a:t>${xml(line)}</a:t></a:r></a:p>`
          : '<a:p><a:endParaRPr lang="en-AU"/></a:p>',
      )
      .join("");
    put(
      `ppt/notesSlides/notesSlide${k}.xml`,
      `${HEAD}<p:notes ${NS}>${emptyTree}` +
        '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
        '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>' +
        `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>` +
        "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>",
    );
    put(
      `ppt/notesSlides/_rels/notesSlide${k}.xml.rels`,
      rels([
        ["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"],
        ["rId2", "slide", `../slides/slide${k}.xml`],
      ]),
    );
  });

  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
