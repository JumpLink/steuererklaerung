/**
 * Chosen files as files: the shared code reads a receipt or a statement by its path, and Android hands
 * out documents without one. So a chosen document is copied into the cache, and the copy has the path.
 * Saving needs none of this, it writes to the document.
 */
import { registerFileChooserDriver, type FileChooserHandle } from "@gjsify/adwaita-core";
// Registers the file chooser that is wrapped below.
import "@gjsify/adwaita-nativescript";

declare const android: any;
declare const com: any;
declare const java: any;

const BLOCK = 1 << 16;
// NativeScript's own `Application.android.context` is not there yet when this module runs.
const application = com.tns.NativeScriptApplication.getInstance();

/** Copies of earlier visits, no longer needed when the app starts anew. */
const folder = new java.io.File(application.getCacheDir(), "chosen");
for (const visit of Array.from(folder.listFiles() ?? []) as any[]) {
  for (const file of Array.from(visit.listFiles() ?? []) as any[]) file.delete();
  visit.delete();
}

let visits = 0;

function withPath(document: FileChooserHandle): FileChooserHandle {
  if (document.path || !document.uri) return document;
  const own = new java.io.File(folder, `${Date.now()}-${++visits}`);
  own.mkdirs();
  // The name comes from another app: only its last part may become part of a path.
  const file = new java.io.File(own, new java.io.File(document.basename).getName() || "document");
  const uri = android.net.Uri.parse(document.uri);
  const input = application.getContentResolver().openInputStream(uri);
  if (!input) throw new Error(`Android cannot open ${document.basename}`);
  const output = new java.io.FileOutputStream(file);
  try {
    const block = (Array as any).create("byte", BLOCK);
    for (let size = input.read(block); size > 0; size = input.read(block)) output.write(block, 0, size);
  } finally {
    input.close();
    output.close();
  }
  return {
    basename: document.basename,
    uri: document.uri,
    path: String(file.getAbsolutePath()),
    read: () => document.read(),
    openWriter: () => document.openWriter(),
  };
}

const documents = registerFileChooserDriver(null);
if (!documents) throw new Error("The Android file chooser is not registered yet");
registerFileChooserDriver({
  open: async (request) => withPath(await documents.open(request)),
  openMultiple: async (request) => (await documents.openMultiple!(request)).map(withPath),
  save: (request) => documents.save(request),
});
