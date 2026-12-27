/**
 * Ambient type for Blueprint templates: `import Template from './x.blp?template'`.
 *
 * What the value is depends on the build: GTK's XML for the desktop, a tree of Adwaita widgets for
 * Android. `GObject.registerClass({ Template })` of that build takes it; nothing else should look into it.
 */
declare module '*.blp?template' {
    const template: string;
    export default template;
}

/** The same without the query, as `@lotsman/widget` imports it: always GTK's XML. */
declare module '*.blp' {
    const template: string;
    export default template;
}
