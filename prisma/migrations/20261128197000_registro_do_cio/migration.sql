-- Cio das fêmeas: início e fim de cada ciclo, para a família ver a média (sem orientação médica).
CREATE TABLE "registro_cio" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "inicio" DATE NOT NULL,
    "fim" DATE,
    "observacao" VARCHAR(500),
    "tutor_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_cio_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_registro_cio" ON "registro_cio"("pet_id", "inicio");

ALTER TABLE "registro_cio" ADD CONSTRAINT "fk_registro_cio_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "registro_cio" ADD CONSTRAINT "fk_registro_cio_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- O tutor decide se a empresa vê o cio.
ALTER TYPE "escopo_acesso" ADD VALUE 'CIO' BEFORE 'EDICAO_CLINICA';
