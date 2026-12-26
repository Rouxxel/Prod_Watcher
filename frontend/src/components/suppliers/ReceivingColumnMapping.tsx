import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/hooks/use-i18n";
import {
  fields,
  inferMapping,
  MAX_LINES,
  readMappedRows,
  type Field,
  type Mapping,
} from "./receiving-document";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

type Props = {
  records: string[][];
  savedMapping: (header: string[]) => Mapping | undefined;
  onApply: (header: string[], mapping: Mapping, values: ReturnType<typeof readMappedRows>) => void;
};

export function ReceivingColumnMapping({ records, savedMapping, onApply }: Props) {
  const { t } = useI18n();
  const [headerIndex, setHeaderIndex] = useState(1);
  const [lastIndex, setLastIndex] = useState(records.length);
  const header = records[headerIndex - 1] ?? [];
  const infer = (row: string[]) => savedMapping(row) ?? inferMapping(row).mapping;
  const [mapping, setMapping] = useState(() => infer(header));
  const conflicts = inferMapping(header).conflicts.filter((field) => mapping[field] === undefined);
  const columnsUsed = Object.values(mapping).filter((column) => column !== undefined);
  const duplicateColumn = new Set(columnsUsed).size !== columnsUsed.length;
  const selectedRows = records.slice(headerIndex, lastIndex);
  const invalidRange = headerIndex < 1 || lastIndex <= headerIndex || lastIndex > records.length;
  const values = readMappedRows(selectedRows, mapping);
  const exceedsLimit = values.lines.length > MAX_LINES;
  const width = Math.max(header.length, ...selectedRows.map((row) => row.length));

  function choose(field: Field, value: string) {
    setMapping((current) => ({ ...current, [field]: value === "" ? undefined : Number(value) }));
  }

  return (
    <section className="space-y-3 rounded-md border p-3" aria-label={t("receiving.mapping")}>
      <h2 className="font-semibold">{t("receiving.mapping")}</h2>
      <p className="text-sm text-muted-foreground">{t("receiving.mappingHelp")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          {t("receiving.headerRow")}
          <Input
            type="number"
            min={1}
            max={records.length}
            value={headerIndex}
            onChange={(event) => {
              const index = Number(event.target.value);
              setHeaderIndex(index);
              setMapping(infer(records[index - 1] ?? []));
            }}
          />
        </label>
        <label className="space-y-1 text-sm">
          {t("receiving.lastRow")}
          <Input
            type="number"
            min={1}
            max={records.length}
            value={lastIndex}
            onChange={(event) => setLastIndex(Number(event.target.value))}
          />
        </label>
      </div>
      <details>
        <summary className="cursor-pointer text-sm">
          {t("receiving.sourceRows", { count: records.length })}
        </summary>
        <div className="mt-2 max-h-52 overflow-auto rounded border">
          <table className="text-left text-sm">
            <tbody>
              {records.map((row, index) => (
                <tr key={index} className="border-b">
                  <th scope="row" className="px-2 py-1">
                    {index + 1}
                  </th>
                  {row.map((cell, column) => (
                    <td key={column} className="whitespace-pre px-2 py-1">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {fields.map((field) => (
          <label key={field} className="space-y-1 text-sm">
            {t(`receiving.${field}`)}
            <select
              className={selectClass}
              value={mapping[field] ?? ""}
              onChange={(event) => choose(field, event.target.value)}
            >
              <option value="">{t("receiving.skipColumn")}</option>
              {Array.from({ length: width }, (_, column) => (
                <option key={column} value={column}>
                  {t("receiving.column", { index: column + 1, name: header[column] || "" })}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {conflicts.length > 0 && (
        <p role="status" className="text-sm text-warning">
          {t("receiving.ambiguousColumns", {
            fields: conflicts.map((field) => t(`receiving.${field}`)).join(", "),
          })}
        </p>
      )}
      {duplicateColumn && (
        <p role="status" className="text-sm text-warning">
          {t("receiving.duplicateColumn")}
        </p>
      )}
      {exceedsLimit && (
        <p role="status" className="text-sm text-warning">
          {t("receiving.lineLimit", { count: MAX_LINES })}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={
          invalidRange ||
          duplicateColumn ||
          exceedsLimit ||
          !values.lines.length ||
          !columnsUsed.length
        }
        onClick={() => onApply(header, mapping, values)}
      >
        {t("receiving.applyMapping")}
      </Button>
    </section>
  );
}
