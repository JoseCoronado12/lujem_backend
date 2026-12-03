import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CustomerResetPasswordDto {
  @IsEmail()
  email: string;

  @IsString()
  @Matches(/^\d{6}$/)
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;
}
