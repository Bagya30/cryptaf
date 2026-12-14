import { secureRandomBytes } from './secureRandom';

export function generateStrongPassword(opts: {
  length: number;
  upper: boolean;
  lower: boolean;
  digits: boolean;
  symbols: boolean;
}, randomBytes = secureRandomBytes): string {
  let charset = '';
  if (opts.upper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (opts.lower) charset += 'abcdefghijklmnopqrstuvwxyz';
  if (opts.digits) charset += '0123456789';
  if (opts.symbols) charset += '!@#$%^&*()-_=+[]{}';
  if (!charset) charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  // Reject the final partial range so each character is equally likely.
  const limit = 256 - (256 % charset.length);
  let password = '';
  while (password.length < opts.length) {
    for (const value of randomBytes(opts.length - password.length)) {
      if (value < limit) password += charset[value % charset.length];
    }
  }
  return password;
}
