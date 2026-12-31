import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { parseVoteSheet, type ParsedVoteSheet } from "@workspace/scorecard/vote-count";

/**
 * A vote count spreadsheet (a PlayHQ award export or the club's own workbook)
 * as previews, one per sheet that holds a count. Nothing is stored here: the
 * admin checks the preview and saves the sheets they want.
 */
export class VoteCountFileError extends Error {}

const MAX_ROWS = 600;
const MAX_COLUMNS = 80;
const MAX_SHEETS = 30;

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("formula" in value || "sharedFormula" in value) {
      const result = (value as ExcelJS.CellFormulaValue).result;
      return result == null ? "" : cellText(result as ExcelJS.CellValue);
    }
    if ("hyperlink" in value) {
      const t = (value as ExcelJS.CellHyperlinkValue).text;
      return typeof t === "string" ? t : cellText(t as ExcelJS.CellValue);
    }
    if ("error" in value) return "";
  }
  return String(value);
}

/** One sheet as text cells. Cells beyond the bounds are ignored, never walked. */
function sheetGrid(sheet: ExcelJS.Worksheet): string[][] {
  const grid: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row, r) => {
    if (r > MAX_ROWS) return;
    row.eachCell({ includeEmpty: false }, (cell, c) => {
      if (c > MAX_COLUMNS) return;
      const follower = cell.isMerged && cell.master.address !== cell.address;
      const text = follower ? "" : cellText(cell.value).trim();
      if (text === "") return;
      while (grid.length < r) grid.push([]);
      const line = grid[r - 1]!;
      while (line.length < c) line.push("");
      line[c - 1] = text;
    });
  });
  return grid;
}

export interface VoteCountFile {
  sheets: (ParsedVoteSheet & { name: string })[];
  /** Sheets with no PLAYERS header (tallies, notes), by name. */
  skipped: string[];
}

export async function readVoteCountFile(buffer: Buffer, filename: string): Promise<VoteCountFile> {
  const grids: { name: string; grid: string[][] }[] = [];
  if (/\.csv$/i.test(filename)) {
    try {
      const records = parse(buffer.toString("utf8"), {
        bom: true,
        relax_column_count: true,
        relax_quotes: true,
        skip_empty_lines: false,
        trim: true,
      }) as string[][];
      const grid = records.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLUMNS));
      // A PlayHQ export's first line is the award's name: a good default label.
      const title = grid.find((r) => r.some((c) => c !== ""));
      const single = title && title.filter((c) => c !== "").length === 1 ? title[0] : undefined;
      grids.push({ name: single || filename.replace(/\.csv$/i, ""), grid });
    } catch {
      throw new VoteCountFileError("The CSV could not be read.");
    }
  } else {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw new VoteCountFileError("The spreadsheet could not be read. Save it as .xlsx or .csv.");
    }
    for (const sheet of wb.worksheets.slice(0, MAX_SHEETS)) {
      grids.push({ name: sheet.name, grid: sheetGrid(sheet) });
    }
  }
  const out: VoteCountFile = { sheets: [], skipped: [] };
  for (const { name, grid } of grids) {
    const parsed = parseVoteSheet(grid);
    if (!parsed || parsed.rows.length === 0) out.skipped.push(name);
    else out.sheets.push({ name, ...parsed });
  }
  if (out.sheets.length === 0) {
    throw new VoteCountFileError(
      "No vote count was found. A sheet needs a PLAYERS column and one column per round.",
    );
  }
  return out;
}
