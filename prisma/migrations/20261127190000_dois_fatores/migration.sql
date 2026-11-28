-- Verificação em duas etapas por aplicativo autenticador (TOTP) e códigos de recuperação.
-- AlterTable
ALTER TABLE "usuario" ADD COLUMN     "codigos_recuperacao" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "totp_ativado_em" TIMESTAMPTZ(6),
ADD COLUMN     "totp_pendente_cifrado" BYTEA,
ADD COLUMN     "totp_segredo_cifrado" BYTEA;

