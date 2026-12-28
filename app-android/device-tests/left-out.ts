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

/** Single tests in files that otherwise run, by name. */
export const SKIPPED: Record<string, string> = {
  "the rule chain source carries no identifier-shaped literal": "checks the files of the repository",
  "finds its files in the checkout": "the phone has the files of the scanner in its assets",
};
