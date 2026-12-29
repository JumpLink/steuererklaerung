/** Whether what is sent to `address` crosses a network in the clear. A half-typed address is no reason to warn yet. */
export function isUnencrypted(address: string): boolean {
    try {
        const { protocol, hostname } = new URL(address.trim());
        // On the same computer nobody else can listen.
        return protocol === 'http:' && hostname !== '' && !/^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname);
    } catch {
        return false;
    }
}
