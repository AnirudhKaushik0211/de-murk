// UweError(code, message, recoverable) (design 17). Messages never contain image data.
export class UweError extends Error {
  constructor(code, message, recoverable = true) {
    super(message);
    this.name = 'UweError';
    this.code = code;
    this.recoverable = recoverable;
  }
}
