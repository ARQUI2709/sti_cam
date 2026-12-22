/** Error cuyo mensaje está pensado para mostrarse tal cual al usuario. */
export class UserError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'UserError';
  }
}
