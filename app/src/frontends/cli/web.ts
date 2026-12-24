import type { CommandModule } from 'yargs';

export const webCommand: CommandModule = {
    command: 'web',
    describe:
        'Start the web UI of the workspace (transactions, receipts, invoices, tax overview). Open the address it prints; the token in it is valid until the server stops.',
    builder: (y) =>
        y
            .option('port', { type: 'number', default: 3000, describe: 'HTTP port (localhost only)' })
            .option('host', { type: 'string', default: '127.0.0.1', describe: 'Bind host (default localhost)' })
            .option('allowed-host', {
                type: 'string',
                array: true,
                describe: 'Host name browsers may use besides localhost and the IP address (repeatable)',
            })
            .option('years', { type: 'string', describe: 'Tax years to load, comma-separated (default: config year)' }),
    handler: async (argv) => {
        const raw = argv as Record<string, unknown>;
        const years =
            typeof raw.years === 'string'
                ? raw.years
                      .split(',')
                      .map((s) => Number(s.trim()))
                      .filter((n) => Number.isFinite(n))
                : undefined;
        const { startWebServer } = await import('../web/server.ts');
        // Never settles — the GLib loop (index.ts) keeps the server I/O flowing.
        await startWebServer({
            port: raw.port as number,
            host: raw.host as string,
            allowedHosts: raw['allowed-host'] as string[] | undefined,
            years,
        });
    },
};
