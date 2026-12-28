/** The desktop's scan worker and camera on a phone: `app/scan` has its own until both are one. */
export const hasCamera = (): boolean => false;
export const scanChannel = (): never => {
  throw new Error("The scan dialog of the desktop does not run on a phone yet.");
};
