export class EmbyRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly serverError = '',
  ) {
    super(message);
    this.name = 'EmbyRequestError';
  }
}

export function accessDenied(cause: unknown) {
  return (cause instanceof EmbyRequestError && cause.status === 403) ||
    (!!cause && typeof cause === 'object' && 'code' in cause &&
      (cause.code === 'access-denied' || cause.code === 'parental-control'));
}
