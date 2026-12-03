import { BadRequestException } from '@nestjs/common';
import * as argon2 from 'argon2';

export function validatePassword(
  password: unknown,
): asserts password is string {
  if (
    typeof password !== 'string' ||
    password.length < 15 ||
    Buffer.byteLength(password) > 1024
  ) {
    throw new BadRequestException(
      'Password must contain at least 15 characters and at most 1024 bytes',
    );
  }
}
export async function hashPassword(password: unknown) {
  validatePassword(password);
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}
export const verifyPassword = (hash: string, password: string) =>
  argon2.verify(hash, password);
