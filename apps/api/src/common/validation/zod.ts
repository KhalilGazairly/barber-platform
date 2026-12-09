import { ArgumentMetadata, PipeTransform, applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from '../errors/app-error';

/** Validates (and transforms) a request part with a shared Zod schema. */
export class ZodPipe<S extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: S) {}
  transform(value: unknown, _meta: ArgumentMetadata): z.output<S> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw AppError.badRequest(
        'Request validation failed',
        result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return result.data;
  }
}
export const zod = <S extends z.ZodType>(schema: S) => new ZodPipe(schema);

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  try {
    const s = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    delete s.$schema;
    return s;
  } catch {
    return { type: 'object' };
  }
}

/** Documents a Zod body schema in Swagger. */
export const ApiZodBody = (schema: z.ZodType) => ApiBody({ schema: jsonSchema(schema) as never });

/** Documents the properties of a Zod object query schema in Swagger. */
export function ApiZodQuery(schema: z.ZodObject<z.ZodRawShape>) {
  const js = jsonSchema(schema) as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
  const decorators = Object.entries(js.properties ?? {}).map(([name, prop]) =>
    ApiQuery({ name, required: (js.required ?? []).includes(name) && prop.default === undefined, schema: prop as never }),
  );
  return applyDecorators(...decorators);
}
