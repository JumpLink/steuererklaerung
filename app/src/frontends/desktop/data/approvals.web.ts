/** The requests of the assistant are answered on the computer it runs on. */

const missing = (): never => {
    throw new Error('A browser approves nothing.');
};

export const pendingApprovals = () => [];
export const watchApprovals = () => () => undefined;
export const keystoreOf = () => undefined;
export { missing as completeSubmissionApproval, missing as executeBankRequest };
