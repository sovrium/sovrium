-- The customer organisation of a signing request is frozen once it is filed,
-- like the rest of its identity: from none to one, never to another. The guard
-- is the one of the evidence tables' migration with that one line more.
DROP TRIGGER `signature_requests_guard_update`;
--> statement-breakpoint
CREATE TRIGGER `signature_requests_guard_update` BEFORE UPDATE ON `system_signature_requests`
WHEN NEW.`id` IS NOT OLD.`id`
  OR NEW.`flow_name` IS NOT OLD.`flow_name`
  OR NEW.`table_name` IS NOT OLD.`table_name`
  OR NEW.`record_id` IS NOT OLD.`record_id`
  OR NEW.`signing_order` IS NOT OLD.`signing_order`
  OR NEW.`statements` IS NOT OLD.`statements`
  OR NEW.`created_at` IS NOT OLD.`created_at`
  OR (OLD.`document_hash` IS NOT NULL AND NEW.`document_hash` IS NOT OLD.`document_hash`)
  OR (OLD.`document_key` IS NOT NULL AND NEW.`document_key` IS NOT OLD.`document_key`)
  OR (OLD.`sealed_document_key` IS NOT NULL AND NEW.`sealed_document_key` IS NOT OLD.`sealed_document_key`)
  OR (OLD.`proof_key` IS NOT NULL AND NEW.`proof_key` IS NOT OLD.`proof_key`)
  OR (OLD.`completed_at` IS NOT NULL AND NEW.`completed_at` IS NOT OLD.`completed_at`)
  OR (OLD.`keep_until` IS NOT NULL AND NEW.`keep_until` IS NOT OLD.`keep_until`)
  OR (OLD.`organization_id` IS NOT NULL AND NEW.`organization_id` IS NOT OLD.`organization_id`)
  OR (OLD.`status` IN ('completed', 'declined', 'cancelled', 'expired') AND (
    NEW.`status` IS NOT OLD.`status`
    OR NEW.`seal_level` IS NOT OLD.`seal_level`
    OR NEW.`last_error` IS NOT OLD.`last_error`
    OR NEW.`expires_at` IS NOT OLD.`expires_at`))
BEGIN
  SELECT RAISE(ABORT, 'signature evidence is immutable: refused update of system_signature_requests');
END;
