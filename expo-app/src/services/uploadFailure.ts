export class UploadFailure extends Error {
  constructor(
    readonly stage: string,
    readonly reason: string,
    readonly status?: number,
    readonly isUncertain = false,
  ) {
    super(stage + (status === undefined ? '' : ' (HTTP ' + status + ')') + ': ' + reason);
  }
}
