import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';

@Injectable()
export class MailService {
  constructor(private readonly configService: ConfigService) {}

  async sendPasswordResetCode(to: string, code: string): Promise<void> {
    const host = this.configService.get<string>('MAIL_HOST');
    const portValue = this.configService.get<string>('MAIL_PORT');
    const user = this.configService.get<string>('MAIL_USER');
    const appPassword = this.configService
      .get<string>('MAIL_APP_PASSWORD')
      ?.replace(/\s/g, '');
    const from = this.configService.get<string>('MAIL_FROM') ?? user;
    const port = Number(portValue);

    if (
      !host ||
      !user ||
      !appPassword ||
      appPassword.length !== 16 ||
      !from ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new Error('SMTP configuration is missing or invalid');
    }

    const transporter = createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port === 587,
      auth: { user, pass: appPassword },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    await transporter.sendMail({
      from,
      to,
      subject: 'Código para recuperar tu contraseña de LUJEM',
      text: `Tu código de recuperación es ${code}. Vence en 10 minutos. Si no solicitaste este cambio, ignora este correo.`,
      html: `<p>Usa este código para cambiar tu contraseña de LUJEM:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${code}</p><p>El código vence en 10 minutos. Si no solicitaste este cambio, ignora este correo.</p>`,
    });
  }
}
