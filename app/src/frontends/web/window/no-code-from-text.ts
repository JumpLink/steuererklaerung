import { config } from 'zod';

// The policy of the page (`page.ts`) allows no code made from text. Without this, zod tries it once and the browser
// reports it. Before every other import, because schemas are already used while modules load.
config({ jitless: true });
