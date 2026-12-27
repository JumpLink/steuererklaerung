/** The scan worker does not run in the browser yet. */

export const scanChannel = (): never => {
    throw new Error('The scan dialog does not run in the browser yet.');
};
