/**
 * What the device under the app can do. Everything is there on a computer; the phone takes away what it
 * lacks before the window opens, and a view shows nothing for it: a button without effect is worse than none.
 */
export interface Abilities {
    /** Run the device node, so that another device can be paired. */
    pairing: boolean;
    /** Show a folder of the file system and let the person choose one. */
    folders: boolean;
}

const all: Abilities = { pairing: true, folders: true };
let present = all;

/** Take away what is `false` in `limits`; without an argument everything is there again. */
export function limitAbilities(limits: Partial<Abilities> = {}): void {
    present = { ...all, ...limits };
}

export const can = (ability: keyof Abilities): boolean => present[ability];
