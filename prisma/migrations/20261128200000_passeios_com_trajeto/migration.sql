-- Passeio gravado pelo GPS: tempo, distância, trajeto e as marcas de xixi e cocô.
CREATE TABLE "passeio" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "tutor_id" UUID,
    "inicio" TIMESTAMPTZ(6) NOT NULL,
    "fim" TIMESTAMPTZ(6) NOT NULL,
    "duracao_segundos" INTEGER NOT NULL,
    "distancia_metros" INTEGER NOT NULL,
    "trajeto" JSONB NOT NULL DEFAULT '[]',
    "marcas" JSONB NOT NULL DEFAULT '[]',
    "observacao" VARCHAR(500),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "passeio_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ix_passeio_pet" ON "passeio"("pet_id", "inicio");

ALTER TABLE "passeio" ADD CONSTRAINT "fk_passeio_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "passeio" ADD CONSTRAINT "fk_passeio_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
