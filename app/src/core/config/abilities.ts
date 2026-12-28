/**
 * What the device under the app can do. Everything is there on a computer; the phone takes away what it
 * lacks before the window opens, and a view shows nothing for it: a button without effect is worse than none.
 */
export interface Abilities {
    /** Run the device node, so that another device can be paired. */
    pairing: boolean;
    /** Stay on all the time and pass the data on to the other devices. */
    serving: boolean;
    /** Show a folder of the file system and let the person choose one. */
    folders: boolean;
    /** Find the paper in a photo and read its text. */
    scanning: boolean;
    /** Enter an access: a password or a token, and the address it is sent to. */
    credentials: boolean;
    /** The actions of the catalogue that may be asked for; `null` is every one. */
    actions: ReadonlySet<string> | null;
}

const all: Abilities = {
    pairing: true,
    serving: true,
    folders: true,
    scanning: true,
    credentials: true,
    actions: null,
};
let present = all;

/** Take away what is `false` in `limits`; without an argument everything is there again. */
export function limitAbilities(limits: Partial<Abilities> = {}): void {
    present = { ...all, ...limits };
}

export const can = (ability: Exclude<keyof Abilities, 'actions'>): boolean => present[ability];

/** Whether a view may offer what ends in this action. In a browser that is what the server takes from one. */
export const mayRun = (action: string): boolean => present.actions?.has(action) ?? true;
