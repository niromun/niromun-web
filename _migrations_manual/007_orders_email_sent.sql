-- PENDIENTE: aplicar antes de activar el aviso de Stripe (webhook) que envía el enlace por correo.
-- Marca cuándo se envió el correo de cada compra, para no mandarlo dos veces si Stripe repite el aviso.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMP WITH TIME ZONE;
