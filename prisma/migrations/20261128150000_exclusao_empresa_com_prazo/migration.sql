-- Exclusão da conta da empresa com prazo de arrependimento de 30 dias (UC-46, FA2).
-- AlterEnum
ALTER TYPE "status_solicitacao_privacidade" ADD VALUE 'CANCELADA';

-- AlterTable
ALTER TABLE "solicitacao_privacidade" ADD COLUMN     "executar_em" TIMESTAMPTZ(6);
