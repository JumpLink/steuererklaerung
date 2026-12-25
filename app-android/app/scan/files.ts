/** Bytes between JavaScript and Java, in one piece: byte by byte a photo would take minutes. */
declare const java: any;
declare const com: any;

const memory = (buffer: any): Uint8Array => new Uint8Array((ArrayBuffer as any).from(buffer));

/** A Java buffer and the same memory seen from JavaScript. */
export function sharedBuffer(size: number): { buffer: any; bytes: Uint8Array } {
    const buffer = java.nio.ByteBuffer.allocateDirect(size);
    return { buffer, bytes: memory(buffer) };
}

/** The largest piece that goes through a Java array at once. */
const BLOCK = 1 << 16;

export function readFile(path: string): Uint8Array {
    const file = new java.io.File(path);
    const { buffer, bytes } = sharedBuffer(file.length());
    const input = new java.io.FileInputStream(file);
    try {
        const block = (Array as any).create('byte', BLOCK);
        for (let size = input.read(block); size > 0; size = input.read(block)) buffer.put(block, 0, size);
        return bytes;
    } finally {
        input.close();
    }
}

export function writeFile(path: string, content: Uint8Array): void {
    const { buffer, bytes } = sharedBuffer(content.length);
    bytes.set(content);
    const block = (Array as any).create('byte', BLOCK);
    const output = new java.io.FileOutputStream(path);
    try {
        while (buffer.hasRemaining()) {
            const size = Math.min(BLOCK, buffer.remaining());
            buffer.get(block, 0, size);
            output.write(block, 0, size);
        }
    } finally {
        output.close();
    }
}

/** Where the pictures of a scan lie until it is over. Private to the app. */
export function scanFolder(): any {
    const folder = new java.io.File(com.tns.NativeScriptApplication.getInstance().getCacheDir(), 'scan');
    folder.mkdirs();
    return folder;
}

let count = 0;
/** A new name each time: an image view keeps showing the old picture under a name it knows. */
export const newFile = (kind: string, ending: string): any =>
    new java.io.File(scanFolder(), `${kind}-${Date.now()}-${++count}.${ending}`);

export function emptyScanFolder(): void {
    for (const file of Array.from(scanFolder().listFiles() ?? []) as any[]) file.delete();
}
