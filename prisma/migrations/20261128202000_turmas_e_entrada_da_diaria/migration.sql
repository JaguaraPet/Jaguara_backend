-- Creche e hotel (testes de 26/11): a turma vira um tipo de recurso, com os pets dela; a diária
-- tem entrada e saída (check-in e check-out) em vez de um horário; e o agendamento pode ter mais
-- de um profissional.

-- Turma da creche: um recurso com vagas, horário por dia da semana (horario_atuacao) e os pets dela.
ALTER TYPE "tipo_recurso" ADD VALUE IF NOT EXISTS 'TURMA';

-- Diária: entrada a partir de e saída até. Saída depois da entrada é no mesmo dia (creche);
-- saída antes (ou igual), no dia seguinte (hotel). Vazio: o tutor escolhe a hora de chegada.
ALTER TABLE "servico" ADD COLUMN "hora_entrada" TIME(6);
ALTER TABLE "servico" ADD COLUMN "hora_saida" TIME(6);
ALTER TABLE "servico" ADD CONSTRAINT ck_servico_entrada_saida CHECK ((hora_entrada IS NULL) = (hora_saida IS NULL));

-- Pets de cada turma: a diária da creche usa o horário e a vaga da turma do pet.
CREATE TABLE "pet_turma" (
    "recurso_id" UUID NOT NULL,
    "pet_id" UUID NOT NULL,
    "desde" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_pet_turma" PRIMARY KEY ("recurso_id", "pet_id")
);

CREATE INDEX "ix_pet_turma_pet" ON "pet_turma"("pet_id");

ALTER TABLE "pet_turma" ADD CONSTRAINT "fk_pet_turma_recurso_id" FOREIGN KEY ("recurso_id") REFERENCES "recurso"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "pet_turma" ADD CONSTRAINT "fk_pet_turma_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Mais profissionais no mesmo agendamento (cirurgia com anestesista, banho e tosa a quatro mãos),
-- cada um ocupado no mesmo intervalo.
CREATE TABLE "agendamento_profissional" (
    "agendamento_id" UUID NOT NULL,
    "funcionario_id" UUID NOT NULL,
    "data_hora_inicio" TIMESTAMPTZ(6) NOT NULL,
    "data_hora_fim" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pk_agendamento_profissional" PRIMARY KEY ("agendamento_id", "funcionario_id")
);

ALTER TABLE "agendamento_profissional" ADD CONSTRAINT "fk_agendamento_profissional_agendamento_id" FOREIGN KEY ("agendamento_id") REFERENCES "agendamento"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "agendamento_profissional" ADD CONSTRAINT "fk_agendamento_profissional_funcionario_id" FOREIGN KEY ("funcionario_id") REFERENCES "funcionario_enterprise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "agendamento_profissional" ADD CONSTRAINT ex_agendamento_profissional_extra EXCLUDE USING gist (funcionario_id WITH =, tstzrange(data_hora_inicio, data_hora_fim) WITH &&);
ALTER TABLE "agendamento_profissional" ADD CONSTRAINT ck_agendamento_profissional_intervalo CHECK (data_hora_fim > data_hora_inicio);
