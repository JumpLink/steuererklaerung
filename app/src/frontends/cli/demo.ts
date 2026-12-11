/**
 * `demo` — the fictional demo workspace (ADR 0006 step 2d-3a).
 *
 * The seed itself lives in the core (`core/actions/demo-seed.ts`), so the CLI and the catalog run
 * the SAME function — a person typing `demo seed` and an agent calling `seed_demo` get the same
 * demo workspace. What is left here is the CLI surface: the yargs command and the printing.
 */

import type { CommandModule } from 'yargs';

import { seedDemo, type DemoSeedResult } from '../../core/actions/demo-seed.ts';
import { runAndExit } from './output.ts';

function printSeed(r: DemoSeedResult): void {
    console.log(`\nDemo-Daten neu erzeugt → ${r.storeDir}`);
    console.log('='.repeat(56));
    for (const a of r.accounts) {
        console.log(`  ${a.key.padEnd(34)} ${String(a.total).padStart(4)} Buchungen  (+${a.added}/~${a.updated})`);
    }
    console.log(`  ${'gesamt'.padEnd(34)} ${String(r.transactions).padStart(4)}`);
    console.log(`\nLedger → ${r.ledgerPath}`);
    console.log(`  Kontakte: ${r.contacts} · Rechnungen: ${r.invoices} · Belege: ${r.documents}`);
    console.log('\nStarten mit:  STEUER_DEMO=1 steuer web   (oder: steuer web --demo)');
}

export const demoCommand: CommandModule = {
    command: 'demo',
    describe: 'Fiktive Demo-Firma (Fischer & Weber GbR) unter app/demo — zum Ausprobieren der App.',
    handler: () => {},
    builder: (y) =>
        y.demandCommand(1, 'Choose a subcommand: seed').command({
            command: 'seed',
            describe:
                'Committete Demo-Transaktionen unter app/demo/transactions-data neu erzeugen (deterministisch, idempotent).',
            handler: () => runAndExit(() => seedDemo(), { print: printSeed }),
        }),
};
