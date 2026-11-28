-- Testes de 26/11: o pet em diária na creche (ou hospedado) pode ter banho, consulta ou avaliação
-- na mesma empresa durante a estadia. No banco, o pet não fica em dois atendimentos nem em duas
-- estadias ao mesmo tempo; estadia e atendimento em empresas diferentes são conferidos pela API.
ALTER TABLE agendamento DROP CONSTRAINT ex_agendamento_pet;
ALTER TABLE agendamento ADD CONSTRAINT ex_agendamento_pet EXCLUDE USING gist (pet_id WITH =, tstzrange(data_hora_inicio, data_hora_fim) WITH &&) WHERE (status = 'AGENDADO' AND NOT estadia);
ALTER TABLE agendamento ADD CONSTRAINT ex_agendamento_pet_estadia EXCLUDE USING gist (pet_id WITH =, tstzrange(data_hora_inicio, data_hora_fim) WITH &&) WHERE (status = 'AGENDADO' AND estadia);
