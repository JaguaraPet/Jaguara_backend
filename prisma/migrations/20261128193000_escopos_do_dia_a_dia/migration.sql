-- O tutor também decide se a empresa vê o peso, a alimentação e as rotinas do pet.
ALTER TYPE "escopo_acesso" ADD VALUE 'PESO' BEFORE 'EDICAO_CLINICA';
ALTER TYPE "escopo_acesso" ADD VALUE 'ALIMENTACAO' BEFORE 'EDICAO_CLINICA';
ALTER TYPE "escopo_acesso" ADD VALUE 'ROTINAS' BEFORE 'EDICAO_CLINICA';
