import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

/** An error the person can fix. The message is safe to show. */
export class AppError extends HttpException {
  constructor(status: number, message: string, details: Record<string, unknown> = {}) {
    super({ message, ...details }, status);
  }
}
export const notFound = (what: string): AppError => new AppError(404, `${what} was not found.`);
export const conflict = (message: string): AppError => new AppError(409, message);

const DATABASE_MESSAGES: Record<string, string> = {
  users_email_key: 'This email address already has an account.',
  companies_country_tax_number_key: 'A company with this tax number already exists.',
  units_company_id_name_key: 'You already have a unit with this name.',
  suppliers_tax_number_key: 'You already have a supplier with this tax number.',
  purchase_orders_company_id_number_key: 'You already have a purchase order with this number.',
  shop_devices_company_id_name_key: 'You already have a shop computer with this name.',
  branches_company_id_name_key: 'You already have a branch with this name.',
  branches_company_id_code_key: 'You already have a branch with this code.',
};

/** Turns expected database refusals into clear answers and hides everything else. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const body = error.getResponse();
      response.status(error.getStatus()).json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
    if (code === '23505') {
      response.status(409).json({ message: DATABASE_MESSAGES[constraint ?? ''] ?? 'This already exists.' });
      return;
    }
    if (code === '23503') {
      response
        .status(409)
        .json({ message: 'This points to something that does not exist or is still in use.' });
      return;
    }
    this.logger.error(error instanceof Error ? error.stack : error);
    response.status(500).json({ message: 'Something went wrong on our side. Try again.' });
  }
}
