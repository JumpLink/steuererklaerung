const unescape = (text: string): string =>
    text
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&apos;', "'")
        .replaceAll('&amp;', '&');

/** The sentences for a person in an XML answer of ERiC or the ELSTER server, without the codes around them. */
export function ericTexts(xml: string | undefined): string[] {
    return [...(xml ?? '').matchAll(/<(?:\w+:)?Text>([^<]+)<\/(?:\w+:)?Text>/g)].map((m) => unescape(m[1].trim()));
}

/** {@link ericTexts} as one text, or the answer itself where it has none. */
export function ericText(answer: string | undefined): string {
    return ericTexts(answer).join('\n') || (answer ?? '').trim();
}
