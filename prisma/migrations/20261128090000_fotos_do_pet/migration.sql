-- Álbum de fotos do pet, que aparece na linha do tempo.
-- CreateTable
CREATE TABLE "foto_pet" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "chave" VARCHAR(512) NOT NULL,
    "legenda" VARCHAR(200),
    "tirada_em" DATE NOT NULL,
    "enviada_por_id" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "foto_pet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_foto_pet" ON "foto_pet"("pet_id", "tirada_em" DESC);

-- AddForeignKey
ALTER TABLE "foto_pet" ADD CONSTRAINT "fk_foto_pet_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "foto_pet" ADD CONSTRAINT "fk_foto_pet_enviada_por_id" FOREIGN KEY ("enviada_por_id") REFERENCES "usuario"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

