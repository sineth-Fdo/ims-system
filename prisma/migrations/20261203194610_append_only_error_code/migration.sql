-- Raise append-only violations with the default SQLSTATE (P0001, raise_exception).
-- The previous code (restrict_violation, 23001) is reported by Prisma as a misleading
-- "Foreign key constraint violated" error; P0001 keeps the clear message below.
CREATE OR REPLACE FUNCTION forbid_update_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING HINT = 'Record a correcting entry instead of changing history.';
END;
$$;
