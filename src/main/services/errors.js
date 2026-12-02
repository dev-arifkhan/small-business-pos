'use strict';
// Errors whose message is safe to show to the user.
class AppError extends Error {
  constructor(message, code = 'ERROR') {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}
module.exports = { AppError };
