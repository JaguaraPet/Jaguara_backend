-- "Quem cuida hoje": o responsável escolhido pela família para cuidar do pet em cada dia.
-- CreateTable
CREATE TABLE "cuidador_do_dia" (
    "pet_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "tutor_id" UUID NOT NULL,
    "definido_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cuidador_do_dia_pkey" PRIMARY KEY ("pet_id","data")
);

-- AddForeignKey
ALTER TABLE "cuidador_do_dia" ADD CONSTRAINT "fk_cuidador_do_dia_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "cuidador_do_dia" ADD CONSTRAINT "fk_cuidador_do_dia_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

