-- Pet perdido: aviso com página pública, cartaz e QR Code.
-- AlterTable
ALTER TABLE "pet" ADD COLUMN     "codigo_publico" VARCHAR(12),
ADD COLUMN     "perdido_desde" TIMESTAMPTZ(6),
ADD COLUMN     "perdido_local" VARCHAR(200),
ADD COLUMN     "perdido_mensagem" VARCHAR(500),
ADD COLUMN     "perdido_telefone" VARCHAR(20);

-- CreateIndex
CREATE UNIQUE INDEX "pet_codigo_publico_key" ON "pet"("codigo_publico");

