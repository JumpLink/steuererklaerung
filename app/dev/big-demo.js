#!/usr/bin/env node
// Turn a copy of the demo data into the books of years: every booking, receipt and invoice many times over, each with
// an id of its own. For measuring only (page-switch-check.sh --times N); the figures make no sense.
//
//   node dev/big-demo.js <copy of app/demo> <times>
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [dir, times] = [process.argv[2], Number(process.argv[3])];
if (!dir || !Number.isInteger(times) || times < 1) throw new Error('usage: big-demo.js <copy of app/demo> <times>');
if (resolve(dir) === new URL('../demo', import.meta.url).pathname) throw new Error('Only a copy of the demo data.');

const again = Array.from({ length: times - 1 }, (_, i) => i + 1);

const data = join(dir, 'transactions-data');
for (const name of readdirSync(data).filter((file) => file.endsWith('.ndjson'))) {
    const rows = readFileSync(join(data, name), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const copies = again.flatMap((n) =>
        rows.map((row) => ({
            ...row,
            id: `${row.id}-${n}`,
            amount: Math.round(row.amount * (100 + n)) / 100,
            counterparty: `${row.counterparty} ${n % 40}`,
        })),
    );
    writeFileSync(join(data, name), [...rows, ...copies].map((row) => `${JSON.stringify(row)}\n`).join(''));
}
// The balances of the statements no longer fit.
rmSync(join(data, 'statements.json'), { force: true });

const db = new DatabaseSync(join(dir, 'ledger.db'));
db.exec('PRAGMA foreign_keys = OFF; BEGIN');
/** Copy the rows of a table; `own` names the columns that must differ in every copy. */
const multiply = (table, own) => {
    const columns = db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map(({ name }) => name);
    const values = columns.map((name) => (own.includes(name) ? `"${name}" || '-' || ?1` : `"${name}"`));
    const copy = db.prepare(
        `INSERT INTO ${table} (${columns.map((name) => `"${name}"`)}) SELECT ${values} FROM ${table} WHERE rowid <= ?2 AND ?1 = ?1`,
    );
    const { last } = db.prepare(`SELECT max(rowid) AS last FROM ${table}`).get();
    for (const n of again) copy.run(n, last);
};
multiply('documents', ['id']);
multiply('contacts', ['id']);
multiply('invoices', ['id', 'number']);
multiply('invoice_items', ['invoice_id']);
multiply('time_entries', ['id']);
db.exec('COMMIT');
