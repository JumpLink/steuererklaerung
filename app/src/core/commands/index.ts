/**
 * The command layer (ADR 0006): the envelope, the action registry and the journal.
 *
 * Every write is a command (point 4). This slice puts the MCP server's write tools behind it;
 * the CLI, the desktop and the web frontend follow (step 1d of the ADR's order of work).
 */

export * from './envelope.ts';
export * from './device.ts';
export * from './registry.ts';
export * from './execute.ts';
