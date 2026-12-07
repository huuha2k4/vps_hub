import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';

const defaults: Record<number, [string, string]> = {
  400: ['VALIDATION_ERROR', 'Dữ liệu gửi lên không hợp lệ.'],
  401: ['UNAUTHORIZED', 'Vui lòng đăng nhập.'],
  403: ['FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'],
  404: ['NOT_FOUND', 'Không tìm thấy tài nguyên.'],
  409: ['CONFLICT', 'Dữ liệu bị trùng.'],
  413: ['PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.'],
  429: ['RATE_LIMITED', 'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.'],
  503: ['SERVICE_UNAVAILABLE', 'Dịch vụ tạm thời gián đoạn.'],
};

export function apiError(status: number, code: string, message: string) {
  return new HttpException({ code, message }, status);
}

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus()
      : typeof error === 'object' && error !== null && 'status' in error && error.status === 413
        ? 413 : HttpStatus.INTERNAL_SERVER_ERROR;
    const details = error instanceof HttpException ? error.getResponse() : undefined;
    const custom = typeof details === 'object' && 'code' in details && 'message' in details
      && typeof details.code === 'string' && typeof details.message === 'string' ? details : undefined;
    const [code, message] = defaults[status] ?? ['INTERNAL_ERROR', 'Không thể xử lý yêu cầu.'];
    if (status === 500) this.logger.error('Unhandled API error');
    response.status(status).json({ success: false, error: custom ?? { code, message } });
  }
}
