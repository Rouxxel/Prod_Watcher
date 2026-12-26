export const MAX_LINES = 200;
export const MAX_CELL = 512;
export const MIB = 1024 * 1024;

const MAX_ROWS = 250;
const MAX_COLUMNS = 24;

export const lineFields = ["part", "quantity", "unit", "price", "currency"] as const;
export const headerFields = ["supplier", "reference", "date"] as const;
export const fields = [...lineFields, ...headerFields] as const;
export type Field = (typeof fields)[number];
export type LineField = (typeof lineFields)[number];
export type HeaderField = (typeof headerFields)[number];
export type Mapping = Partial<Record<Field, number>>;
export type Line = Record<LineField, string> & { id: number };
export type DocumentHeader = Record<HeaderField, string>;

export const blankHeader: DocumentHeader = { supplier: "", reference: "", date: "" };
export const blankLine = (id: number): Line => ({
  id,
  part: "",
  quantity: "",
  unit: "",
  price: "",
  currency: "",
});

const aliases: Record<Field, string[]> = {
  part: [
    "part",
    "part number",
    "part no",
    "supplier part number",
    "code",
    "codigo",
    "codigo de pieza",
  ],
  quantity: ["quantity", "qty", "cantidad", "cant"],
  unit: ["unit", "uom", "unidad", "um"],
  price: ["unit price", "price", "precio", "precio unitario"],
  currency: ["currency", "moneda"],
  supplier: ["supplier", "proveedor"],
  reference: ["document reference", "reference", "referencia", "numero de documento"],
  date: ["date", "document date", "fecha"],
};

function key(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();
}

export function inferMapping(header: string[]) {
  const mapping: Mapping = {};
  const conflicts: Field[] = [];
  const keys = header.map(key);
  for (const field of fields) {
    const candidates = keys.flatMap((value, index) =>
      aliases[field].includes(value) ? [index] : [],
    );
    if (candidates.length === 1) mapping[field] = candidates[0];
    if (candidates.length > 1) conflicts.push(field);
  }
  return { mapping, conflicts };
}

export function parseTable(text: string, delimiter: string, quotedFields = true): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quote: "open" | "closed" | undefined;

  function appendCell() {
    if (row.length >= MAX_COLUMNS) throw new Error("limit");
    row.push(value);
    value = "";
    quote = undefined;
  }

  function appendRow() {
    appendCell();
    if (rows.length >= MAX_ROWS) throw new Error("limit");
    rows.push(row);
    row = [];
  }

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "\0") throw new Error("unreadable");
    if (quote === "open") {
      if (char === '"' && text[index + 1] !== '"') {
        quote = "closed";
      } else {
        if (char === '"') index++;
        value += char;
      }
    } else if (char === delimiter) {
      appendCell();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      appendRow();
    } else if (quote === "closed") {
      throw new Error("unreadable");
    } else if (quotedFields && char === '"') {
      if (value.length) throw new Error("unreadable");
      quote = "open";
    } else {
      value += char;
    }
    if (value.length > MAX_CELL) throw new Error("limit");
  }
  if (quote === "open") throw new Error("unreadable");
  if (row.length || value || quote === "closed") appendRow();
  if (!rows.some((record) => record.some((cell) => cell.trim()))) throw new Error("unreadable");
  return rows;
}

export function readMappedRows(records: string[][], mapping: Mapping) {
  const lines: Omit<Line, "id">[] = [];
  const header = { ...blankHeader };
  const conflicts: HeaderField[] = [];
  const value = (row: string[], field: Field) => row[mapping[field] ?? -1] ?? "";
  for (const row of records) {
    if (!row.some((cell) => cell.trim())) continue;
    for (const field of headerFields) {
      const cell = value(row, field);
      if (!cell.trim()) continue;
      if (header[field] && header[field] !== cell && !conflicts.includes(field))
        conflicts.push(field);
      if (!header[field]) header[field] = cell;
    }
    lines.push({
      part: value(row, "part"),
      quantity: value(row, "quantity"),
      unit: value(row, "unit"),
      price: value(row, "price"),
      currency: value(row, "currency"),
    });
  }
  for (const field of conflicts) header[field] = "";
  return { lines, header, conflicts };
}

export function lookupPart(part: string) {
  return (
    part.trim() !== "" &&
    part.length <= 128 &&
    [...part].every((char) => char >= " " && char !== "\u007f")
  );
}

export function dateIsReadable(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function decimalIsReadable(value: string, allowZero: boolean) {
  const text = value.trim();
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return false;
  return allowZero || /[1-9]/.test(text);
}
