/** The assistant runs beside the window on a computer; a browser has none. */

const missing = (): never => {
    throw new Error('A browser has no assistant.');
};

export const clearYearCache = () => undefined;
export { missing as askAssistant, missing as engineConnection, missing as probeEngine };
