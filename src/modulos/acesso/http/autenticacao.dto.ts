import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: 'Informe um e-mail válido' })
  @MaxLength(255)
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Informe a senha' })
  @MaxLength(128)
  senha: string;

  /** Código do aplicativo autenticador ou de recuperação, para quem ligou a segunda etapa. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  codigo?: string;

  /** Com o código certo, lembra este aparelho por 30 dias (a resposta traz dispositivoConfiavel). */
  @IsOptional()
  @IsBoolean()
  lembrarDispositivo?: boolean;

  /** Token que o aparelho recebeu ao ser lembrado: dispensa o código enquanto vale. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  dispositivoConfiavel?: string;
}

export class RenovacaoDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o refresh token' })
  @MaxLength(255)
  refreshToken: string;
}

export class RecuperacaoSenhaDto {
  @IsEmail({}, { message: 'Informe um e-mail válido' })
  @MaxLength(255)
  email: string;
}

export class RedefinicaoSenhaDto {
  @IsString()
  @IsNotEmpty({
    message: 'O link está incompleto. Abra de novo o link do e-mail.',
  })
  @MaxLength(255)
  token: string;

  @IsString()
  @IsNotEmpty({ message: 'Informe a nova senha' })
  @MaxLength(128)
  novaSenha: string;
}
