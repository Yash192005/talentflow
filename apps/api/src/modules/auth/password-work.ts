import { AppError } from '../../lib/app-error.js';

let active = 0;
const capacity = 4;

export async function withPasswordWork<T>(work: () => Promise<T>): Promise<T> {
  if (active >= capacity)
    throw new AppError(503, 'AUTH_BUSY', 'Authentication is busy. Please try again.');
  active++;
  try {
    return await work();
  } finally {
    active--;
  }
}
