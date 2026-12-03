import { createHash } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { Repository } from 'typeorm';
import { Sale } from '../sale/entities/sale.entity';
import { Customer } from './entities/customer.entity';
import { CustomerService } from './customer.service';

const createService = (customer: Customer) => {
  const findOne = jest.fn(async () => customer);
  const save = jest.fn(async <T>(entity: T) => entity);
  const customerRepository = { findOne, save } as unknown as Repository<Customer>;
  const service = new CustomerService(
    customerRepository,
    {} as Repository<Sale>,
  );

  return { service, findOne, save };
};

const createCustomer = (overrides: Partial<Customer> = {}): Customer =>
  ({
    identificacion: '10000001',
    correo: 'cliente@example.com',
    activo: true,
    resetTokenHash: null,
    resetTokenExpires: null,
    resetTokenSentAt: null,
    resetTokenAttempts: 0,
    resetTokenSendCount: 0,
    resetTokenSendWindowStart: null,
    contrasenaHash: null,
    refreshTokenHash: 'stored-refresh-token-hash',
    ...overrides,
  }) as Customer;

describe('CustomerService password reset', () => {
  it('creates a six-digit code and stores only its hash with a 10-minute expiry', async () => {
    const customer = createCustomer();
    const { service, save } = createService(customer);
    const requestedAt = Date.now();

    const code = await service.requestPasswordReset(customer.correo);

    expect(code).toMatch(/^\d{6}$/);
    expect(customer.resetTokenHash).toBe(
      createHash('sha256').update(code!).digest('hex'),
    );
    expect(customer.resetTokenHash).not.toContain(code);
    expect(customer.resetTokenExpires!.getTime()).toBe(
      customer.resetTokenSentAt!.getTime() + 10 * 60 * 1000,
    );
    expect(customer.resetTokenSentAt!.getTime()).toBeGreaterThanOrEqual(requestedAt);
    expect(customer.resetTokenSendCount).toBe(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('does not send another code during the 60-second cooldown', async () => {
    const customer = createCustomer({
      resetTokenSentAt: new Date(),
      resetTokenSendCount: 1,
      resetTokenSendWindowStart: new Date(),
    });
    const { service, save } = createService(customer);

    await expect(service.requestPasswordReset(customer.correo)).resolves.toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('counts invalid attempts and invalidates the code at the attempt limit', async () => {
    const customer = createCustomer({
      resetTokenHash: createHash('sha256').update('123456').digest('hex'),
      resetTokenExpires: new Date(Date.now() + 60_000),
      resetTokenAttempts: 4,
    });
    const { service, save } = createService(customer);

    await expect(
      service.resetPassword(customer.correo, '000000', 'NewPassword123'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(customer.resetTokenAttempts).toBe(5);
    expect(customer.resetTokenHash).toBeNull();
    expect(customer.resetTokenExpires).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('changes the password, clears the one-time code and revokes the refresh token', async () => {
    const customer = createCustomer({
      resetTokenHash: createHash('sha256').update('123456').digest('hex'),
      resetTokenExpires: new Date(Date.now() + 60_000),
      resetTokenSentAt: new Date(),
    });
    const { service, save } = createService(customer);

    await service.resetPassword(customer.correo, '123456', 'NewPassword123');

    await expect(
      bcrypt.compare('NewPassword123', customer.contrasenaHash!),
    ).resolves.toBe(true);
    expect(customer.resetTokenHash).toBeNull();
    expect(customer.resetTokenExpires).toBeNull();
    expect(customer.resetTokenAttempts).toBe(0);
    expect(customer.refreshTokenHash).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
