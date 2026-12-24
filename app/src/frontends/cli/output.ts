/**
 * Read an option from yargs argv. Tries each key in order (yargs may expose kebab-case as camelCase or vice versa).
 */
export function pickArgv<T>(argv: Record<string, unknown>, ...keys: string[]): T | undefined {
    for (const key of keys) {
        const v = argv[key];
        if (v !== undefined && v !== null) return v as T;
    }
    return undefined;
}
