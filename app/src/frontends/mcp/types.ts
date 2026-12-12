/**
 * MCP-specific types and helpers.
 * Translates Paperless custom field arrays into named properties for LLM consumption.
 */

export { parseDocumentCustomFields, type ParsedCustomFields } from '../../core/lib/parsed-custom-fields.ts';

/** Standard MCP tool error response. */
export function mcpError(message: string) {
    return {
        content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
        isError: true,
    };
}

/** MCP tool error response built from a caught value (the common catch handler). */
export function mcpErrorFrom(err: unknown) {
    return mcpError(err instanceof Error ? err.message : String(err));
}

/** Standard MCP tool success response. */
export function mcpSuccess(data: unknown) {
    return {
        content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    };
}
