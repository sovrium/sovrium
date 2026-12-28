-- The customer organisation of a signing request is frozen once it is filed,
-- like the rest of its identity: from none to one, never to another. The guard
-- is the one of the evidence tables' migration with that one line more.
CREATE OR REPLACE FUNCTION "system"."signature_requests_guard_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."flow_name" IS DISTINCT FROM OLD."flow_name"
    OR NEW."table_name" IS DISTINCT FROM OLD."table_name"
    OR NEW."record_id" IS DISTINCT FROM OLD."record_id"
    OR NEW."signing_order" IS DISTINCT FROM OLD."signing_order"
    OR NEW."statements" IS DISTINCT FROM OLD."statements"
    OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
    OR (OLD."document_hash" IS NOT NULL AND NEW."document_hash" IS DISTINCT FROM OLD."document_hash")
    OR (OLD."document_key" IS NOT NULL AND NEW."document_key" IS DISTINCT FROM OLD."document_key")
    OR (OLD."sealed_document_key" IS NOT NULL AND NEW."sealed_document_key" IS DISTINCT FROM OLD."sealed_document_key")
    OR (OLD."proof_key" IS NOT NULL AND NEW."proof_key" IS DISTINCT FROM OLD."proof_key")
    OR (OLD."completed_at" IS NOT NULL AND NEW."completed_at" IS DISTINCT FROM OLD."completed_at")
    OR (OLD."keep_until" IS NOT NULL AND NEW."keep_until" IS DISTINCT FROM OLD."keep_until")
    OR (OLD."organization_id" IS NOT NULL AND NEW."organization_id" IS DISTINCT FROM OLD."organization_id")
    OR (OLD."status" IN ('completed', 'declined', 'cancelled', 'expired') AND (
      NEW."status" IS DISTINCT FROM OLD."status"
      OR NEW."seal_level" IS DISTINCT FROM OLD."seal_level"
      OR NEW."last_error" IS DISTINCT FROM OLD."last_error"
      OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at"))
  THEN
    RAISE EXCEPTION 'signature evidence is immutable: refused update of system.signature_requests %', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
