import type { CommandModule } from 'yargs';

export const webCommand: CommandModule = {
    command: 'web',
    describe:
        'Open the app in a browser: start its server and go to the address it prints. The token in the address is valid until the server stops.',
    builder: (y) =>
        y
            .option('port', { type: 'number', default: 3000, describe: 'HTTP port (localhost only)' })
            .option('host', { type: 'string', default: '127.0.0.1', describe: 'Bind host (default localhost)' })
            .option('allowed-host', {
                type: 'string',
                array: true,
                describe: 'Host name browsers may use besides localhost and the IP address (repeatable)',
            }),
    handler: async (argv) => {
        const raw = argv as Record<string, unknown>;
        const { startWebServer } = await import('../web/server.ts');
        // Never settles — the GLib loop (index.ts) keeps the server I/O flowing.
        await startWebServer({
            port: raw.port as number,
            host: raw.host as string,
            allowedHosts: raw['allowed-host'] as string[] | undefined,
        });
    },
};
