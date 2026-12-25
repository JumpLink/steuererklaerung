/** The desktop's tests that do not run on a phone, and why. Everything else in `app/tests/test.mts` does. */
export interface LeftOut {
  why: string;
  /** Matches the path of the test. */
  path?: RegExp;
  /** Matches what the test imports. */
  imports?: RegExp;
}

export const LEFT_OUT: readonly LeftOut[] = [
  {
    why: "the phone has no command line, web server or MCP server",
    imports: /frontends\/(cli|mcp|web)\/|@modelcontextprotocol|node:http\b/,
  },
  { why: "Android starts no other programs", imports: /node:child_process|clients\/llm|lotsman/ },
  { why: "ERiC does not exist for Android", path: /elster\/eric-|catalog-elster-/ },
  { why: "checks the files of the repository", path: /example-manifest|commands\/nesting|breakpoint-order|writes-through-commands|field-coverage-scan|phone-rules/ },
  { why: "restarts the desktop app", path: /self-launch|restart-command|launch-mode/ },
];

const NO_PDF = "PDF files are drawn with Cairo, which the phone does not have yet";
const SCANNER = "the phone keeps the files of the scanner elsewhere";

/** Single tests in files that otherwise run, by name. */
export const SKIPPED: Record<string, string> = {
  "writes the ESt Prüfblatt as a PDF and names the file": NO_PDF,
  "writes the check sheet of a form with its path and size": NO_PDF,
  "the rule chain source carries no identifier-shaped literal": "checks the files of the repository",
  "finds its files in the checkout": SCANNER,
  "finds a sheet on a dark table": SCANNER,
  "reads drawn letters": SCANNER,
};
