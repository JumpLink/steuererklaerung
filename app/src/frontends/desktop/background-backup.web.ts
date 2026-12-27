/** The backup is made by the computer that holds the books. */

export const isBackupRunning = () => false;
export const runBackupInBackground = async (): Promise<never> => {
    throw new Error('A browser makes no backup.');
};
