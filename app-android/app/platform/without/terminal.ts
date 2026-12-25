/** `node:readline` and GJS's `system` on a phone: there is no terminal and no command line. */
export const createInterface = (): never => {
  throw new Error("There is no terminal on a phone.");
};
export const programArgs: string[] = [];
export const programInvocationName = "steuererklaerung";
export const exit = (): void => {};
export default { createInterface, programArgs, programInvocationName, exit };
