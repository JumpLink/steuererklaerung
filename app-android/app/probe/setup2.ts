import { Buffer } from "node:buffer";
import process from "@gjsify/process";
import * as streams from "@gjsify/web-streams";
const g = globalThis as any;
g.Buffer ??= Buffer;
for (const [k, v] of Object.entries(g.process.env)) (process as any).env[k] = v;
g.process.env = (process as any).env;
for (const name of ["ReadableStream", "WritableStream", "TransformStream", "TextEncoderStream", "TextDecoderStream", "ByteLengthQueuingStrategy", "CountQueuingStrategy"]) g[name] ??= (streams as any)[name];
