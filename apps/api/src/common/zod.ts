import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from './errors.js';

/** Checks a request with a schema from @gulf/contracts and names every wrong field. */
export class Zod<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    throw new AppError(400, 'Some fields need a change.', {
      problems: result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
    });
  }
}
