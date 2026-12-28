/** The camera of the desktop goes through its portal; a browser has its own way, not built yet. */

export const hasCamera = () => false;
export const cameraApp = null;
export class Camera {
    static open(): never {
        throw new Error('The camera is not available in the browser.');
    }
}
