import { redactSecrets } from './egress.js';

export interface DataTableDescriptor<Row extends object> {
  name: string;
  displayName: string;
  description: string;
  columns: ReadonlyArray<keyof Row & string>;
}

export class DataTable<Row extends object> {
  readonly descriptor: DataTableDescriptor<Row>;

  constructor(descriptor: DataTableDescriptor<Row>) {
    this.descriptor = descriptor;
  }
}

function sanitizeRow<Row extends object>(row: Row): Row {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    copy[k] = typeof v === 'string' ? redactSecrets(v) : v;
  }
  return copy as Row;
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  const redacted = redactSecrets(safe);
  if (/[",\r\n]/.test(redacted)) {
    return `"${redacted.replace(/"/g, '""')}"`;
  }
  return redacted;
}

export class InMemoryDataTableStore {
  private readonly buckets = new Map<string, { table: DataTable<any>; rows: any[] }>();

  insertRow<Row extends object>(table: DataTable<Row>, row: Row): void {
    let bucket = this.buckets.get(table.descriptor.name);
    if (!bucket) {
      bucket = { table, rows: [] };
      this.buckets.set(table.descriptor.name, bucket);
    }
    bucket.rows.push(sanitizeRow(row));
  }

  getRows<Row extends object>(name: string): Row[] {
    const bucket = this.buckets.get(name);
    return bucket ? ([...bucket.rows] as Row[]) : [];
  }

  getDataTables(): DataTable<any>[] {
    return [...this.buckets.values()].map((b) => b.table);
  }

  toJson<Row extends object>(table: DataTable<Row>): Row[] {
    return this.getRows<Row>(table.descriptor.name);
  }

  toCsv<Row extends object>(table: DataTable<Row>): string {
    const cols = table.descriptor.columns;
    const rows = this.getRows<Row>(table.descriptor.name);
    const header = cols.map((c) => csvCell(c)).join(',');
    const body = rows.map((r) => cols.map((c) => csvCell((r as Record<string, unknown>)[c])).join(','));
    return [header, ...body].join('\n') + '\n';
  }
}
