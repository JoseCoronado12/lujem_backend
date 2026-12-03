import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { Sale } from '../sale/entities/sale.entity';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { Customer } from './entities/customer.entity';
import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';

@Injectable()
export class CustomerService {
  private readonly saltRounds = 10;

  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @InjectRepository(Sale)
    private readonly saleRepository: Repository<Sale>,
  ) {}

  async create(createDto: CreateCustomerDto): Promise<Customer> {
    const duplicate = await this.customerRepository.exists({
      where: [
        { identificacion: createDto.identificacion },
        { correo: createDto.correo },
      ],
    });
    if (duplicate) {
      throw new ConflictException(
        'La identificación o el correo ya están registrados',
      );
    }

    const { contrasena, ...customerData } = createDto;
    const customer = this.customerRepository.create({
      ...customerData,
      contrasenaHash: contrasena
        ? await bcrypt.hash(contrasena, this.saltRounds)
        : null,
    });

    return await this.customerRepository.save(customer);
  }

  async findAll(): Promise<Customer[]> {
    return await this.customerRepository.find({
      where: { activo: true },
      order: { apellidos: 'ASC', nombres: 'ASC' },
    });
  }

  async findPaginated(page = 1, limit = 20, search?: string) {
    const qb = this.customerRepository
      .createQueryBuilder('cliente')
      .where('cliente.activo = :active', { active: true });
    if (search) {
      qb.andWhere(
        '(cliente.nombres LIKE :search OR cliente.apellidos LIKE :search OR cliente.identificacion LIKE :search)',
        { search: `%${search}%` },
      );
    }
    const [items, total] = await qb
      .orderBy('cliente.apellidos', 'ASC')
      .addOrderBy('cliente.nombres', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async findOne(identificacion: string): Promise<Customer> {
    const customer = await this.customerRepository.findOneBy({ identificacion });
    if (!customer) {
      throw new NotFoundException(
        `Cliente ${identificacion} no encontrado`,
      );
    }

    return customer;
  }

  async findForAuthentication(correo: string): Promise<Customer | null> {
    return await this.customerRepository.findOne({
      where: { correo },
      select: {
        identificacion: true,
        tipoDocumento: true,
        nombres: true,
        apellidos: true,
        correo: true,
        telefono: true,
        direccion: true,
        contrasenaHash: true,
        activo: true,
        emailVerificado: true,
      },
    });
  }

  async update(
    identificacion: string,
    updateDto: UpdateCustomerDto,
  ): Promise<Customer> {
    const customer = await this.findOne(identificacion);
    if (
      updateDto.correo &&
      updateDto.correo !== customer.correo &&
      (await this.customerRepository.existsBy({ correo: updateDto.correo }))
    ) {
      throw new ConflictException('El correo ya está registrado');
    }

    const { contrasena, ...customerChanges } = updateDto;
    if (
      updateDto.correo &&
      updateDto.correo !== customer.correo
    ) {
      customer.emailVerificado = false;
      customer.verificationTokenHash = null;
      customer.verificationTokenExpires = null;
    }
    this.customerRepository.merge(customer, customerChanges);
    if (contrasena) {
      customer.contrasenaHash = await bcrypt.hash(
        contrasena,
        this.saltRounds,
      );
    }

    return await this.customerRepository.save(customer);
  }

  async requestPasswordReset(correo: string): Promise<string | null> {
    const customer = await this.customerRepository.findOne({
      where: { correo, activo: true },
    });
    if (!customer) return null;

    const now = new Date();
    const windowDurationMs = 60 * 60 * 1000;
    const cooldownMs = 60 * 1000;
    const sendWindowStart = customer.resetTokenSendWindowStart;
    const isInSendWindow =
      sendWindowStart !== null &&
      now.getTime() - sendWindowStart.getTime() < windowDurationMs;
    const sendCount = isInSendWindow ? customer.resetTokenSendCount : 0;

    if (
      (customer.resetTokenSentAt &&
        now.getTime() - customer.resetTokenSentAt.getTime() < cooldownMs) ||
      sendCount >= 3
    ) {
      return null;
    }

    const code = randomInt(100000, 1000000).toString();
    customer.resetTokenHash = createHash('sha256').update(code).digest('hex');
    customer.resetTokenExpires = new Date(now.getTime() + 10 * 60 * 1000);
    customer.resetTokenSentAt = now;
    customer.resetTokenAttempts = 0;
    customer.resetTokenSendCount = sendCount + 1;
    customer.resetTokenSendWindowStart = isInSendWindow
      ? sendWindowStart
      : now;
    await this.customerRepository.save(customer);
    return code;
  }

  async cancelPasswordReset(correo: string): Promise<void> {
    const customer = await this.customerRepository.findOne({
      where: { correo, activo: true },
      select: {
        identificacion: true,
        correo: true,
        resetTokenHash: true,
        resetTokenExpires: true,
        resetTokenSentAt: true,
        resetTokenAttempts: true,
        resetTokenSendCount: true,
        resetTokenSendWindowStart: true,
        activo: true,
      },
    });
    if (!customer) return;

    customer.resetTokenHash = null;
    customer.resetTokenExpires = null;
    customer.resetTokenSentAt = null;
    customer.resetTokenAttempts = 0;
    customer.resetTokenSendCount = Math.max(0, customer.resetTokenSendCount - 1);
    if (customer.resetTokenSendCount === 0) {
      customer.resetTokenSendWindowStart = null;
    }
    await this.customerRepository.save(customer);
  }

  async resetPassword(
    correo: string,
    token: string,
    password: string,
  ): Promise<void> {
    const hash = createHash('sha256').update(token).digest('hex');
    const customer = await this.customerRepository.findOne({
      where: { correo, activo: true },
      select: {
        identificacion: true,
        correo: true,
        contrasenaHash: true,
        resetTokenHash: true,
        resetTokenExpires: true,
        resetTokenAttempts: true,
        refreshTokenHash: true,
        activo: true,
      },
    });
    if (
      !customer ||
      !customer.resetTokenHash ||
      !customer.resetTokenExpires ||
      customer.resetTokenExpires.getTime() <= Date.now() ||
      customer.resetTokenAttempts >= 5
    ) {
      throw new ConflictException('Código inválido o expirado');
    }

    const expectedHash = Buffer.from(customer.resetTokenHash, 'hex');
    const providedHash = Buffer.from(hash, 'hex');
    const codeMatches =
      expectedHash.length === providedHash.length &&
      timingSafeEqual(expectedHash, providedHash);

    if (!codeMatches) {
      customer.resetTokenAttempts += 1;
      if (customer.resetTokenAttempts >= 5) {
        customer.resetTokenHash = null;
        customer.resetTokenExpires = null;
      }
      await this.customerRepository.save(customer);
      throw new ConflictException('Código inválido o expirado');
    }

    customer.contrasenaHash = await bcrypt.hash(password, this.saltRounds);
    customer.resetTokenHash = null;
    customer.resetTokenExpires = null;
    customer.resetTokenSentAt = null;
    customer.resetTokenAttempts = 0;
    customer.refreshTokenHash = null;
    await this.customerRepository.save(customer);
  }

  async requestEmailVerification(correo: string): Promise<string | null> {
    const customer = await this.customerRepository.findOne({
      where: { correo, activo: true },
    });
    if (!customer || customer.emailVerificado) return null;
    const token = randomBytes(32).toString('hex');
    customer.verificationTokenHash = createHash('sha256').update(token).digest('hex');
    customer.verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await this.customerRepository.save(customer);
    return token;
  }

  async verifyEmail(correo: string, token: string): Promise<void> {
    const hash = createHash('sha256').update(token).digest('hex');
    const customer = await this.customerRepository.findOne({
      where: { correo, activo: true },
      select: {
        identificacion: true,
        correo: true,
        verificationTokenHash: true,
        verificationTokenExpires: true,
        emailVerificado: true,
        activo: true,
      },
    });
    if (
      !customer ||
      customer.verificationTokenHash !== hash ||
      !customer.verificationTokenExpires ||
      customer.verificationTokenExpires.getTime() < Date.now()
    ) {
      throw new ConflictException('Token de verificación inválido o expirado');
    }
    customer.emailVerificado = true;
    customer.verificationTokenHash = null;
    customer.verificationTokenExpires = null;
    await this.customerRepository.save(customer);
  }

  async issueRefreshToken(customer: Customer): Promise<string> {
    const token = randomBytes(48).toString('hex');
    customer.refreshTokenHash = createHash('sha256').update(token).digest('hex');
    await this.customerRepository.save(customer);
    return token;
  }

  async refreshCustomer(refreshToken: string): Promise<Customer> {
    const hash = createHash('sha256').update(refreshToken).digest('hex');
    const customer = await this.customerRepository.findOne({
      where: { refreshTokenHash: hash, activo: true },
      select: {
        identificacion: true,
        correo: true,
        nombres: true,
        apellidos: true,
        activo: true,
        refreshTokenHash: true,
      },
    });
    if (!customer) {
      throw new NotFoundException('Refresh token inválido');
    }
    return customer;
  }

  async remove(identificacion: string): Promise<void> {
    const saleExists = await this.saleRepository.exists({
      where: { cliente: { identificacion } },
    });
    if (saleExists) {
      throw new ConflictException(
        'No se puede eliminar un cliente que tiene ventas registradas',
      );
    }

    const customer = await this.findOne(identificacion);
    customer.activo = false;
    await this.customerRepository.save(customer);
  }
}
