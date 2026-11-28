-- Excluir serviço e recurso (UC-38 FA2): o que já tem histórico só sai do catálogo.
-- AlterTable
ALTER TABLE "servico" ADD COLUMN     "excluido_em" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "recurso" ADD COLUMN     "excluido_em" TIMESTAMPTZ(6);
