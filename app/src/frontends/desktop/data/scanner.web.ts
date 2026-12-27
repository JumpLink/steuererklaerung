/** A browser does not reach the scanners in the network. */

export type { FoundScanner } from './scanner.ts';

export const scannerUrl = () => null;
export const searchScanners = async () => [];
export const scanPages = (): never => {
    throw new Error('A browser finds no scanner.');
};
